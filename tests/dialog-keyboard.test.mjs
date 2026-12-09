import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

// Run after npm run build. Set PLAYWRIGHT_CHANNEL=msedge to use installed Edge.
test("popup text entry is isolated from dashboard keyboard shortcuts", async (t) => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto("about:blank");
  await page.addScriptTag({ path: "custom_components/freezer_inventory/frontend/freezer-inventory-card.js", type: "module" });
  await page.waitForFunction(() => customElements.get("fi-manage-view"));
  await page.evaluate(async () => {
    const card = document.createElement("freezer-inventory-card");
    card.id = "test-card";
    card._config = { language: "fr" };
    card._initStarted = true;
    card._loaded = true;
    card._dialogOpen = true;
    card._view = "manage";
    window.sent = [];
    window.leakedKeys = [];
    card.hass = {
      user: { is_admin: true },
      callWS: async (data) => { window.sent.push(data); return { category: {}, product: {} }; },
      callService: async (_domain, _service, data) => { window.sent.push(data); },
    };
    document.body.append(card);
    await card.updateComplete;
    for (const type of ["keydown", "keypress", "keyup"]) {
      document.addEventListener(type, (event) => {
        window.leakedKeys.push({ type, key: event.key });
        if (event.key === " ") event.preventDefault();
      });
    }
  });

  for (const kind of ["category", "product"]) {
    for (const editing of [false, true]) {
      await t.test(`${kind}: ${editing ? "rename" : "create"} with typed spaces`, async () => {
        await page.evaluate(async ({ kind, editing }) => {
          const view = document.querySelector("#test-card").shadowRoot.querySelector("fi-manage-view");
          const existing = editing ? { id: "existing", name: "Old", quick_weights: [], quick_pieces: [] } : null;
          if (kind === "category") view._startEditCategory(existing);
          else view._startEditProduct(existing);
          window.leakedKeys = [];
          await view.updateComplete;
        }, { kind, editing });
        const field = page.locator("fi-manage-view input[type=text]").first();
        await field.click();
        await field.press("ControlOrMeta+A");
        const name = kind === "category" ? "Viande  de porc" : "Échine de porc";
        await field.pressSequentially(name);
        assert.equal(await field.inputValue(), name);
        // Tab must retain its native focus-navigation behavior.
        await field.press("Tab");
        assert.equal(await field.evaluate((el) => el.getRootNode().activeElement === el), false);
        await page.evaluate(async (kind) => {
          const view = document.querySelector("#test-card").shadowRoot.querySelector("fi-manage-view");
          if (kind === "category") await view._saveCategory();
          else await view._saveProduct();
        }, kind);
        const payload = await page.evaluate(() => window.sent.at(-1));
        assert.equal(payload.name, name);
        assert.equal(payload.type, `freezer_inventory/${kind}/${editing ? "update" : "create"}`);
        assert.deepEqual(await page.evaluate(() => window.leakedKeys), []);
      });
    }
  }

  await t.test("custom package name accepts spaces and Escape still closes the popup", async () => {
    await page.evaluate(async () => {
      const card = document.querySelector("#test-card");
      card._view = "form";
      card._customProduct = true;
      await card.updateComplete;
    });
    const field = page.locator("fi-item-form #name");
    await field.click();
    await field.pressSequentially("Bœuf à mijoter");
    assert.equal(await field.inputValue(), "Bœuf à mijoter");
    await field.press("Escape");
    assert.equal(await page.evaluate(() => document.querySelector("#test-card")._dialogOpen), false);
    // Shortcut suppression is scoped to the popup, not the whole document.
    await page.evaluate(() => {
      const outside = document.createElement("input");
      outside.id = "outside";
      document.body.append(outside);
    });
    await page.locator("#outside").pressSequentially("a b");
    assert.equal(await page.locator("#outside").inputValue(), "ab");
  });

  await t.test("picker Back button remains visible while scrolling and returns to inventory", async () => {
    await page.evaluate(async () => {
      const card = document.querySelector("#test-card");
      card._products = Array.from({ length: 60 }, (_, i) => ({
        id: String(i), name: `Produit ${i}`, enabled: true, category_id: null,
      }));
      card._view = "picker";
      card._dialogOpen = true;
      await card.updateComplete;
      const content = card.shadowRoot.querySelector(".dialog-content");
      content.scrollTop = content.scrollHeight;
    });
    const back = page.locator(".picker-back-btn");
    assert.equal(await back.isVisible(), true);
    assert.equal((await back.textContent()).trim(), "Retour");
    assert.equal(await page.locator(".dialog-content").evaluate(el => el.scrollTop > 0), true);
    const header = await page.locator(".dialog-header").boundingBox();
    const button = await back.boundingBox();
    assert.ok(button.y >= header.y && button.y + button.height <= header.y + header.height);
    await back.click();
    assert.deepEqual(await page.evaluate(() => {
      const card = document.querySelector("#test-card");
      return { open: card._dialogOpen, view: card._view, scroll: card.shadowRoot.querySelector(".dialog-content").scrollTop };
    }), { open: true, view: "list", scroll: 0 });
    assert.equal(await page.locator(".picker-back-btn").count(), 0);
  });


  await t.test("category icon suggestion, custom override and clear fallback", async () => {
    await page.evaluate(async () => {
      const card = document.querySelector("#test-card");
      card._categories = [
        { id: "pork", name: "Porc", icon: "🐷" },
        { id: "fish", name: "Poisson", icon: "mdi:fish" },
      ];
      card._view = "manage";
      await card.updateComplete;
      const view = card.shadowRoot.querySelector("fi-manage-view");
      view._startEditProduct(null);
      await view.updateComplete;
    });
    const category = page.locator("fi-manage-view select");
    const icon = page.locator("fi-manage-view #catalog-icon");
    await category.selectOption("pork");
    assert.equal(await icon.inputValue(), "🐷");
    await category.selectOption("fish");
    assert.equal(await icon.inputValue(), "mdi:fish");
    await icon.fill("mdi:star");
    await category.selectOption("pork");
    assert.equal(await icon.inputValue(), "mdi:star");
    await icon.fill("");
    await page.evaluate(async () => {
      const view = document.querySelector("#test-card").shadowRoot.querySelector("fi-manage-view");
      view._fName = "Test";
      await view._saveProduct();
    });
    assert.equal(await page.evaluate(() => window.sent.at(-1).icon), "🐷");
    await page.evaluate(async () => {
      const view = document.querySelector("#test-card").shadowRoot.querySelector("fi-manage-view");
      view._startEditProduct({ id: "existing", name: "Test", category_id: "pork", icon: "mdi:star" });
      await view.updateComplete;
    });
    await category.selectOption("fish");
    assert.equal(await icon.inputValue(), "mdi:star");
  });

  await t.test("native icon selector contract supports MDI and custom emoji values", async () => {
    await page.evaluate(async () => {
      // A test double for HA's lazily loaded selector. HA supplies the
      // actual searchable MDI catalog; this verifies our binding/events.
      customElements.define("ha-selector", class extends HTMLElement {});
      const view = document.querySelector("#test-card").shadowRoot.querySelector("fi-manage-view");
      view._startEditProduct(null);
      await Promise.resolve();
      await view.updateComplete;
    });
    let selector = page.locator("fi-manage-view ha-selector");
    assert.equal(await selector.count(), 1);
    await page.locator("fi-manage-view select").selectOption("fish");
    assert.deepEqual(await selector.evaluate(el => ({ selector: el.selector, value: el.value, required: el.required })), {
      selector: { icon: { placeholder: "mdi:fish" } }, value: "mdi:fish", required: false,
    });
    await selector.evaluate(el => el.dispatchEvent(new CustomEvent("value-changed", { detail: { value: "mdi:pig" } })));
    await page.evaluate(async () => {
      const view = document.querySelector("#test-card").shadowRoot.querySelector("fi-manage-view");
      view._fName = "Pig";
      await view._saveProduct();
      view._startEditCategory(null);
      await view.updateComplete;
    });
    assert.equal(await page.evaluate(() => window.sent.at(-1).icon), "mdi:pig");
    selector = page.locator("fi-manage-view ha-selector");
    await selector.evaluate(el => el.dispatchEvent(new CustomEvent("value-changed", { detail: { value: "🐷" } })));
    await page.evaluate(async () => {
      const view = document.querySelector("#test-card").shadowRoot.querySelector("fi-manage-view");
      view._fName = "Porc";
      await view._saveCategory();
    });
    assert.equal(await page.evaluate(() => window.sent.at(-1).icon), "🐷");
  });

});
