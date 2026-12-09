"""Categories for custom-name packages."""
import pytest
from homeassistant.exceptions import ServiceValidationError
from custom_components.freezer_inventory.const import DEFAULT_FREEZER_ID, DOMAIN
from .conftest import get_items


async def create(hass, **changes):
    return await hass.services.async_call(
        DOMAIN, "add_item",
        {"freezer_id": DEFAULT_FREEZER_ID, "product_name": "Custom", "month": 12, "year": 2026, **changes},
        blocking=True, return_response=True,
    )


async def test_custom_category_multiple_packages_and_reload(hass, setup_integration):
    await create(hass, category_id="chicken", quantity=2)
    items = get_items(hass)
    assert len(items) == 2
    assert all(i["category_id"] == "chicken" and i["category_name"] == "Kuřecí" for i in items)
    assert all(i["product_id"] is None for i in items)
    await hass.config_entries.async_reload(setup_integration.entry_id)
    await hass.async_block_till_done()
    assert all(i["category_id"] == "chicken" for i in get_items(hass))


@pytest.mark.parametrize("category", [None, "chicken"])
async def test_optional_custom_category(hass, setup_integration, category):
    await create(hass, category_id=category)
    assert get_items(hass)[0]["category_id"] == category


async def test_invalid_category_no_items_created(hass, setup_integration):
    with pytest.raises(ServiceValidationError):
        await create(hass, category_id="missing", quantity=2)
    assert get_items(hass) == []


async def test_preset_keeps_its_category(hass, setup_integration):
    await create(hass, product_id="chicken_breast", category_id="pork")
    assert get_items(hass)[0]["category_id"] == "chicken"
