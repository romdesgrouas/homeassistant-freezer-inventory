"""Domain logic for Freezer Inventory.

All mutations follow the same contract: take the lock, validate the whole
request first (so an invalid request never causes a partial write), mutate the
in-memory model, persist, then fire the bus event and dispatcher signal.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
import unicodedata
from datetime import date, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.util import dt as dt_util, slugify

from . import default_catalog
from .const import (
    CONF_CREATE_DEFAULTS,
    CONF_FREEZER_NAME,
    CONF_LANGUAGE,
    CONF_OLD_MONTHS,
    DEFAULT_OLD_MONTHS,
    DEFAULT_FREEZER_ID,
    DEFAULT_FREEZER_NAMES,
    DEFAULT_LANGUAGE,
    DOMAIN,
    ERR_CATEGORY_NOT_FOUND,
    ERR_DUPLICATE_ID,
    ERR_FREEZER_NOT_EMPTY,
    ERR_FREEZER_NOT_FOUND,
    ERR_INVALID_AMOUNT,
    ERR_INVALID_IMPORT,
    ERR_INVALID_DAY,
    ERR_INVALID_MONTH,
    ERR_INVALID_NAME,
    ERR_INVALID_QUANTITY,
    ERR_INVALID_WEIGHT,
    ERR_INVALID_YEAR,
    ERR_INVALID_PIECES,
    ERR_ITEM_EXISTS,
    ERR_ITEM_NOT_FOUND,
    ERR_LAST_FREEZER,
    ERR_MISSING_PRODUCT,
    ERR_NO_PIECES,
    ERR_NO_WEIGHT,
    ERR_NOT_ENOUGH_PIECES,
    ERR_NOT_ENOUGH_WEIGHT,
    ERR_PRODUCT_NOT_FOUND,
    EVENT_ITEM_ADDED,
    EVENT_ITEM_REMOVED,
    EVENT_ITEM_UPDATED,
    HISTORY_MONTHS,
    MAX_MONTH,
    MAX_QUANTITY,
    MIN_MONTH,
    SIGNAL_UPDATED,
    YEAR_FUTURE_RANGE,
    YEAR_PAST_RANGE,
)
from .models import Category, Freezer, FreezerItem, Product
from .storage import FreezerStore, empty_data

_LOGGER = logging.getLogger(__name__)

_UNSET: Any = object()


class InventoryError(ServiceValidationError):
    """Validation/domain error with a stable machine-readable code."""

    def __init__(self, code: str, placeholders: dict[str, str] | None = None) -> None:
        super().__init__(
            translation_domain=DOMAIN,
            translation_key=code,
            translation_placeholders=placeholders or {},
        )
        self.code = code
        self.placeholders = placeholders or {}


def _round_half(weight: int) -> int:
    """Mathematical rounding of weight / 2 (Python's round() is banker's)."""
    return int(weight / 2 + 0.5)


class FreezerInventoryCoordinator:
    """Owns the inventory data and all operations on it."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self._store = FreezerStore(hass)
        self._lock = asyncio.Lock()
        self._freezers: dict[str, Freezer] = {}
        self._categories: list[Category] = []
        self._products: list[Product] = []
        self._settings: dict[str, Any] = {}
        self._history: list[dict[str, Any]] = []

    # ------------------------------------------------------------------
    # Config helpers

    @property
    def language(self) -> str:
        options = self.entry.options
        data = self.entry.data
        return options.get(CONF_LANGUAGE) or data.get(CONF_LANGUAGE) or DEFAULT_LANGUAGE

    @property
    def _configured_freezer_name(self) -> str:
        options = self.entry.options
        data = self.entry.data
        return (
            options.get(CONF_FREEZER_NAME)
            or data.get(CONF_FREEZER_NAME)
            or DEFAULT_FREEZER_NAMES.get(self.language, DEFAULT_FREEZER_NAMES["en"])
        )

    # ------------------------------------------------------------------
    # Load / persist

    async def async_load(self) -> None:
        """Load stored data, seeding defaults on first run."""
        async with self._lock:
            data = await self._store.async_load()
            if data is None:
                data = empty_data()

            self._freezers = {
                freezer_id: Freezer.from_dict(freezer_id, raw)
                for freezer_id, raw in (data.get("freezers") or {}).items()
            }
            self._categories = self._load_list(
                data.get("categories") or [], Category.from_dict, "category"
            )
            self._products = self._load_list(
                data.get("products") or [], Product.from_dict, "product"
            )
            self._settings = dict(data.get("settings") or {})
            self._history = [
                event for event in (data.get("history") or []) if isinstance(event, dict)
            ]

            changed = False

            if not self._freezers:
                self._freezers[DEFAULT_FREEZER_ID] = Freezer(
                    id=DEFAULT_FREEZER_ID, name=self._configured_freezer_name
                )
                changed = True

            if (
                not self._categories
                and not self._products
                and self.entry.data.get(CONF_CREATE_DEFAULTS, True)
                and not self._settings.get("defaults_seeded")
            ):
                self._seed_defaults()
                self._settings["defaults_seeded"] = True
                changed = True

            if changed:
                await self._async_save()

    @staticmethod
    def _load_list(raw_list: list, factory, kind: str) -> list:
        result = []
        for raw in raw_list:
            try:
                result.append(factory(raw))
            except (KeyError, TypeError, ValueError) as err:
                _LOGGER.warning("Skipping corrupted %s: %s (%r)", kind, err, raw)
        return result

    def _seed_defaults(self) -> None:
        language = self.language
        self._categories = [
            Category.from_dict(raw) for raw in default_catalog.default_categories(language)
        ]
        self._products = [
            Product.from_dict(raw) for raw in default_catalog.default_products(language)
        ]

    def _to_dict(self) -> dict[str, Any]:
        return {
            "freezers": {
                freezer_id: freezer.to_dict()
                for freezer_id, freezer in self._freezers.items()
            },
            "categories": [category.to_dict() for category in self._categories],
            "products": [product.to_dict() for product in self._products],
            "settings": self._settings,
            "history": self._history,
        }

    # ------------------------------------------------------------------
    # Consumption history

    def _trim_history(self) -> None:
        cutoff = dt_util.now() - timedelta(days=HISTORY_MONTHS * 31)
        cutoff_iso = cutoff.isoformat()
        self._history = [
            event for event in self._history if str(event.get("ts", "")) >= cutoff_iso
        ]

    def _log_history(
        self,
        event_type: str,
        freezer_id: str,
        item: FreezerItem,
        *,
        weight: int | None = None,
        pieces: int | None = None,
    ) -> None:
        """Record an added/removed event for consumption statistics."""
        self._history.append(
            {
                "ts": dt_util.now().isoformat(),
                "type": event_type,
                "freezer_id": freezer_id,
                "item_id": item.id,
                "product_name": item.product_name,
                "category_id": item.category_id,
                "weight": weight,
                "pieces": pieces,
            }
        )
        self._trim_history()

    def _drop_removal_from_history(self, item_id: str) -> bool:
        """Delete the latest 'removed' event for an item (undo support)."""
        for index in range(len(self._history) - 1, -1, -1):
            event = self._history[index]
            if event.get("type") == "removed" and event.get("item_id") == item_id:
                del self._history[index]
                return True
        return False

    async def _async_save(self) -> None:
        await self._store.async_save(self._to_dict())

    # ------------------------------------------------------------------
    # Read side

    @callback
    def freezers(self) -> list[dict[str, Any]]:
        return [
            {
                "id": freezer.id,
                "name": freezer.name,
                "icon": freezer.icon,
                "enabled": freezer.enabled,
                "item_count": len(freezer.items),
            }
            for freezer in self._freezers.values()
        ]

    @callback
    def items(self, freezer_id: str) -> list[dict[str, Any]]:
        freezer = self._get_freezer(freezer_id)
        return [
            item.to_dict() for item in sorted(freezer.items, key=lambda i: i.sort_key)
        ]

    @callback
    def categories(self) -> list[dict[str, Any]]:
        return [
            category.to_dict()
            for category in sorted(self._categories, key=lambda c: c.order)
        ]

    @callback
    def products(self) -> list[dict[str, Any]]:
        return [
            product.to_dict()
            for product in sorted(self._products, key=lambda p: p.order)
        ]

    def item_expiry_date(self, item: FreezerItem) -> date:
        category = next((c for c in self._categories if c.id == item.category_id), None)
        months = item.storage_months
        if months is None and category is not None:
            months = category.max_months
        if months is None:
            months = self.entry.options.get(CONF_OLD_MONTHS, DEFAULT_OLD_MONTHS)
        return item.expiry_date(months)

    @callback
    def expiry_summary(self, freezer_id: str) -> dict[str, Any]:
        today = dt_util.now().date()
        dated = [(self.item_expiry_date(item), item) for item in self._get_freezer(freezer_id).items]
        next_item = min(dated, key=lambda pair: (pair[0], pair[1].sort_key), default=None)
        return {
            "next_expiry_date": next_item[0].isoformat() if next_item else None,
            "next_expiry_item": {
                "id": next_item[1].id,
                "name": next_item[1].product_name,
                "estimated": next_item[1].day is None,
                "expired": next_item[0] < today,
            } if next_item else None,
            "expired_item_count": sum(expiry < today for expiry, _ in dated),
        }

    @callback
    def summary(self, freezer_id: str) -> dict[str, Any]:
        """Summary attributes for the sensor (never the full item list)."""
        freezer = self._get_freezer(freezer_id)
        items = freezer.items
        total_known_weight = sum(item.weight for item in items if item.weight)
        without_weight = sum(1 for item in items if item.weight is None)
        oldest = min(items, key=lambda i: i.sort_key) if items else None
        return {
            "item_count": len(items),
            "total_known_weight": total_known_weight,
            "items_without_weight": without_weight,
            **self.expiry_summary(freezer_id),
            "oldest_item": (
                {
                    "id": oldest.id,
                    "name": oldest.product_name,
                    "day": oldest.day,
                    "month": oldest.month,
                    "year": oldest.year,
                    "weight": oldest.weight,
                }
                if oldest
                else None
            ),
        }

    # ------------------------------------------------------------------
    # Internal lookup / validation helpers

    def _get_freezer(self, freezer_id: str) -> Freezer:
        freezer = self._freezers.get(freezer_id)
        if freezer is None:
            raise InventoryError(ERR_FREEZER_NOT_FOUND, {"freezer_id": str(freezer_id)})
        return freezer

    def _get_item(self, freezer: Freezer, item_id: str) -> FreezerItem:
        for item in freezer.items:
            if item.id == item_id:
                return item
        raise InventoryError(ERR_ITEM_NOT_FOUND, {"item_id": str(item_id)})

    def _get_product(self, product_id: str) -> Product:
        for product in self._products:
            if product.id == product_id:
                return product
        raise InventoryError(ERR_PRODUCT_NOT_FOUND, {"product_id": str(product_id)})

    def _get_category(self, category_id: str) -> Category:
        for category in self._categories:
            if category.id == category_id:
                return category
        raise InventoryError(ERR_CATEGORY_NOT_FOUND, {"category_id": str(category_id)})

    @staticmethod
    def _validate_month(month: Any) -> int:
        try:
            month = int(month)
        except (TypeError, ValueError):
            raise InventoryError(ERR_INVALID_MONTH, {"month": str(month)}) from None
        if not MIN_MONTH <= month <= MAX_MONTH:
            raise InventoryError(ERR_INVALID_MONTH, {"month": str(month)})
        return month

    @staticmethod
    def _validate_year(year: Any) -> int:
        try:
            year = int(year)
        except (TypeError, ValueError):
            raise InventoryError(ERR_INVALID_YEAR, {"year": str(year)}) from None
        current = dt_util.now().year
        if not current - YEAR_PAST_RANGE <= year <= current + YEAR_FUTURE_RANGE:
            raise InventoryError(ERR_INVALID_YEAR, {"year": str(year)})
        return year

    @staticmethod
    def _validate_weight(weight: Any) -> int | None:
        if weight is None:
            return None
        try:
            weight = int(weight)
        except (TypeError, ValueError):
            raise InventoryError(ERR_INVALID_WEIGHT, {"weight": str(weight)}) from None
        if weight <= 0:
            raise InventoryError(ERR_INVALID_WEIGHT, {"weight": str(weight)})
        return weight

    @staticmethod
    def _validate_pieces(pieces: Any) -> int | None:
        if pieces is None:
            return None
        try:
            pieces = int(pieces)
        except (TypeError, ValueError):
            raise InventoryError(ERR_INVALID_PIECES, {"pieces": str(pieces)}) from None
        if pieces <= 0:
            raise InventoryError(ERR_INVALID_PIECES, {"pieces": str(pieces)})
        return pieces

    @staticmethod
    def _validate_name(name: Any) -> str:
        name = str(name or "").strip()
        if not name:
            raise InventoryError(ERR_INVALID_NAME)
        return name

    # ------------------------------------------------------------------
    # Notifications

    def _fire(self, event_type: str, data: dict[str, Any]) -> None:
        self.hass.bus.async_fire(event_type, data)

    def _notify_items(self, freezer_id: str) -> None:
        async_dispatcher_send(
            self.hass,
            SIGNAL_UPDATED,
            {
                "type": "items",
                "freezer_id": freezer_id,
                "items": self.items(freezer_id),
            },
        )

    def _notify_catalog(self) -> None:
        async_dispatcher_send(self.hass, SIGNAL_UPDATED, {"type": "catalog"})

    def _notify_freezers(self) -> None:
        async_dispatcher_send(self.hass, SIGNAL_UPDATED, {"type": "freezers"})

    # ------------------------------------------------------------------
    # Item mutations

    @staticmethod
    def _validate_storage_months(value: Any) -> int | None:
        if value is None:
            return None
        if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 120:
            raise InventoryError("invalid_storage_months")
        return value

    @staticmethod
    def _validate_day(day: Any, month: int, year: int) -> int | None:
        if day is None:
            return None
        try:
            if isinstance(day, bool) or int(day) != float(day):
                raise ValueError
            day = int(day)
            date(year, month, day)
        except (TypeError, ValueError, OverflowError):
            raise InventoryError(ERR_INVALID_DAY) from None
        return day

    async def async_add_item(
        self,
        freezer_id: str,
        *,
        product_id: str | None = None,
        product_name: str | None = None,
        category_id: str | None = None,
        month: Any,
        year: Any,
        storage_months: Any = None,
        day: Any = None,
        weight: Any = None,
        pieces: Any = None,
        note: str = "",
        quantity: int = 1,
    ) -> list[FreezerItem]:
        """Add one or more identical packages. Returns the created items."""
        async with self._lock:
            freezer = self._get_freezer(freezer_id)
            month = self._validate_month(month)
            year = self._validate_year(year)
            day = self._validate_day(day, month, year)
            storage_months = self._validate_storage_months(storage_months)
            weight = self._validate_weight(weight)
            pieces = self._validate_pieces(pieces)

            try:
                quantity = int(quantity)
            except (TypeError, ValueError):
                raise InventoryError(
                    ERR_INVALID_QUANTITY, {"quantity": str(quantity)}
                ) from None
            if not 1 <= quantity <= MAX_QUANTITY:
                raise InventoryError(ERR_INVALID_QUANTITY, {"quantity": str(quantity)})

            custom_category_id = category_id
            category_id = None
            category_name: str | None = None
            if product_id is not None:
                product = self._get_product(product_id)
                if product_name is None:
                    product_name = product.name
                if product.category_id:
                    category_id = product.category_id
                    for category in self._categories:
                        if category.id == category_id:
                            category_name = category.name
                            break
            elif product_name is None:
                raise InventoryError(ERR_MISSING_PRODUCT)
            elif custom_category_id is not None:
                category = self._get_category(custom_category_id)
                category_id = category.id
                category_name = category.name

            product_name = self._validate_name(product_name)
            note = str(note or "").strip()
            now = dt_util.now().isoformat()

            created = [
                FreezerItem(
                    id=str(uuid.uuid4()),
                    product_id=product_id,
                    product_name=product_name,
                    category_id=category_id,
                    category_name=category_name,
                    storage_months=storage_months,
                    day=day,
                    month=month,
                    year=year,
                    weight=weight,
                    original_weight=weight,
                    pieces=pieces,
                    original_pieces=pieces,
                    note=note,
                    created_at=now,
                    updated_at=now,
                )
                for _ in range(quantity)
            ]
            freezer.items.extend(created)
            for item in created:
                self._log_history(
                    "added", freezer_id, item, weight=item.weight, pieces=item.pieces
                )
            await self._async_save()

        for item in created:
            self._fire(
                EVENT_ITEM_ADDED,
                {
                    "freezer_id": freezer_id,
                    "item_id": item.id,
                    "product_name": item.product_name,
                    "month": item.month,
                    "year": item.year,
                    "weight": item.weight,
                    "pieces": item.pieces,
                },
            )
        self._notify_items(freezer_id)
        return created

    async def async_remove_item(self, freezer_id: str, item_id: str) -> FreezerItem:
        """Remove a whole item. Returns the removed item (for undo)."""
        async with self._lock:
            freezer = self._get_freezer(freezer_id)
            item = self._get_item(freezer, item_id)
            freezer.items.remove(item)
            self._log_history(
                "removed", freezer_id, item, weight=item.weight, pieces=item.pieces
            )
            await self._async_save()

        self._fire(
            EVENT_ITEM_REMOVED,
            {
                "freezer_id": freezer_id,
                "item_id": item.id,
                "product_name": item.product_name,
                "month": item.month,
                "year": item.year,
                "weight": item.weight,
            },
        )
        self._notify_items(freezer_id)
        return item

    async def async_remove_half(self, freezer_id: str, item_id: str) -> FreezerItem:
        """Halve the current weight and/or pieces (mathematical rounding)."""
        async with self._lock:
            freezer = self._get_freezer(freezer_id)
            item = self._get_item(freezer, item_id)
            if item.weight is None and item.pieces is None:
                raise InventoryError(ERR_NO_WEIGHT)
            old_weight = item.weight
            old_pieces = item.pieces
            if item.weight is not None:
                item.weight = _round_half(item.weight)
            if item.pieces is not None:
                item.pieces = _round_half(item.pieces)
            item.updated_at = dt_util.now().isoformat()
            self._log_history(
                "removed",
                freezer_id,
                item,
                weight=(old_weight - item.weight) if old_weight is not None else None,
                pieces=(old_pieces - item.pieces) if old_pieces is not None else None,
            )
            await self._async_save()

        self._fire(
            EVENT_ITEM_UPDATED,
            {
                "freezer_id": freezer_id,
                "item_id": item.id,
                "product_name": item.product_name,
                "old_weight": old_weight,
                "new_weight": item.weight,
                "removed_weight": (
                    old_weight - item.weight if old_weight is not None else None
                ),
                "old_pieces": old_pieces,
                "new_pieces": item.pieces,
            },
        )
        self._notify_items(freezer_id)
        return item

    async def async_remove_amount(
        self,
        freezer_id: str,
        item_id: str,
        amount: Any = None,
        pieces: Any = None,
    ) -> FreezerItem | None:
        """Remove a specific weight and/or number of pieces.

        Removing the full weight or all pieces removes the whole item.
        Returns the updated item, or None if the item was removed.
        """
        async with self._lock:
            freezer = self._get_freezer(freezer_id)
            item = self._get_item(freezer, item_id)

            if amount is None and pieces is None:
                raise InventoryError(ERR_INVALID_AMOUNT, {"amount": "-"})

            if amount is not None:
                if item.weight is None:
                    raise InventoryError(ERR_NO_WEIGHT)
                try:
                    amount = int(amount)
                except (TypeError, ValueError):
                    raise InventoryError(
                        ERR_INVALID_AMOUNT, {"amount": str(amount)}
                    ) from None
                if amount <= 0:
                    raise InventoryError(ERR_INVALID_AMOUNT, {"amount": str(amount)})
                if amount > item.weight:
                    raise InventoryError(
                        ERR_NOT_ENOUGH_WEIGHT,
                        {"amount": str(amount), "weight": str(item.weight)},
                    )

            if pieces is not None:
                if item.pieces is None:
                    raise InventoryError(ERR_NO_PIECES)
                try:
                    pieces = int(pieces)
                except (TypeError, ValueError):
                    raise InventoryError(
                        ERR_INVALID_PIECES, {"pieces": str(pieces)}
                    ) from None
                if pieces <= 0:
                    raise InventoryError(ERR_INVALID_PIECES, {"pieces": str(pieces)})
                if pieces > item.pieces:
                    raise InventoryError(
                        ERR_NOT_ENOUGH_PIECES,
                        {"pieces": str(pieces), "count": str(item.pieces)},
                    )

            old_weight = item.weight
            old_pieces = item.pieces
            removed_entirely = (amount is not None and amount == item.weight) or (
                pieces is not None and pieces == item.pieces
            )
            if removed_entirely:
                freezer.items.remove(item)
                self._log_history(
                    "removed", freezer_id, item, weight=old_weight, pieces=old_pieces
                )
            else:
                if amount is not None:
                    item.weight = (item.weight or 0) - amount
                if pieces is not None:
                    item.pieces = (item.pieces or 0) - pieces
                item.updated_at = dt_util.now().isoformat()
                self._log_history(
                    "removed", freezer_id, item, weight=amount, pieces=pieces
                )
            await self._async_save()

        if removed_entirely:
            self._fire(
                EVENT_ITEM_REMOVED,
                {
                    "freezer_id": freezer_id,
                    "item_id": item.id,
                    "product_name": item.product_name,
                    "month": item.month,
                    "year": item.year,
                    "weight": old_weight,
                    "pieces": old_pieces,
                },
            )
        else:
            self._fire(
                EVENT_ITEM_UPDATED,
                {
                    "freezer_id": freezer_id,
                    "item_id": item.id,
                    "product_name": item.product_name,
                    "old_weight": old_weight,
                    "new_weight": item.weight,
                    "removed_weight": amount,
                    "old_pieces": old_pieces,
                    "new_pieces": item.pieces,
                    "removed_pieces": pieces,
                },
            )
        self._notify_items(freezer_id)
        return None if removed_entirely else item

    async def async_update_item(
        self,
        freezer_id: str,
        item_id: str,
        *,
        product_id: Any = _UNSET,
        product_name: Any = _UNSET,
        month: Any = _UNSET,
        year: Any = _UNSET,
        storage_months: Any = _UNSET,
        day: Any = _UNSET,
        weight: Any = _UNSET,
        original_weight: Any = _UNSET,
        pieces: Any = _UNSET,
        original_pieces: Any = _UNSET,
        note: Any = _UNSET,
    ) -> FreezerItem:
        """Update only the provided fields of an item."""
        async with self._lock:
            freezer = self._get_freezer(freezer_id)
            item = self._get_item(freezer, item_id)

            # Validate everything before touching the item (no partial writes)
            if storage_months is not _UNSET:
                storage_months = self._validate_storage_months(storage_months)
            if month is not _UNSET:
                month = self._validate_month(month)
            if year is not _UNSET:
                year = self._validate_year(year)
            validated_day = self._validate_day(
                item.day if day is _UNSET else day,
                item.month if month is _UNSET else month,
                item.year if year is _UNSET else year,
            )
            if weight is not _UNSET:
                weight = self._validate_weight(weight)
            if original_weight is not _UNSET:
                original_weight = self._validate_weight(original_weight)
            if pieces is not _UNSET:
                pieces = self._validate_pieces(pieces)
            if original_pieces is not _UNSET:
                original_pieces = self._validate_pieces(original_pieces)
            if product_name is not _UNSET:
                product_name = self._validate_name(product_name)
            new_product: Product | None = None
            if product_id is not _UNSET and product_id is not None:
                new_product = self._get_product(product_id)

            old_weight = item.weight

            if storage_months is not _UNSET:
                item.storage_months = storage_months
            item.day = validated_day
            if month is not _UNSET:
                item.month = month
            if year is not _UNSET:
                item.year = year
            if weight is not _UNSET:
                item.weight = weight
            if original_weight is not _UNSET:
                item.original_weight = original_weight
            if pieces is not _UNSET:
                item.pieces = pieces
            if original_pieces is not _UNSET:
                item.original_pieces = original_pieces
            if note is not _UNSET:
                item.note = str(note or "").strip()
            if new_product is not None:
                item.product_id = new_product.id
                if product_name is _UNSET:
                    item.product_name = new_product.name
                item.category_id = new_product.category_id
                item.category_name = next(
                    (
                        category.name
                        for category in self._categories
                        if category.id == new_product.category_id
                    ),
                    None,
                )
            elif product_id is not _UNSET:
                item.product_id = None
            if product_name is not _UNSET:
                item.product_name = product_name

            item.updated_at = dt_util.now().isoformat()
            await self._async_save()

        self._fire(
            EVENT_ITEM_UPDATED,
            {
                "freezer_id": freezer_id,
                "item_id": item.id,
                "product_name": item.product_name,
                "old_weight": old_weight,
                "new_weight": item.weight,
                "removed_weight": (
                    old_weight - item.weight
                    if old_weight is not None and item.weight is not None
                    else None
                ),
            },
        )
        self._notify_items(freezer_id)
        return item

    async def async_move_item(
        self, item_id: str, source_freezer_id: str, target_freezer_id: str
    ) -> None:
        """Move an item between freezers."""
        async with self._lock:
            source = self._get_freezer(source_freezer_id)
            target = self._get_freezer(target_freezer_id)
            item = self._get_item(source, item_id)
            if source is not target:
                source.items.remove(item)
                target.items.append(item)
                item.updated_at = dt_util.now().isoformat()
                await self._async_save()

        self._notify_items(source_freezer_id)
        if source_freezer_id != target_freezer_id:
            self._notify_items(target_freezer_id)

    async def async_restore_item(
        self, freezer_id: str, item_data: dict[str, Any]
    ) -> FreezerItem:
        """Re-insert a previously removed item (undo)."""
        async with self._lock:
            freezer = self._get_freezer(freezer_id)
            try:
                item = FreezerItem.from_dict(item_data)
            except (KeyError, TypeError, ValueError) as err:
                raise InventoryError(ERR_INVALID_NAME) from err
            self._validate_month(item.month)
            self._validate_year(item.year)
            self._validate_day(item.day, item.month, item.year)
            if any(existing.id == item.id for existing in freezer.items):
                raise InventoryError(ERR_ITEM_EXISTS, {"item_id": item.id})
            item.updated_at = dt_util.now().isoformat()
            freezer.items.append(item)
            # Undo of a removal: erase the removal from consumption history
            if not self._drop_removal_from_history(item.id):
                self._log_history(
                    "added", freezer_id, item, weight=item.weight, pieces=item.pieces
                )
            await self._async_save()

        self._fire(
            EVENT_ITEM_ADDED,
            {
                "freezer_id": freezer_id,
                "item_id": item.id,
                "product_name": item.product_name,
                "month": item.month,
                "year": item.year,
                "weight": item.weight,
            },
        )
        self._notify_items(freezer_id)
        return item

    # ------------------------------------------------------------------
    # Catalog mutations

    def _unique_id(self, base: str, existing: set[str]) -> str:
        candidate = slugify(base) or str(uuid.uuid4())[:8]
        result = candidate
        suffix = 2
        while result in existing:
            result = f"{candidate}_{suffix}"
            suffix += 1
        return result

    @staticmethod
    def _catalog_name_key(name: str) -> str:
        text = unicodedata.normalize("NFKD", name.casefold())
        text = "".join(c for c in text if not unicodedata.combining(c))
        return " ".join(text.replace("œ", "oe").replace("æ", "ae").split())

    def _check_category_name(self, name: str, exclude_id: str | None = None) -> None:
        key = self._catalog_name_key(name)
        if any(c.id != exclude_id and self._catalog_name_key(c.name) == key for c in self._categories):
            raise InventoryError("duplicate_category_name")

    def _check_product_name(self, name: str, category_id: str | None, exclude_id: str | None = None) -> None:
        key = self._catalog_name_key(name)
        if any(p.id != exclude_id and p.category_id == category_id and self._catalog_name_key(p.name) == key for p in self._products):
            raise InventoryError("duplicate_product_name")

    async def async_add_category(
        self,
        name: str,
        *,
        icon: str = "mdi:food",
        color: str | None = None,
        max_months: Any = None,
    ) -> Category:
        async with self._lock:
            name = self._validate_name(name)
            self._check_category_name(name)
            category = Category(
                id=self._unique_id(name, {c.id for c in self._categories}),
                name=name,
                icon=icon or "mdi:food",
                color=str(color) if color else None,
                order=max((c.order for c in self._categories), default=0) + 1,
                max_months=self._validate_weight(max_months),
            )
            self._categories.append(category)
            await self._async_save()
        self._notify_catalog()
        return category

    async def async_update_category(self, category_id: str, **changes: Any) -> Category:
        async with self._lock:
            category = self._get_category(category_id)
            if "name" in changes:
                name = self._validate_name(changes["name"])
                self._check_category_name(name, category.id)
                category.name = name
            if "icon" in changes and changes["icon"]:
                category.icon = str(changes["icon"])
            if "color" in changes:
                color = changes["color"]
                category.color = str(color) if color else None
            if "enabled" in changes:
                category.enabled = bool(changes["enabled"])
            if "max_months" in changes:
                category.max_months = self._validate_weight(changes["max_months"])
            await self._async_save()
        self._notify_catalog()
        return category

    async def async_delete_category(self, category_id: str) -> None:
        async with self._lock:
            category = self._get_category(category_id)
            self._categories.remove(category)
            for product in self._products:
                if product.category_id == category_id:
                    product.category_id = None
            await self._async_save()
        self._notify_catalog()

    async def async_reorder_categories(self, category_ids: list[str]) -> None:
        async with self._lock:
            known = {category.id for category in self._categories}
            for category_id in category_ids:
                if category_id not in known:
                    raise InventoryError(
                        ERR_CATEGORY_NOT_FOUND, {"category_id": category_id}
                    )
            order_map = {cid: index for index, cid in enumerate(category_ids, start=1)}
            fallback = len(category_ids) + 1
            for category in self._categories:
                category.order = order_map.get(category.id, fallback)
            await self._async_save()
        self._notify_catalog()

    async def async_add_product(
        self,
        name: str,
        *,
        category_id: str | None = None,
        icon: str | None = None,
        default_weight: Any = None,
        quick_weights: list[Any] | None = None,
        quick_pieces: list[Any] | None = None,
        ask_for_weight: bool = True,
    ) -> Product:
        async with self._lock:
            name = self._validate_name(name)
            category = self._get_category(category_id) if category_id is not None else None
            self._check_product_name(name, category_id)
            product = Product(
                id=self._unique_id(name, {p.id for p in self._products}),
                name=name,
                category_id=category_id,
                icon=(icon or "").strip() or (category.icon if category else "mdi:food"),
                default_weight=self._validate_weight(default_weight),
                quick_weights=[
                    w for w in (self._validate_weight(q) for q in quick_weights or []) if w
                ],
                quick_pieces=[
                    p for p in (self._validate_pieces(q) for q in quick_pieces or []) if p
                ],
                ask_for_weight=bool(ask_for_weight),
                order=max((p.order for p in self._products), default=0) + 1,
            )
            self._products.append(product)
            await self._async_save()
        self._notify_catalog()
        return product

    async def async_update_product(self, product_id: str, **changes: Any) -> Product:
        async with self._lock:
            product = self._get_product(product_id)
            if "name" in changes or "category_id" in changes:
                name = self._validate_name(changes.get("name", product.name))
                self._check_product_name(name, changes.get("category_id", product.category_id), product.id)
            if "name" in changes:
                product.name = name
            if "category_id" in changes:
                category_id = changes["category_id"]
                if category_id is not None:
                    self._get_category(category_id)
                product.category_id = category_id
            if "icon" in changes:
                category = self._get_category(product.category_id) if product.category_id is not None else None
                product.icon = str(changes["icon"] or "").strip() or (category.icon if category else "mdi:food")
            if "default_weight" in changes:
                product.default_weight = self._validate_weight(changes["default_weight"])
            if "quick_weights" in changes:
                product.quick_weights = [
                    w
                    for w in (
                        self._validate_weight(q)
                        for q in changes["quick_weights"] or []
                    )
                    if w
                ]
            if "quick_pieces" in changes:
                product.quick_pieces = [
                    p
                    for p in (
                        self._validate_pieces(q)
                        for q in changes["quick_pieces"] or []
                    )
                    if p
                ]
            if "ask_for_weight" in changes:
                product.ask_for_weight = bool(changes["ask_for_weight"])
            if "enabled" in changes:
                product.enabled = bool(changes["enabled"])
            await self._async_save()
        self._notify_catalog()
        return product

    async def async_delete_product(self, product_id: str) -> None:
        async with self._lock:
            product = self._get_product(product_id)
            self._products.remove(product)
            await self._async_save()
        self._notify_catalog()

    async def async_reorder_products(self, product_ids: list[str]) -> None:
        async with self._lock:
            known = {product.id for product in self._products}
            for product_id in product_ids:
                if product_id not in known:
                    raise InventoryError(
                        ERR_PRODUCT_NOT_FOUND, {"product_id": product_id}
                    )
            order_map = {pid: index for index, pid in enumerate(product_ids, start=1)}
            fallback = len(product_ids) + 1
            for product in self._products:
                product.order = order_map.get(product.id, fallback)
            await self._async_save()
        self._notify_catalog()

    async def async_restore_default_catalog(self) -> None:
        """Restore the default catalog. Never touches freezer items."""
        async with self._lock:
            self._seed_defaults()
            self._settings["defaults_seeded"] = True
            await self._async_save()
        self._notify_catalog()

    # ------------------------------------------------------------------
    # Freezer management

    async def async_add_freezer(
        self, name: str, *, icon: str = "mdi:snowflake"
    ) -> Freezer:
        async with self._lock:
            name = self._validate_name(name)
            freezer = Freezer(
                id=self._unique_id(name, set(self._freezers)),
                name=name,
                icon=icon or "mdi:snowflake",
            )
            self._freezers[freezer.id] = freezer
            await self._async_save()
        self._notify_freezers()
        return freezer

    async def async_update_freezer(self, freezer_id: str, **changes: Any) -> Freezer:
        async with self._lock:
            freezer = self._get_freezer(freezer_id)
            if "name" in changes:
                freezer.name = self._validate_name(changes["name"])
            if "icon" in changes and changes["icon"]:
                freezer.icon = str(changes["icon"])
            if "enabled" in changes:
                freezer.enabled = bool(changes["enabled"])
            await self._async_save()
        self._notify_freezers()
        return freezer

    async def async_delete_freezer(self, freezer_id: str) -> None:
        """Delete an empty freezer (the last freezer cannot be deleted)."""
        async with self._lock:
            freezer = self._get_freezer(freezer_id)
            if freezer.items:
                raise InventoryError(ERR_FREEZER_NOT_EMPTY, {"name": freezer.name})
            if len(self._freezers) <= 1:
                raise InventoryError(ERR_LAST_FREEZER)
            del self._freezers[freezer_id]
            await self._async_save()
        self._notify_freezers()

    # ------------------------------------------------------------------
    # Export / import

    @callback
    def export_data(self) -> dict[str, Any]:
        """Full data export (spec §26)."""
        return {
            "version": 1,
            "exported_at": dt_util.now().isoformat(),
            "categories": [category.to_dict() for category in self._categories],
            "products": [product.to_dict() for product in self._products],
            "freezers": [freezer.to_dict() for freezer in self._freezers.values()],
            "history": list(self._history),
        }

    async def async_import_data(self, data: dict[str, Any], mode: str) -> None:
        """Import an export file: 'merge' upserts, 'replace' overwrites."""
        try:
            categories = [
                Category.from_dict(raw) for raw in data.get("categories") or []
            ]
            products = [Product.from_dict(raw) for raw in data.get("products") or []]
            freezers = [
                Freezer.from_dict(raw.get("id") or f"freezer_{index}", raw)
                for index, raw in enumerate(data.get("freezers") or [], start=1)
            ]
            history = [
                event for event in (data.get("history") or []) if isinstance(event, dict)
            ]
        except (KeyError, TypeError, ValueError, AttributeError) as err:
            raise InventoryError(ERR_INVALID_IMPORT) from err

        if not freezers and not categories and not products:
            raise InventoryError(ERR_INVALID_IMPORT)

        async with self._lock:
            if mode == "replace":
                self._categories = categories
                self._products = products
                self._freezers = {freezer.id: freezer for freezer in freezers}
                self._history = history
                self._trim_history()
            else:  # merge
                by_id = {category.id: category for category in self._categories}
                for category in categories:
                    by_id[category.id] = category
                self._categories = list(by_id.values())

                products_by_id = {product.id: product for product in self._products}
                for product in products:
                    products_by_id[product.id] = product
                self._products = list(products_by_id.values())

                for freezer in freezers:
                    existing = self._freezers.get(freezer.id)
                    if existing is None:
                        self._freezers[freezer.id] = freezer
                    else:
                        known_ids = {item.id for item in existing.items}
                        existing.items.extend(
                            item for item in freezer.items if item.id not in known_ids
                        )
            await self._async_save()

        self._notify_catalog()
        self._notify_freezers()
        for freezer_id in self._freezers:
            self._notify_items(freezer_id)

    # ------------------------------------------------------------------
    # Statistics

    @callback
    def stats(self, freezer_id: str | None = None) -> dict[str, Any]:
        """Current composition + monthly consumption from the history log."""
        if freezer_id is not None:
            freezers = [self._get_freezer(freezer_id)]
        else:
            freezers = list(self._freezers.values())
        items = [item for freezer in freezers for item in freezer.items]
        now = dt_util.now()

        by_category: dict[str, dict[str, Any]] = {}
        for item in items:
            key = item.category_id or "_none"
            entry = by_category.setdefault(
                key,
                {
                    "category_id": item.category_id,
                    "category_name": item.category_name,
                    "count": 0,
                    "weight": 0,
                    "pieces": 0,
                },
            )
            entry["count"] += 1
            entry["weight"] += item.weight or 0
            entry["pieces"] += item.pieces or 0

        ages = [
            (now.year - item.year) * 12 + (now.month - item.month) for item in items
        ]
        oldest = min(items, key=lambda i: i.sort_key) if items else None
        current = {
            "item_count": len(items),
            "total_weight": sum(item.weight or 0 for item in items),
            "total_pieces": sum(item.pieces or 0 for item in items),
            "items_without_weight": sum(1 for item in items if item.weight is None),
            "avg_age_months": round(sum(ages) / len(ages), 1) if ages else None,
            "oldest_item": (
                {
                    "name": oldest.product_name,
                    "day": oldest.day,
                    "month": oldest.month,
                    "year": oldest.year,
                    "weight": oldest.weight,
                }
                if oldest
                else None
            ),
            "categories": sorted(
                by_category.values(), key=lambda c: (-c["weight"], -c["count"])
            ),
        }

        monthly: dict[str, dict[str, Any]] = {}
        for event in self._history:
            if freezer_id is not None and event.get("freezer_id") != freezer_id:
                continue
            month = str(event.get("ts", ""))[:7]
            if len(month) != 7:
                continue
            bucket = monthly.setdefault(
                month,
                {
                    "month": month,
                    "added_count": 0,
                    "added_weight": 0,
                    "added_pieces": 0,
                    "removed_count": 0,
                    "removed_weight": 0,
                    "removed_pieces": 0,
                    "removed_by_category": {},
                },
            )
            weight = event.get("weight") or 0
            pieces = event.get("pieces") or 0
            if event.get("type") == "added":
                bucket["added_count"] += 1
                bucket["added_weight"] += weight
                bucket["added_pieces"] += pieces
            elif event.get("type") == "removed":
                bucket["removed_count"] += 1
                bucket["removed_weight"] += weight
                bucket["removed_pieces"] += pieces
                category = event.get("category_id") or "_none"
                bucket["removed_by_category"][category] = (
                    bucket["removed_by_category"].get(category, 0) + weight
                )

        return {
            "current": current,
            "monthly": sorted(monthly.values(), key=lambda b: b["month"]),
        }
