"""Catalog names are unique after normalization."""
from tests.test_product_icons import ProductIconTests
from custom_components.freezer_inventory.coordinator import InventoryError


class CatalogDuplicateTests(ProductIconTests):
    async def test_product_variants_and_other_category(self):
        first = await self.c.async_add_product("Échine de porc", category_id="pork")
        for name in ["echine de porc", " ECHINE  DE PORC ", "Échine de porc"]:
            with self.assertRaises(InventoryError) as error:
                await self.c.async_add_product(name, category_id="pork")
            self.assertEqual(error.exception.code, "duplicate_product_name")
        other = await self.c.async_add_product("echine de porc", category_id="fish")
        with self.assertRaises(InventoryError):
            await self.c.async_update_product(other.id, category_id="pork")
        self.assertEqual(other.category_id, "fish")
        await self.c.async_update_product(first.id, name="ÉCHINE DE PORC")
        first.enabled = False
        with self.assertRaises(InventoryError):
            await self.c.async_add_product("echine de porc", category_id="pork")

    async def test_uncategorized_and_rename(self):
        await self.c.async_add_product("Bœuf")
        with self.assertRaises(InventoryError):
            await self.c.async_add_product("BOEUF")
        other = await self.c.async_add_product("Autre")
        with self.assertRaises(InventoryError):
            await self.c.async_update_product(other.id, name="boeuf")
        self.assertEqual(other.name, "Autre")

    async def test_categories_create_and_rename(self):
        first = await self.c.async_add_category("Pâtés maison")
        for name in ["pates maison", "  PÂTÉS   MAISON "]:
            with self.assertRaises(InventoryError) as error:
                await self.c.async_add_category(name)
            self.assertEqual(error.exception.code, "duplicate_category_name")
        other = await self.c.async_add_category("Autre")
        with self.assertRaises(InventoryError):
            await self.c.async_update_category(other.id, name="pates maison")
        self.assertEqual(other.name, "Autre")
        await self.c.async_update_category(first.id, name="PÂTÉS MAISON")
