import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

test("inventory uses product icons before category icons in all list modes", async (t) => {
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto("about:blank");
  await page.addScriptTag({ path: "custom_components/freezer_inventory/frontend/freezer-inventory-card.js", type: "module" });
  await page.waitForFunction(() => customElements.get("freezer-inventory-card"));
  const result = await page.evaluate(async () => {
    const card = document.createElement("freezer-inventory-card");
    card.id = "card";
    card._config = { language: "fr", group_by: "items" };
    card._initStarted = true;
    card._loaded = true;
    card._dialogOpen = true;
    card._view = "list";
    card._categories = [{ id: "game", name: "Gibier", icon: "🏞️", max_months: 12, enabled: true }];
    card._products = [{ id: "boar", name: "Sanglier", icon: "🐗" }, { id: "hare", name: "Lièvre entier", icon: "🐇" }];
    const base = { year: 2026, month: 12, day: 10, category_id: "game", note: "", weight: null };
    card._items = [
      { ...base, id: "b", product_id: "boar", product_name: "Sanglier" },
      { ...base, id: "h", product_id: "hare", product_name: "Lièvre entier" },
      { ...base, id: "custom", product_id: null, product_name: "Autre gibier" },
      { ...base, id: "deleted", product_id: "missing", product_name: "Produit supprimé" },
      { ...base, id: "none", category_id: null, product_id: null, product_name: "Sans catégorie" },
    ];
    document.body.append(card);
    await card.updateComplete;
    const view = card.shadowRoot.querySelector("fi-list-view");
    await view.updateComplete;
    const icons = (selector) => [...view.shadowRoot.querySelectorAll(selector)].map(row => {
      const avatar = row.querySelector(".avatar");
      return avatar.querySelector(".emoji-icon")?.textContent || avatar.querySelector("ha-icon")?.getAttribute("icon");
    });
    const individual = icons(".item-row");
    view._grouped = true;
    view._expanded = new Set(card._items.map(item => item.product_name.toLocaleLowerCase()));
    await view.updateComplete;
    const grouped = icons(".group-row");
    const expanded = icons(".nested");
    // Product icons must refresh when the catalog changes, without editing packages.
    card._products = [{ id: "boar", name: "Sanglier", icon: "mdi:pig" }, card._products[1]];
    await card.updateComplete;
    await view.updateComplete;
    const changed = view._iconFor(card._items[0]);
    card.remove();
    return { individual, grouped, expanded, changed };
  });
  assert.deepEqual(result.individual, ["🐗", "🐇", "🏞️", "🏞️", "mdi:snowflake"]);
  assert.deepEqual(result.grouped, ["🏞️", "🐇", "🏞️", "🐗", "mdi:snowflake"]);
  assert.deepEqual(result.expanded, result.grouped);
  assert.equal(result.changed, "mdi:pig");
});
