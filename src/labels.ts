import qrcode from "qrcode-generator";
import type { FreezerItem } from "./types";
import { formatDate, shortId } from "./localize";
import type { LocalizeFunc } from "./localize";

export const QR_PREFIX = "fi:";
export const QR_LINK_PARAM = "fi_item";

/** Resolves the string encoded in an item's QR code. */
export type QrData = (item: Pick<FreezerItem, "id">) => string;

/** Default QR payload: compact internal id (dense-print friendly). */
export function qrPayload(item: Pick<FreezerItem, "id">): string {
  return `${QR_PREFIX}${item.id}`;
}

/**
 * Deep-link QR payload: a dashboard URL the phone's native camera app can
 * open — the card detects the query parameter and opens the item dialog.
 */
export function qrLink(base: string, item: Pick<FreezerItem, "id">): string {
  const clean = base.split("#")[0].split("?")[0].replace(/\/+$/, "");
  return `${clean}?${QR_LINK_PARAM}=${item.id}`;
}

/**
 * Companion-app QR payload: a `homeassistant://navigate/...` deep link. The
 * app resolves it against its own server URL (verified in the Android app:
 * UrlUtil strips the prefix and keeps the query), so no public address is
 * needed. `basePath` is the dashboard path, e.g. "/lovelace/mrazak".
 */
export function qrAppLink(
  basePath: string,
  item: Pick<FreezerItem, "id">
): string {
  let path = basePath;
  if (/^https?:/i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      // keep as-is
    }
  }
  const clean = path.split("#")[0].split("?")[0].replace(/^\/+|\/+$/g, "");
  return `homeassistant://navigate/${clean}?${QR_LINK_PARAM}=${item.id}`;
}

/** Item id from a scanned QR payload ("fi:<id>" or a deep link), or null. */
export function itemIdFromQr(payload: string): string | null {
  if (payload.startsWith(QR_PREFIX)) return payload.slice(QR_PREFIX.length);
  try {
    const id = new URL(payload).searchParams.get(QR_LINK_PARAM);
    if (id) return id;
  } catch {
    // not a URL
  }
  return null;
}

/** SVG markup of a QR code. */
export function qrSvg(data: string, cellSize = 4): string {
  const qr = qrcode(0, "M");
  qr.addData(data);
  qr.make();
  return qr.createSvgTag({ cellSize, margin: 0, scalable: true });
}

export interface LabelFormat {
  /** null = A4 sheet with a grid of 88×36 mm labels */
  width: number | null;
  height: number | null;
}

/** Parse "a4" or "<W>x<H>" (mm, e.g. "50x30" for Niimbot B1/B21). */
export function parseLabelFormat(value: string | undefined): LabelFormat {
  const raw = (value || "").trim();
  const match = /^(\d{1,3})x(\d{1,3})$/.exec(raw === "40x30-text" ? "40x30" : raw);
  if (!match) return { width: null, height: null };
  return { width: Number(match[1]), height: Number(match[2]) };
}

export type LabelLayout = "text" | "qr";

interface TextLine {
  text: string;
  size: number;
  bold: boolean;
  ascent: number;
  x: number;
  y: number;
}

