import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

test("inventory printing follows the category filter and preserves every package", async (t) => {
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto("about:blank");
  await page.addScriptTag({ path: "custom_components/freezer_inventory/frontend/freezer-inventory-card.js", type: "module" });
  await page.waitForFunction(() => customElements.get("freezer-inventory-card"));
  await page.evaluate(async () => {
    const card = document.createElement("freezer-inventory-card");
    card.id = "card";
    card._config = { language: "fr", group_by: "products" };
    card._initStarted = true;
    card._loaded = true;
    card._dialogOpen = true;
    card._view = "list";
    card._categories = [{ id: "chicken", name: "Poulet", enabled: true }, { id: "pork", name: "Porc", enabled: true }];
    const base = { year: 2026, month: 12, day: 10, weight: 500, note: "" };
    card._items = [
      { ...base, id: "a", product_name: "Poulet", category_id: "chicken" },
      { ...base, id: "b", product_name: "Poulet", category_id: "chicken" },
      { ...base, id: "c", product_name: "Porc", category_id: "pork" },
    ];
    window.printed = [];
    card._print = async (items) => { window.printed.push(items.map(item => item.id)); };
    document.body.append(card);
    await card.updateComplete;
  });
  const view = page.locator("fi-list-view");
  const print = page.locator(".print-all-labels-btn");
  await print.click();
  assert.deepEqual(await page.evaluate(() => window.printed.at(-1)), ["a", "b", "c"]);
  await view.evaluate(async view => { view._filter = "chicken"; await view.updateComplete; });
  assert.match(await print.getAttribute("aria-label"), /cette catégorie/);
  await print.click();
  assert.deepEqual(await page.evaluate(() => window.printed.at(-1)), ["a", "b"]);
  await view.evaluate(async view => { view._filter = "pork"; view._grouped = false; await view.updateComplete; });
  await print.click();
  assert.deepEqual(await page.evaluate(() => window.printed.at(-1)), ["c"]);
  for (const viewport of [{ width: 1100, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    const button = await print.boundingBox();
    const segment = await page.locator(".segment").boundingBox();
    assert.ok(Math.abs(button.y + button.height / 2 - segment.y - segment.height / 2) < 1, "Print button must align with the view toggle");
    assert.ok(button.x >= 0 && segment.x + segment.width <= viewport.width, "Toolbar must fit the screen");
  }
  await view.evaluate(async view => { view._search = "no matches"; await view.updateComplete; });
  assert.equal(await print.isDisabled(), true);
  await page.locator("#card").evaluate(async card => {
    card._dialogOpen = false;
    card._config = { ...card._config, display_mode: "list" };
    await card.updateComplete;
  });
  await print.click();
  assert.deepEqual(await page.evaluate(() => window.printed.at(-1)), ["a", "b", "c"]);
});
