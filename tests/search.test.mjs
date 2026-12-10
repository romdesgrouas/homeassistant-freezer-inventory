import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

test("search combines with inventory categories and scopes priority and printing", async (t) => {
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  await page.goto("about:blank");
  await page.addScriptTag({ path: "custom_components/freezer_inventory/frontend/freezer-inventory-card.js", type: "module" });
  await page.waitForFunction(() => customElements.get("freezer-inventory-card"));
  await page.evaluate(async () => {
    const NativeDate = Date;
    window.Date = class extends NativeDate { constructor(...args) { super(...(args.length ? args : ["2026-12-10T12:00:00"])); } };
    const card = document.createElement("freezer-inventory-card");
    card.id = "card";
    card._config = { language: "fr", group_by: "products" };
    card._initStarted = true;
    card._loaded = true;
    card._dialogOpen = true;
    card._view = "list";
    card._categories = [
      { id: "pork", name: "Porc", enabled: true },
      { id: "game", name: "Gibier", enabled: true },
      { id: "beef", name: "Bœuf", enabled: true },
    ];
    card._products = [
      { id: "pork", name: "Échine de porc", category_id: "pork", enabled: true },
      { id: "boar", name: "Sanglier", category_id: "game", enabled: true },
      { id: "beef", name: "Bœuf bourguignon", category_id: "beef", enabled: true },
      { id: "hidden", name: "Échine masquée", category_id: "pork", enabled: false },
    ];
    const base = { year: 2026, month: 12, day: 10, storage_months: 12, weight: 500, note: "" };
    card._items = [
      { ...base, id: "old", product_id: "pork", category_id: "pork", product_name: "Échine de porc", month: 10, storage_months: 1, note: "Marinée à la bière" },
      { ...base, id: "fresh", product_id: "pork", category_id: "pork", product_name: "Échine de porc" },
      { ...base, id: "boar", product_id: "boar", category_id: "game", product_name: "Sanglier" },
      { ...base, id: "beef", product_id: "beef", category_id: "beef", product_name: "Bœuf bourguignon" },
    ];
    window.printed = [];
    card._print = async items => { window.printed = items.map(i => i.id); };
    document.body.append(card);
    await card.updateComplete;
  });
  const view = page.locator("fi-list-view");
  const search = page.locator("#inventory-search");
  const summary = page.locator(".expiry-summary");
  assert.match(await summary.textContent(), /Échine de porc/);
  await view.getByRole("button", { name: /^Gibier · 1$/ }).click();
  assert.match(await summary.textContent(), /Sanglier/);
  assert.doesNotMatch(await summary.textContent(), /déjà expiré/);
  await search.fill("ECHINE");
  assert.match(await page.locator(".no-search-results").textContent(), /Aucun produit/);
  assert.equal(await page.locator(".print-all-labels-btn").isDisabled(), true);
  await search.fill("");
  assert.match(await summary.textContent(), /Sanglier/);
  await view.getByRole("button", { name: /^Porc · 2$/ }).click();
  await search.fill("porc echine");
  assert.equal(await view.getByRole("button", { name: /^Tous · 4$/ }).count(), 1);
  assert.equal(await view.getByRole("button", { name: /^Porc · 2$/ }).count(), 1);
  assert.equal(await view.locator(".group-row").count(), 1);
  assert.match(await page.locator(".dialog-total").textContent(), /4 articles/);
  await page.locator(".print-all-labels-btn").click();
  assert.deepEqual(await page.evaluate(() => window.printed), ["old", "fresh"]);
  await search.fill("biere");
  assert.equal(await view.getByRole("button", { name: /^Porc · 2$/ }).count(), 1, "Category totals remain independent of text search");
  await page.locator(".print-all-labels-btn").click();
  assert.deepEqual(await page.evaluate(() => window.printed), ["old"]);
  assert.match(await page.locator(".print-all-labels-btn").getAttribute("aria-label"), /résultats/);
  await view.getByRole("button", { name: /^Tous · 4$/ }).click();
  await search.fill("boeuf");
  assert.match(await summary.textContent(), /Bœuf bourguignon/);
  await view.evaluate(async view => { view._grouped = false; await view.updateComplete; });
  assert.equal(await view.locator(".item-row").count(), 1);
  await page.setViewportSize({ width: 390, height: 844 });
  const box = await search.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390);

  await page.locator("#card").evaluate(async card => { card._view = "picker"; await card.updateComplete; });
  const picker = page.locator("fi-product-picker");
  const productSearch = page.locator("#product-search");
  await productSearch.fill("ECHINE");
  assert.equal(await picker.locator(".tile:not(.other)").count(), 1);
  await productSearch.fill("gibier");
  assert.match(await picker.locator(".tile:not(.other)").textContent(), /Sanglier/);
  await productSearch.fill("boeuf");
  await picker.locator(".tile:not(.other)").click();
  assert.equal(await page.locator("#card").evaluate(card => card._pickedProduct.id), "beef");
  await page.locator("#card").evaluate(async card => { card._view = "picker"; await card.updateComplete; });
  await productSearch.fill("zzzzzz");
  assert.equal(await picker.locator(".tile:not(.other)").count(), 0);
  assert.match(await picker.locator(".no-search-results").textContent(), /Aucun produit/);
  await picker.locator(".other").click();
  assert.equal(await page.locator("#card").evaluate(card => card._customProduct), true);
});
