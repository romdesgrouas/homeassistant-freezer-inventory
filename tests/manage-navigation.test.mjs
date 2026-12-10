import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

test("catalog toolbar stays visible and restoration requires confirmation", async (t) => {
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto("about:blank");
  await page.addScriptTag({ path: "custom_components/freezer_inventory/frontend/freezer-inventory-card.js", type: "module" });
  await page.waitForFunction(() => customElements.get("freezer-inventory-card"));
  await page.evaluate(async () => {
    const card = document.createElement("freezer-inventory-card");
    card.id = "card";
    card._config = { language: "fr", name: "Congélateur cuisine", touch_mode: true };
    card._initStarted = true;
    card._loaded = true;
    card._dialogOpen = true;
    card._view = "manage";
    card._categories = Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: `Catégorie ${i}`, icon: "🐷", max_months: 6, enabled: true }));
    card._products = Array.from({ length: 60 }, (_, i) => ({ id: String(i), name: `Produit ${i}`, icon: "🐷", category_id: "0", enabled: true }));
    window.sent = [];
    window.prints = 0;
    card._print = async () => { window.prints++; };
    card.hass = { user: { is_admin: true }, callWS: async (data) => { window.sent.push(data); return {}; } };
    document.body.append(card);
    await card.updateComplete;
  });
  const content = page.locator(".dialog-content");
  const manage = page.locator("fi-manage-view");
  const actions = page.locator(".overview-actions");
  const add = page.locator(".add-catalog-btn");
  const back = page.locator(".picker-back-btn");

  for (const viewport of [{ width: 1100, height: 900 }, { width: 390, height: 844 }]) {
    await t.test(`fixed actions at ${viewport.width}px`, async () => {
      await page.setViewportSize(viewport);
      for (const tab of ["products", "categories"]) {
        await manage.evaluate(async (view, tab) => { view._setTab(tab); await view.updateComplete; }, tab);
        assert.match((await add.textContent()).trim(), tab === "products" ? /Ajouter un produit/ : /Ajouter une catégorie/);
        const before = await actions.boundingBox();
        await content.evaluate(el => { el.scrollTop = el.scrollHeight; });
        assert.equal(await content.evaluate(el => el.scrollTop > 0), true);
        const after = await actions.boundingBox();
        const panel = await content.boundingBox();
        const toolbar = await page.locator(".manage-toolbar").boundingBox();
        assert.ok(toolbar.y <= panel.y + 0.5, "No list content should bleed above the pinned toolbar");
        assert.ok(after.y >= panel.y && after.y + after.height <= panel.y + panel.height, "Actions must remain inside viewport");
        assert.ok(Math.abs(after.y - before.y) <= 15, "Toolbar must remain near the top");
        assert.equal(await back.isVisible(), true);
        const restoration = await page.locator(".restore-defaults-btn").boundingBox();
        assert.ok(restoration.y > after.y + after.height, "Restore action stays after the list");
      }
    });
  }

  await t.test("add and Back navigate to overview, then inventory", async () => {
    await add.click();
    assert.equal(await manage.evaluate(view => view._editing.kind), "category");
    await back.click();
    assert.equal(await manage.evaluate(view => view._editing), null);
    assert.equal(await actions.isVisible(), true);
    await back.click();
    assert.deepEqual(await page.locator("#card").evaluate(card => ({ open: card._dialogOpen, view: card._view })), { open: true, view: "list" });
    await page.locator("#card").evaluate(async card => { card._view = "manage"; await card.updateComplete; });
  });

  await t.test("printing remains accessible from the pinned toolbar", async () => {
    await content.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.locator(".print-all-btn").click();
    assert.equal(await page.evaluate(() => window.prints), 1);
  });

  await t.test("Cancel and header Back never restore; Confirm restores exactly once", async () => {
    const restores = () => page.evaluate(() => window.sent.filter(data => data.type === "freezer_inventory/restore_defaults").length);
    const restore = page.locator(".restore-defaults-btn");
    await restore.click();
    assert.equal(await restores(), 0);
    assert.match(await manage.locator(".confirm-text").textContent(), /Les articles du congélateur seront conservés/);
    await manage.getByRole("button", { name: "ANNULER", exact: true }).click();
    assert.equal(await restores(), 0);
    await restore.click();
    await back.click();
    assert.equal(await restores(), 0);
    assert.equal(await actions.isVisible(), true);
    await restore.click();
    await manage.getByRole("button", { name: "CONFIRMER", exact: true }).click();
    assert.equal(await restores(), 1);
    assert.equal(await actions.isVisible(), true);
  });
});
