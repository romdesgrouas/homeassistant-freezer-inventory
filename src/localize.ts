import { cs } from "./translations/cs";
import { de } from "./translations/de";
import { de_at } from "./translations/de_at";
import { fr } from "./translations/fr";
import { en } from "./translations/en";
import type { FreezerItem } from "./types";

const DICTS: Record<string, Record<string, string>> = { cs, en, de, de_at, fr };

export type LocalizeFunc = (
  key: string,
  vars?: Record<string, string | number>
) => string;

export function createLocalize(language: string): LocalizeFunc {
  const dict = DICTS[language] ?? en;
  return (key, vars) => {
    let text = dict[key] ?? en[key] ?? key;
    if (vars) {
      for (const [name, value] of Object.entries(vars)) {
        text = text.replaceAll(`{${name}}`, String(value));
      }
    }
    return text;
  };
}

/** Czech-style plural selection; English collapses few/many to the same text. */
export function itemCountText(localize: LocalizeFunc, count: number): string {
  let key = "items_many";
  if (count === 1) key = "items_one";
  else if (count >= 2 && count <= 4) key = "items_few";
  return localize(key, { count });
}

export function formatDate(item: Pick<FreezerItem, "day" | "month" | "year">): string {
  return `${item.day != null ? String(item.day).padStart(2, "0") + "/" : ""}${String(item.month).padStart(2, "0")}/${item.year}`;
}

/** Full label used in confirmations: "Kuřecí prsa · 06/2026 · 500 g · 6 ks". */
export function itemLabel(item: FreezerItem, localize?: LocalizeFunc): string {
  const parts = [item.product_name, formatDate(item)];
  if (item.weight != null) {
    parts.push(`${item.weight} ${item.unit || "g"}`);
  }
  if (item.pieces != null) {
    parts.push(`${item.pieces} ${localize ? localize("pieces_short") : "ks"}`);
  }
  return parts.join(" · ");
}

/** Short human-matchable form of an item id: "#a3f9c2d1". */
export function shortId(id: string): string {
  return `#${id.split("-")[0].slice(0, 8)}`;
}

/** Number format locale per integration language. */
const NUMBER_LOCALES: Record<string, string> = {
  fr: "fr-FR",
  cs: "cs-CZ",
  en: "en-US",
  de: "de-DE",
  de_at: "de-AT",
};

/** "800 g" below a kilogram, "2,5 kg" (locale decimal) above. */
export function formatWeight(grams: number, language: string): string {
  if (grams >= 1000) {
    const kg = Math.round((grams / 1000) * 10) / 10;
    return `${kg.toLocaleString(NUMBER_LOCALES[language] ?? "en-US")} kg`;
  }
  return `${grams} g`;
}

/** Whole months elapsed since the freeze month. */
export function ageInMonths(
  item: Pick<FreezerItem, "month" | "year">,
  now: Date = new Date()
): number {
  return (
    (now.getFullYear() - item.year) * 12 + (now.getMonth() + 1 - item.month)
  );
}


/** Calendar-month arithmetic shared with the backend (no UTC conversion). */
export function expiryDate(item: FreezerItem, months: number): Date {
  const target = new Date(item.year, item.month - 1 + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(item.day ?? 1, lastDay));
  return target;
}

export function formatExpiryDate(date: Date): string {
  return `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}/${date.getFullYear()}`;
}


/** Calendar months remaining; thresholds are inclusive at one and two months. */
export function storageRemaining(expiry: Date, now: Date = new Date()): {
  months: number; status: "success" | "warn" | "danger"; expired: boolean;
} {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(expiry.getFullYear(), expiry.getMonth(), expiry.getDate());
  const addMonths = (months: number) => {
    const date = new Date(today.getFullYear(), today.getMonth() + months, 1);
    const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    date.setDate(Math.min(today.getDate(), last));
    return date;
  };
  if (end < today) return { months: 0, status: "danger", expired: true };
  let whole = (end.getFullYear() - today.getFullYear()) * 12 + end.getMonth() - today.getMonth();
  if (addMonths(whole) > end) whole -= 1;
  const ordinal = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const start = addMonths(whole);
  const next = addMonths(whole + 1);
  const months = whole + (ordinal(end) - ordinal(start)) / (ordinal(next) - ordinal(start));
  const status = end < addMonths(1) ? "danger" : end <= addMonths(2) ? "warn" : "success";
  return { months, status, expired: false };
}
