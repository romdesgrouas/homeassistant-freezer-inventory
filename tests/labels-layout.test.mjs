import assert from "node:assert/strict";
import test from "node:test";
import { rollup } from "rollup";
import typescript from "@rollup/plugin-typescript";
import { nodeResolve } from "@rollup/plugin-node-resolve";
import commonjs from "@rollup/plugin-commonjs";
import { chromium } from "playwright";

test("text labels keep readable gaps, balanced names and clean monochrome glyphs", async (t) => {
  const bundle = await rollup({ input: "src/labels.ts", plugins: [nodeResolve(), commonjs(), typescript()] });
  const { output } = await bundle.generate({ format: "iife", name: "labels" });
  await bundle.close();
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto("about:blank");
  await page.addScriptTag({ content: output[0].code });
  const result = await page.evaluate(() => {
    const localize = (key, vars) => key === "label_piece_one" ? `${vars.count} pièce` : key === "label_piece_many" ? `${vars.count} pièces` : key;
    const base = { id: "test", product_name: "Hanche de porc", weight: null, pieces: 1, unit: "g", day: 7, month: 11, year: 2026, note: "" };
    let strokes = 0;
    const nativeStroke = CanvasRenderingContext2D.prototype.strokeText;
    CanvasRenderingContext2D.prototype.strokeText = function (...args) { strokes++; return nativeStroke.apply(this, args); };
    for (const name of ["Hanche de porc", "Aiguillettes de poulet", "Poulet", "ÉPINARDS ŒUFS À LA CRÈME", "Préparation de légumes et aiguillettes de poulet marinées pour un repas familial", "X".repeat(100)]) {
      const item = { ...base, product_name: name };
      const canvas = labels.drawTextLabelCanvas(item, localize, { width: 40, height: 30 });
      const ctx = canvas.getContext("2d");
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let y = 0; y < 240; y++) for (let x = 0; x < 320; x++) {
        const offset = (y * 320 + x) * 4;
        if (![0, 255].includes(pixels[offset]) || pixels[offset + 1] !== pixels[offset] || pixels[offset + 2] !== pixels[offset] || pixels[offset + 3] !== 255) throw Error("Grayscale fringe");
        if ((x < 32 || x >= 288 || y < 32 || y >= 208) && pixels[offset] !== 255) throw Error("4 mm margin violated");
      }
      const rows = labels.textLabelLayout(item, localize, 320, 240);
      const names = rows.filter(row => row.bold && row.text !== "1 pièce");
      if (names.map(row => row.text).join("").replace(/\s/g, "") !== name.replace(/\s/g, "")) throw Error("Truncated name");
      if (name === "Hanche de porc" && names.map(row => row.text).join("|") !== "Hanche|de porc") throw Error("Unbalanced wrapping");
      if (name === "Aiguillettes de poulet" && names.map(row => row.text).join("|") !== "Aiguillettes|de poulet") throw Error("Ordinary word split");
      if (name === "Poulet" && names.length !== 1) throw Error("Unnecessary wrapping");
      for (let i = 1; i < rows.length; i++) {
        const previous = rows[i - 1];
        ctx.font = `${previous.bold ? "700" : "400"} ${previous.size}px Arial, sans-serif`;
        const metrics = ctx.measureText(previous.text);
        const bottom = previous.y + metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
        if (rows[i].y - bottom < 3.99) throw Error("Insufficient line spacing");
      }
    }
    CanvasRenderingContext2D.prototype.strokeText = nativeStroke;
    const multiple = labels.textLabelLayout({ ...base, pieces: 2 }, localize, 320, 240);
    if (!multiple.some(row => row.text === "2 pièces")) throw Error("Plural piece label");
    const qr = labels.niimbotPrintData(base, localize, { width: 40, height: 30 });
    if (!qr.payload.some(element => element.type === "qrcode")) throw Error("Original QR format changed");
    return { strokes };
  });
  assert.equal(result.strokes, 0, "Artificial glyph outlines must not reintroduce white artifacts");
});
