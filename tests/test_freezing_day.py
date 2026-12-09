"""Optional freezing day across services, storage and calendar validation."""
import pytest
import voluptuous as vol
from homeassistant.exceptions import ServiceValidationError
from custom_components.freezer_inventory.const import DEFAULT_FREEZER_ID, DOMAIN
from custom_components.freezer_inventory.models import FreezerItem
from .conftest import get_items


async def create(hass, **changes):
    data = {"freezer_id": DEFAULT_FREEZER_ID, "product_name": "Test", "month": 2, "year": 2024, **changes}
    result = await hass.services.async_call(DOMAIN, "add_item", data, blocking=True, return_response=True)
    return result["item_ids"][0]


async def update(hass, item_id, **changes):
    await hass.services.async_call(DOMAIN, "update_item", {"freezer_id": DEFAULT_FREEZER_ID, "item_id": item_id, **changes}, blocking=True)


async def test_optional_day_and_reload(hass, setup_integration):
    await create(hass)
    await create(hass, day=29)
    assert [i["day"] for i in get_items(hass)] == [None, 29]
    await hass.config_entries.async_reload(setup_integration.entry_id)
    await hass.async_block_till_done()
    assert [i["day"] for i in get_items(hass)] == [None, 29]


@pytest.mark.parametrize("changes", [{"day": 29, "year": 2025}, {"day": 31, "month": 4}, {"day": 0}, {"day": 32}, {"day": 1.5}])
async def test_invalid_day_add(hass, setup_integration, changes):
    with pytest.raises((ServiceValidationError, vol.Invalid)):
        await create(hass, **changes)
    assert get_items(hass) == []


async def test_update_preserve_clear_and_atomic_validation(hass, setup_integration):
    item_id = await create(hass, day=29)
    await update(hass, item_id, note="unchanged day")
    assert get_items(hass)[0]["day"] == 29
    with pytest.raises(ServiceValidationError):
        await update(hass, item_id, year=2025, note="must not persist")
    assert get_items(hass)[0]["year"] == 2024
    assert get_items(hass)[0]["note"] == "unchanged day"
    await update(hass, item_id, day=None, year=2025)
    assert get_items(hass)[0]["day"] is None
    await update(hass, item_id, day=28)
    assert get_items(hass)[0]["day"] == 28


def test_legacy_and_invalid_stored_day():
    legacy = {"id": "legacy", "product_name": "Test", "month": 2, "year": 2025}
    assert FreezerItem.from_dict(legacy).day is None
    assert FreezerItem.from_dict({**legacy, "day": 31}).day is None
    assert FreezerItem.from_dict({**legacy, "day": 28}).to_dict()["day"] == 28


async def test_day_survives_move_undo_and_export(hass, setup_integration):
    item_id = await create(hass, day=29)
    coordinator = hass.data[DOMAIN]
    target = await coordinator.async_add_freezer("Second")
    await coordinator.async_move_item(item_id, DEFAULT_FREEZER_ID, target.id)
    raw = coordinator.items(target.id)[0]
    await coordinator.async_remove_item(target.id, item_id)
    await coordinator.async_restore_item(target.id, raw)
    assert coordinator.items(target.id)[0]["day"] == 29
    exported = coordinator.export_data()
    await coordinator.async_import_data(exported, "replace")
    assert coordinator.items(target.id)[0]["day"] == 29
