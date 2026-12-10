"""Product icon defaults and explicit overrides."""
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from custom_components.freezer_inventory.coordinator import FreezerInventoryCoordinator, InventoryError
from custom_components.freezer_inventory.models import Category, Product


class ProductIconTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        with patch("custom_components.freezer_inventory.coordinator.FreezerStore"):
            self.c = FreezerInventoryCoordinator(MagicMock(), SimpleNamespace(options={}, data={}))
        self.c._categories = [Category(id="pork", name="Porc", icon="🐷"), Category(id="fish", name="Poisson", icon="mdi:fish")]
        self.c._async_save = AsyncMock()
        self.c._notify_catalog = MagicMock()

    async def test_default_category_icons_and_no_category(self):
        for category_id, icon in [("pork", "🐷"), ("fish", "mdi:fish"), (None, "mdi:food")]:
            for supplied in ({}, {"icon": ""}, {"icon": "  "}):
                product = await self.c.async_add_product(f"Produit {len(self.c._products)}", category_id=category_id, **supplied)
                self.assertEqual(product.icon, icon)
                self.assertEqual(Product.from_dict(product.to_dict()).icon, icon)

    async def test_explicit_icon_preserved(self):
        for icon in ("mdi:star", "mdi:food", "🥩"):
            product = await self.c.async_add_product(f"Produit {icon}", category_id="pork", icon=icon)
            self.assertEqual(product.icon, icon)
            await self.c.async_update_product(product.id, category_id="fish")
            self.assertEqual(product.icon, icon)

    async def test_clear_icon_uses_current_or_new_category(self):
        product = await self.c.async_add_product("Produit", category_id="pork", icon="mdi:star")
        await self.c.async_update_product(product.id, icon="")
        self.assertEqual(product.icon, "🐷")
        await self.c.async_update_product(product.id, category_id="fish", icon="")
        self.assertEqual(product.icon, "mdi:fish")
        await self.c.async_update_product(product.id, category_id=None, icon="")
        self.assertEqual(product.icon, "mdi:food")

    async def test_missing_category_does_not_create_product(self):
        with self.assertRaises(InventoryError):
            await self.c.async_add_product("Produit", category_id="missing")
        self.assertEqual(self.c._products, [])


if __name__ == "__main__":
    unittest.main()
