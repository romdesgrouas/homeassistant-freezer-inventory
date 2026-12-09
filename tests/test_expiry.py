"""Calendar expiry, persistence, updates and date sensor (also runnable with unittest)."""
import copy
import unittest
from datetime import date, datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import voluptuous as vol
from custom_components.freezer_inventory.coordinator import FreezerInventoryCoordinator, InventoryError
from custom_components.freezer_inventory.models import FreezerItem
from custom_components.freezer_inventory.sensor import FreezerNextExpirySensor
from custom_components.freezer_inventory.services import ADD_ITEM_SCHEMA, UPDATE_ITEM_SCHEMA


class ExpiryTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.clock = patch("custom_components.freezer_inventory.coordinator.dt_util.now", return_value=datetime(2026, 12, 9, 12, tzinfo=timezone.utc))
        self.clock.start()
        self.addCleanup(self.clock.stop)
        self.saved = None
        self.store = SimpleNamespace(async_load=AsyncMock(side_effect=lambda: copy.deepcopy(self.saved)), async_save=AsyncMock(side_effect=self.save))
        self.entry = SimpleNamespace(options={"language": "fr", "old_months": 6}, data={"create_defaults": True})
        with patch("custom_components.freezer_inventory.coordinator.FreezerStore", return_value=self.store):
            self.c = FreezerInventoryCoordinator(MagicMock(), self.entry)
        self.c._fire = MagicMock()
        self.c._notify_items = MagicMock()
        self.c._notify_catalog = MagicMock()
        self.c._notify_freezers = MagicMock()
        await self.c.async_load()

    def save(self, data):
        self.saved = copy.deepcopy(data)

    async def add(self, **kw):
        data = ADD_ITEM_SCHEMA({"freezer_id": "main_freezer", "product_name": "Test", "month": 11, "year": 2026, "day": 9, **kw})
        return (await self.c.async_add_item(**data))[0]

    async def test_month_end_leap_year_and_unknown_day(self):
        for year, day in [(2024, 29), (2025, 28)]:
            item = FreezerItem(id="x", product_name="Test", month=1, year=year, day=31)
            self.assertEqual(item.expiry_date(1), date(year, 2, day))
        item = FreezerItem(id="x", product_name="Test", month=12, year=2026)
        self.assertEqual(item.expiry_date(2), date(2027, 2, 1))

    async def test_duration_precedence_and_legacy(self):
        a = await self.add(storage_months=2, product_id="chicken_breast")
        self.assertEqual(self.c.item_expiry_date(a), date(2027, 1, 9))
        await self.c.async_update_item("main_freezer", a.id, storage_months=None)
        self.assertEqual(self.c.item_expiry_date(a), date(2027, 9, 9))
        b = await self.add()
        self.assertEqual(self.c.item_expiry_date(b), date(2027, 5, 9))
        legacy = b.to_dict()
        legacy.pop("storage_months")
        self.assertIsNone(FreezerItem.from_dict(legacy).storage_months)

    async def test_priority_expired_today_future_and_empty(self):
        self.assertIsNone(self.c.expiry_summary("main_freezer")["next_expiry_date"])
        expired = await self.add(month=10, storage_months=1)
        today = await self.add(storage_months=1)
        future = await self.add(storage_months=2)
        summary = self.c.expiry_summary("main_freezer")
        self.assertEqual(summary["expired_item_count"], 1)
        self.assertEqual(summary["next_expiry_date"], "2026-11-09")
        self.assertEqual(summary["next_expiry_item"]["id"], expired.id)
        self.assertTrue(summary["next_expiry_item"]["expired"])
        await self.c.async_remove_item("main_freezer", expired.id)
        summary = self.c.expiry_summary("main_freezer")
        self.assertEqual(summary["next_expiry_date"], "2026-12-09")
        self.assertFalse(summary["next_expiry_item"]["expired"])
        await self.c.async_remove_item("main_freezer", today.id)
        self.assertEqual(self.c.expiry_summary("main_freezer")["next_expiry_date"], "2027-01-09")
        await self.c.async_update_item("main_freezer", future.id, storage_months=3)
        self.assertEqual(self.c.expiry_summary("main_freezer")["next_expiry_date"], "2027-02-09")
        await self.c.async_remove_item("main_freezer", future.id)
        self.assertIsNone(self.c.expiry_summary("main_freezer")["next_expiry_date"])
        self.assertEqual(self.c.expiry_summary("main_freezer")["expired_item_count"], 0)

    async def test_cocorico_screenshot_regression(self):
        await self.add(product_name="Aiguillettes de poulet", month=12, year=2026, storage_months=10)
        expired = await self.add(product_name="cocorico", day=None, month=11, year=2026, storage_months=1)
        summary = self.c.expiry_summary("main_freezer")
        self.assertEqual(summary["next_expiry_date"], "2026-12-01")
        self.assertEqual(summary["next_expiry_item"]["name"], "cocorico")
        self.assertTrue(summary["next_expiry_item"]["estimated"])
        self.assertTrue(summary["next_expiry_item"]["expired"])
        self.assertEqual(summary["expired_item_count"], 1)
        self.assertEqual(FreezerNextExpirySensor(self.c, "entry", self.c.freezers()[0]).native_value, date(2026, 12, 1))
        await self.c.async_remove_item("main_freezer", expired.id)
        self.assertEqual(self.c.expiry_summary("main_freezer")["next_expiry_date"], "2027-10-09")

    async def test_validation_is_atomic(self):
        item = await self.add(storage_months=3)
        for value in (0, -1, 121, 1.5, True, "3"):
            with self.assertRaises((vol.Invalid, InventoryError)):
                data = UPDATE_ITEM_SCHEMA({"freezer_id": "main_freezer", "item_id": item.id, "note": "bad", "storage_months": value})
                await self.c.async_update_item(**data)
            self.assertEqual(item.storage_months, 3)
            self.assertEqual(item.note, "")

    async def test_persistence_move_undo_import_and_estimation(self):
        item = await self.add(storage_months=2, day=None, quantity=2)
        await self.c.async_load()
        items = self.c.items("main_freezer")
        self.assertEqual(len(items), 2)
        self.assertTrue(all(i["storage_months"] == 2 for i in items))
        self.assertTrue(self.c.expiry_summary("main_freezer")["next_expiry_item"]["estimated"])
        target = await self.c.async_add_freezer("Second")
        await self.c.async_move_item(item.id, "main_freezer", target.id)
        raw = self.c.items(target.id)[0]
        await self.c.async_remove_item(target.id, item.id)
        await self.c.async_restore_item(target.id, raw)
        await self.c.async_import_data(self.c.export_data(), "replace")
        self.assertEqual(self.c.items(target.id)[0]["storage_months"], 2)

    async def test_date_sensor_and_daily_rollover(self):
        await self.add(storage_months=1)
        await self.add(storage_months=2)
        sensor = FreezerNextExpirySensor(self.c, "entry", self.c.freezers()[0])
        self.assertEqual(sensor.native_value, date(2026, 12, 9))
        with patch("custom_components.freezer_inventory.coordinator.dt_util.now", return_value=datetime(2026, 12, 10, 0, 0, 1, tzinfo=timezone.utc)):
            self.assertEqual(sensor.native_value, date(2026, 12, 9))
            self.assertTrue(sensor.extra_state_attributes["next_expiry_item"]["expired"])
            self.assertEqual(sensor.extra_state_attributes["expired_item_count"], 1)
        sensor.async_write_ha_state = MagicMock()
        sensor._midnight_update(datetime.now())
        sensor.async_write_ha_state.assert_called_once()


if __name__ == "__main__":
    unittest.main()