/** A shared measured layout: complete name, amount, date, optional note. */
export function textLabelLayout(
  item: FreezerItem, l: LocalizeFunc, width: number, height: number
): TextLine[] {
  const ctx = document.createElement("canvas").getContext("2d")!;
  const pad = 4 * PX_PER_MM; // Fixed 4 mm safe area on all four sides.
  const available = width - 2 * pad;
  const font = (size: number, bold: boolean) =>
    `${bold ? "700" : "400"} ${size}px Arial, sans-serif`;
  const wrap = (text: string, size: number, bold: boolean): string[] => {
    ctx.font = font(size, bold);
    // Reserve a small allowance for glyph overhang.
    const textWidth = available - 2;
    const lines: string[] = [];
    let line = "";
    const words = text.trim().split(/\s+/);
    for (const word of words) {
      if (line && ctx.measureText(`${line} ${word}`).width > textWidth) {
        lines.push(line);
        line = "";
      }
      // Even a long unbroken product name is kept in full.
      for (const char of (line ? " " : "") + word) {
        if (line && ctx.measureText(line + char).width > textWidth) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    if (line) lines.push(line);
    // Avoid a very short last line when a balanced two-line split fits.
    if (lines.length === 2 && words.length > 1) {
      let best = lines;
      let difference = Math.abs(ctx.measureText(lines[0]).width - ctx.measureText(lines[1]).width);
      for (let split = 1; split < words.length; split++) {
        const candidate = [words.slice(0, split).join(" "), words.slice(split).join(" ")];
        const widths = candidate.map(value => ctx.measureText(value).width);
        if (widths.every(value => value <= textWidth) && Math.abs(widths[0] - widths[1]) < difference) {
          best = candidate;
          difference = Math.abs(widths[0] - widths[1]);
        }
      }
      return best;
    }
    return lines;
  };
  const amounts: string[] = [];
  if (item.weight != null) amounts.push(`${item.weight} ${item.unit || "g"}`);
  if (item.pieces != null) amounts.push(l(item.pieces === 1 ? "label_piece_one" : "label_piece_many", { count: item.pieces }));
  let size = Math.min(width * 0.15, height * 0.21);
  // Prefer a small size reduction to splitting an ordinary product word.
  const minimumWordSize = Math.min(width * 0.075, height * 0.1);
  while (size > minimumWordSize) {
    ctx.font = font(size, true);
    if (item.product_name.trim().split(/\s+/).every(word => ctx.measureText(word).width <= available - 2)) break;
    size *= 0.94;
  }
  let rows: { text: string; size: number; bold: boolean; gap: number }[];
  let total: number;
  // Shrink the whole block only when wrapping would exceed the label height.
  do {
    rows = [];
    const add = (text: string, scale: number, bold: boolean, gap: number) => {
      if (!text) return;
      wrap(text, size * scale, bold).forEach((line, i) =>
        rows.push({ text: line, size: size * scale, bold, gap: i ? Math.max(4, size * 0.16) : gap }));
    };
    add(item.product_name, 1, true, 0);
    add(amounts.join(" · "), 0.78, true, Math.max(8, size * 0.24));
    add(formatDate(item), 0.52, false, Math.max(6, size * 0.22));
    add(item.note, 0.38, false, size * 0.16);
    total = rows.reduce((sum, row) => {
      ctx.font = font(row.size, row.bold);
      const metrics = ctx.measureText(row.text);
      return sum + metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent + row.gap;
    }, 0);
    if (total <= height - 2 * pad) break;
    size *= 0.94;
  } while (size > 0.5);
  let y = (height - total) / 2;
  return rows.map(row => {
    y += row.gap;
    ctx.font = font(row.size, row.bold);
    const metrics = ctx.measureText(row.text);
    const inkWidth = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
    const line = {
      ...row,
      x: (width - inkWidth) / 2 + metrics.actualBoundingBoxLeft,
      y,
      ascent: metrics.actualBoundingBoxAscent,
    };
    y += metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
    return line;
  });
}

/** Exported for the print renderer and preview checks. */
export function drawTextLabelCanvas(
  item: FreezerItem, l: LocalizeFunc, format: LabelFormat
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = (format.width ?? 50) * PX_PER_MM;
  canvas.height = (format.height ?? 30) * PX_PER_MM;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "alphabetic";
  for (const line of textLabelLayout(item, l, canvas.width, canvas.height)) {
    ctx.font = `${line.bold ? "700" : "400"} ${line.size}px Arial, sans-serif`;
    ctx.fillText(line.text, line.x, line.y + line.ascent);
  }
  // Thermal output must contain solid ink, not faint grayscale fringes
  // from antialiasing on curved glyph edges.
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const ink = pixels.data[i] < 192 ? 0 : 255;
    pixels.data[i] = ink;
    pixels.data[i + 1] = ink;
    pixels.data[i + 2] = ink;
    pixels.data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

function labelHtml(item: FreezerItem, l: LocalizeFunc, qrData: QrData): string {
  const amount: string[] = [];
  if (item.weight != null) amount.push(`${item.weight} ${item.unit || "g"}`);
  if (item.pieces != null) amount.push(`${item.pieces} ${l("pieces_short")}`);
  return `
    <div class="label">
      <div class="qr">${qrSvg(qrData(item))}<div class="id">${shortId(item.id)}</div></div>
      <div class="text">
        <div class="name">${escapeHtml(item.product_name)}</div>
        <div class="meta">${formatDate(item)}${
          amount.length ? " · " + amount.join(" · ") : ""
        }</div>
        ${item.note ? `<div class="note">${escapeHtml(item.note)}</div>` : ""}
      </div>
    </div>`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function labelPrinterCss(format: LabelFormat): string {
  // One label per page, page size = label size (for label printers with a
  // print driver, e.g. Brother/Dymo; Niimbot users use the image mode instead)
  const width = format.width ?? 88;
  const height = format.height ?? 36;
  const thin = height <= 20;
  return `
  @page { size: ${width}mm ${height}mm; margin: 0; }
  body { margin: 0; font-family: system-ui, sans-serif; color: #000; background: #fff; }
  .label {
    display: flex;
    align-items: center;
    gap: ${thin ? 1.5 : 3}mm;
    width: ${width}mm;
    height: ${height}mm;
    padding: ${thin ? 1 : 2}mm;
    box-sizing: border-box;
    page-break-after: always;
    overflow: hidden;
  }
  .qr { flex: none; width: ${height - (thin ? 2 : 4)}mm; height: ${height - (thin ? 2 : 4)}mm; }
  .qr svg { width: 100%; height: 100%; }
  .text { min-width: 0; }
  .name { font-size: ${thin ? 8 : 12}pt; font-weight: 700; line-height: 1.15; }
  .meta { font-size: ${thin ? 7 : 10}pt; margin-top: ${thin ? 0.5 : 1.5}mm; }
  .note { font-size: ${thin ? 6 : 8}pt; font-style: italic; margin-top: ${thin ? 0 : 1}mm; }
  .id { font-size: 5pt; font-family: monospace; color: #555; text-align: center; margin-top: 0.5mm; }`;
}

const A4_SHEET_CSS = `
  @page { margin: 10mm; }
  body {
    margin: 0;
    font-family: system-ui, sans-serif;
    color: #000;
    background: #fff;
    display: flex;
    flex-wrap: wrap;
    gap: 4mm;
    align-content: flex-start;
  }
  .label {
    display: flex;
    align-items: center;
    gap: 4mm;
    width: 88mm;
    min-height: 36mm;
    border: 0.3mm dashed #999;
    border-radius: 2mm;
    padding: 3mm;
    box-sizing: border-box;
    page-break-inside: avoid;
  }
  .qr { flex: none; width: 28mm; height: 28mm; }
  .qr svg { width: 100%; height: 100%; }
  .text { min-width: 0; }
  .name { font-size: 14pt; font-weight: 700; line-height: 1.2; }
  .meta { font-size: 12pt; margin-top: 1.5mm; }
  .note { font-size: 10pt; font-style: italic; margin-top: 1mm; }
  .id { font-size: 6pt; font-family: monospace; color: #555; text-align: center; margin-top: 0.5mm; }`;

/**
 * Print labels via a hidden iframe (more reliable than window.open in kiosk
 * browsers). Default is an A4 sheet with a grid of ~88×36 mm labels; with a
 * label format set, each page is exactly one label of that size.
 */
export function printLabels(
  items: FreezerItem[],
  l: LocalizeFunc,
  format: LabelFormat = { width: null, height: null },
  qrData: QrData = qrPayload,
  layout: LabelLayout = "qr"
): void {
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument;
  if (!doc) {
    iframe.remove();
    return;
  }
  const css = (format.width ? labelPrinterCss(format) : A4_SHEET_CSS) +
    (layout === "text" ? `.label { padding: 0; border: 0; } .label-image { display: block; width: 100%; height: 100%; }` : "");
  const markup = items.map(item => {
    if (layout === "qr") return labelHtml(item, l, qrData);
    const imageFormat = { width: format.width ?? 88, height: format.height ?? 36 };
    const src = drawTextLabelCanvas(item, l, imageFormat).toDataURL("image/png");
    return `<div class="label"><img class="label-image" src="${src}" alt="${escapeHtml(item.product_name)}"></div>`;
  }).join("");
  doc.open();
  doc.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Freezer Inventory Labels</title>
<style>${css}</style>
</head>
<body>${markup}</body>
</html>`);
  doc.close();

  // The document is written synchronously (no external resources), so it is
  // complete right after close() — waiting for iframe.onload here would miss
  // the event entirely (it fires during close, before a handler could attach).
  const win = iframe.contentWindow;
  if (win) {
    win.focus();
    win.print();
  }
  setTimeout(() => iframe.remove(), 60_000);
}

/**
 * The Home Assistant companion app WebView has no print support at all
 * (window.print is a silent no-op there) — detect it so the card can show
 * an explanation instead of doing nothing.
 */
export function printUnsupported(): boolean {
  return navigator.userAgent.includes("Home Assistant");
}

// ---------------------------------------------------------------------
// Image mode: render the label as a PNG for label-printer apps (Niimbot,
// Brother iPrint, …) that print images instead of exposing a print driver.

const PX_PER_MM = 8; // ≈203 dpi, the native resolution of most label printers

function drawLabelCanvas(
  item: FreezerItem,
  l: LocalizeFunc,
  format: LabelFormat,
  qrData: QrData
): HTMLCanvasElement {
  const widthMm = format.width ?? 50;
  const heightMm = format.height ?? 30;
  const width = widthMm * PX_PER_MM;
  const height = heightMm * PX_PER_MM;
  const thin = heightMm <= 20;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);

  // QR on the left: fits the height but never eats the text's width
  const pad = Math.round((thin ? 1 : 2) * PX_PER_MM);
  const qrSize = Math.min(height - 2 * pad, Math.round(width * 0.36));
  const qrY = Math.round((height - qrSize) / 2);
  const qr = qrcode(0, "M");
  qr.addData(qrData(item));
  qr.make();
  const modules = qr.getModuleCount();
  const cell = qrSize / modules;
  ctx.fillStyle = "#000";
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (qr.isDark(row, col)) {
        ctx.fillRect(
          pad + Math.floor(col * cell),
          qrY + Math.floor(row * cell),
          Math.ceil(cell),
          Math.ceil(cell)
        );
      }
    }
  }

  // Texts on the right: shrink the font to fit first, ellipsize only after
  const textX = pad + qrSize + pad;
  const maxTextWidth = width - textX - pad;

  const fitLine = (
    text: string,
    baseSize: number,
    style: string
  ): { text: string; font: string; size: number } => {
    let size = baseSize;
    const minSize = Math.round(baseSize * 0.6);
    let font = "";
    while (true) {
      font = `${style} ${size}px system-ui, sans-serif`.trim();
      ctx.font = font;
      if (ctx.measureText(text).width <= maxTextWidth || size <= minSize) break;
      size -= 1;
    }
    if (ctx.measureText(text).width <= maxTextWidth) return { text, font, size };
    let trimmed = text;
    while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxTextWidth) {
      trimmed = trimmed.slice(0, -1);
    }
    return { text: `${trimmed}…`, font, size };
  };

  const amount: string[] = [];
  if (item.weight != null) amount.push(`${item.weight} ${item.unit || "g"}`);
  if (item.pieces != null) amount.push(`${item.pieces} ${l("pieces_short")}`);
  const meta = `${formatDate(item)}${amount.length ? " · " + amount.join(" · ") : ""}`;

  const lines = [
    fitLine(item.product_name, Math.round((thin ? 2.9 : 4) * PX_PER_MM), "700"),
    fitLine(meta, Math.round((thin ? 2.4 : 3) * PX_PER_MM), ""),
  ];
  if (item.note && !thin) {
    lines.push(fitLine(item.note, Math.round(2.4 * PX_PER_MM), "italic"));
  }

  // Vertically center the text block next to the QR
  const gap = Math.round(0.9 * PX_PER_MM);
  const blockHeight =
    lines.reduce((sum, line) => sum + line.size, 0) + gap * (lines.length - 1);
  let y = Math.max(pad, Math.round((height - blockHeight) / 2));
  ctx.fillStyle = "#000";
  ctx.textBaseline = "top";
  for (const line of lines) {
    ctx.font = line.font;
    ctx.fillText(line.text, textX, y);
    y += line.size + gap;
  }
  if (!thin) {
    // Tiny id under the QR so a failed print can be matched to its item
    const idSize = Math.round(1.6 * PX_PER_MM);
    ctx.font = `${idSize}px monospace`;
    ctx.fillStyle = "#555";
    const idText = shortId(item.id);
    const idWidth = ctx.measureText(idText).width;
    ctx.fillText(
      idText,
      Math.max(2, pad + Math.round((qrSize - idWidth) / 2)),
      Math.min(height - idSize - 2, qrY + qrSize + 2)
    );
  }
  return canvas;
}

function labelFileName(item: FreezerItem): string {
  const slug = item.product_name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `stitek-${slug || "polozka"}-${String(item.month).padStart(2, "0")}-${item.year}.png`;
}

function dataUrlToFile(dataUrl: string, name: string): File {
  const [head, body] = dataUrl.split(",");
  const mime = /data:(.*?);/.exec(head)?.[1] ?? "image/png";
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new File([bytes], name, { type: mime });
}

function downloadDataUrl(dataUrl: string, name: string): void {
  const anchor = document.createElement("a");
  anchor.href = dataUrl;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * Render labels as PNG images and hand them to the system: one label is
 * offered to the Android/iOS share sheet (→ share straight into the Niimbot
 * or another label-printer app); multiple labels, or platforms without the
 * Web Share API, fall back to downloads.
 * Returns how the labels were delivered.
 */
export async function shareLabelImages(
  items: FreezerItem[],
  l: LocalizeFunc,
  format: LabelFormat,
  qrData: QrData = qrPayload,
  layout: LabelLayout = "qr"
): Promise<"shared" | "downloaded"> {
  const rendered = items.map((item) => ({
    name: labelFileName(item),
    dataUrl: (layout === "qr" ? drawLabelCanvas(item, l, format, qrData) : drawTextLabelCanvas(item, l, format)).toDataURL("image/png"),
  }));

  if (rendered.length === 1 && typeof navigator.share === "function") {
    try {
      const file = dataUrlToFile(rendered[0].dataUrl, rendered[0].name);
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file] });
        return "shared";
      }
    } catch (err) {
      if ((err as DOMException)?.name === "AbortError") return "shared";
      // fall through to download
    }
  }
  for (const label of rendered) {
    downloadDataUrl(label.dataUrl, label.name);
  }
  return "downloaded";
}

// ---------------------------------------------------------------------
// Direct printing via the hass-niimbot integration (service niimbot.print):
// the label is described as imagespec elements (text + qrcode) and rendered
// by the printer integration itself — crisp output, no PNG scaling.

export interface NiimbotPrintData {
  payload: Record<string, unknown>[];
  width: number;
  height: number;
}

/** Split a name into at most two lines that fit maxChars per line. */
function wrapName(name: string, maxChars: number): string[] {
  if (name.length <= maxChars) return [name];
  const words = name.split(/\s+/);
  if (words.length === 1) return [name];
  let first = words[0];
  let index = 1;
  while (
    index < words.length &&
    `${first} ${words[index]}`.length <= maxChars
  ) {
    first = `${first} ${words[index]}`;
    index += 1;
  }
  const rest = words.slice(index).join(" ");
  return rest ? [first, rest] : [first];
}

/**
 * Build the niimbot.print service data for one item. Layout follows the
 * proven manual recipe: texts on the left, QR filling the right side.
 */
export function niimbotPrintData(
  item: FreezerItem,
  l: LocalizeFunc,
  format: LabelFormat,
  font?: string,
  qrData: QrData = qrPayload,
  layout: LabelLayout = "qr"
): NiimbotPrintData {
  const widthMm = format.width ?? 50;
  const heightMm = format.height ?? 30;
  const width = widthMm * PX_PER_MM;
  const height = heightMm * PX_PER_MM;
  if (layout === "text") {
    const payload = textLabelLayout(item, l, width, height).map(line => ({
      type: "text",
      value: line.text,
      x: Math.round(line.x),
      y: Math.round(line.y),
      size: Math.max(1, Math.round(line.size)),
      ...(font ? { font } : {}),
    }));
    return { payload, width, height };
  }
  const thin = heightMm <= 20;

  const pad = thin ? 6 : 12;

  // QR sizing in the module-based form proven with hass-niimbot
  // (boxsize + eclevel: 2); the renderer adds a default 4-module border.
  const qr = qrcode(0, "H");
  qr.addData(qrData(item));
  qr.make();
  const modulesWithBorder = qr.getModuleCount() + 8;
  const qrBudget = Math.min(height - 2 * (thin ? 4 : 8), Math.round(width * 0.5));
  const boxsize = Math.max(2, Math.floor(qrBudget / modulesWithBorder));
  const qrSize = modulesWithBorder * boxsize;
  const qrX = width - qrSize - Math.max(4, pad - 8);
  const qrY = Math.round((height - qrSize) / 2);
  const textWidth = qrX - pad - 8;

  const nameBase = thin ? Math.round(height * 0.32) : 34;
  const metaBase = thin ? Math.round(height * 0.26) : 26;
  const noteSize = 20;
  const gap = thin ? 4 : 8;

  // Adaptive name size + wrapping (~0.55 px per char per size unit)
  const charsPerLine = (size: number) =>
    Math.max(3, Math.floor(textWidth / (size * 0.55)));
  let nameSize = nameBase;
  let nameLines = wrapName(item.product_name, charsPerLine(nameSize));
  const fitsName = () =>
    nameLines.every((line) => line.length <= charsPerLine(nameSize)) &&
    nameLines.length <= (thin ? 1 : 2);
  while (!fitsName() && nameSize > Math.round(nameBase * 0.6)) {
    nameSize -= 2;
    nameLines = wrapName(item.product_name, charsPerLine(nameSize));
  }
  if (nameLines.length > (thin ? 1 : 2)) {
    nameLines = nameLines.slice(0, thin ? 1 : 2);
    const last = nameLines.length - 1;
    const max = charsPerLine(nameSize);
    if (nameLines[last].length > max) {
      nameLines[last] = `${nameLines[last].slice(0, Math.max(1, max - 1))}…`;
    }
  }

  const amount: string[] = [];
  if (item.weight != null) amount.push(`${item.weight} ${item.unit || "g"}`);
  if (item.pieces != null) amount.push(`${item.pieces} ${l("pieces_short")}`);

  interface Line {
    value: string;
    size: number;
  }
  const lines: Line[] = nameLines.map((value) => ({ value, size: nameSize }));
  if (thin) {
    lines.push({
      value: `${formatDate(item)}${amount.length ? " · " + amount.join(" · ") : ""}`,
      size: metaBase,
    });
  } else {
    lines.push({ value: formatDate(item), size: metaBase });
    if (amount.length) lines.push({ value: amount.join(" · "), size: metaBase });
    if (item.note) lines.push({ value: item.note, size: noteSize });
  }

  // Drop the note, then shrink, if the block does not fit vertically
  const blockHeight = () =>
    lines.reduce((sum, line) => sum + line.size, 0) + gap * (lines.length - 1);
  if (blockHeight() > height - 2 * pad && item.note && !thin) {
    lines.pop();
  }

  let y = Math.max(pad, Math.round((height - blockHeight()) / 2));
  const payload: Record<string, unknown>[] = [];
  for (const line of lines) {
    payload.push({
      type: "text",
      value: line.value,
      x: pad,
      y,
      size: line.size,
      ...(font ? { font } : {}),
    });
    y += line.size + gap;
  }
  payload.push({
    type: "qrcode",
    data: qrData(item),
    x: qrX,
    y: qrY,
    boxsize,
    eclevel: 2,
  });
  if (!thin && height - (qrY + qrSize) >= 18) {
    payload.push({
      type: "text",
      value: shortId(item.id),
      x: qrX + Math.round(qrSize / 4),
      y: qrY + qrSize + 2,
      size: 14,
      ...(font ? { font } : {}),
    });
  }

  return { payload, width, height };
}
