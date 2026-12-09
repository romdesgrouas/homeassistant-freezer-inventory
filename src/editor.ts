import { LitElement, html, css, nothing } from "lit";
import { property, state } from "lit/decorators.js";
import type { CardConfig, FreezerInfo, HomeAssistant } from "./types";
import { fireEvent, loadHaComponents } from "./ha-helpers";
import { fetchFreezers } from "./ws";

const TEXTS: Record<string, Record<string, string>> = {
  cs: {
    expiry_first: "Nejbližší expirace první",
    label_40x30_text: "40 × 30 mm — vycentrovaný text bez QR",

    freezer_id: "Mrazák",
    name: "Název (nepovinné)",
    icon: "Ikona",
    display_mode: "Režim zobrazení",
    popup: "Dlaždice s popupem",
    list: "Přímý seznam",
    stats: "Statistiky",
    touch_mode: "Tabletový režim (větší prvky)",
    show_count: "Zobrazit počet položek",
    show_weight: "Zobrazovat hmotnost",
    show_note: "Zobrazovat poznámku",
    sort: "Řazení",
    oldest_first: "Od nejstarších",
    newest_first: "Od nejnovějších",
    group_by: "Výchozí pohled seznamu",
    group_items: "Balíčky",
    group_products: "Souhrn podle produktů",
    old_months: "Zvýraznit starší než (měsíců)",
    language: "Jazyk karty",
    lang_auto: "Podle integrace",
    auto_close: "Automaticky zavřít po nečinnosti (sekundy, prázdné = vypnuto)",
    label_format: "Formát štítku",
    label_a4: "Arch A4 (88×36 mm)",
    label_action: "Tisk štítků",
    label_print: "Tisková fronta (běžná tiskárna / driver)",
    label_image: "Obrázek PNG pro aplikaci tiskárny",
    label_niimbot: "Přímo přes Niimbot integraci (BLE)",
    label_printer: "Niimbot device_id (nepovinné, jen při více tiskárnách)",
    label_font: "Font štítku (nepovinné, TTF z www/fonts)",
    qr_content: "Obsah QR kódu",
    qr_id: "Interní ID (kompaktní, sken jen v kartě)",
    qr_link: "Webový odkaz (otevře prohlížeč, nutná veřejná adresa)",
    qr_app: "Odkaz do aplikace HA (homeassistant://, bez veřejné adresy)",
    qr_link_base: "Adresa/cesta dashboardu (prázdné = aktuální stránka)",
  },
  fr: {
    expiry_first: "Expiration la plus proche en premier",
    label_40x30_text: "40 × 30 mm — texte centré sans QR code",

    "freezer_id": "Congélateur",
    "name": "Nom (facultatif)",
    "icon": "Icône",
    "display_mode": "Mode d’affichage",
    "popup": "Tuile avec fenêtre",
    "list": "Liste intégrée",
    "stats": "Statistiques",
    "touch_mode": "Mode tablette (éléments agrandis)",
    "show_count": "Afficher le nombre d’articles",
    "show_weight": "Afficher le poids",
    "show_note": "Afficher la note",
    "sort": "Tri",
    "oldest_first": "Les plus anciens en premier",
    "newest_first": "Les plus récents en premier",
    "group_by": "Vue de liste par défaut",
    "group_items": "Sachets",
    "group_products": "Résumé par produit",
    "old_months": "Signaler les articles de plus de (mois)",
    "language": "Langue de la carte",
    "lang_auto": "Suivre l’intégration",
    "auto_close": "Fermer après inactivité (secondes, vide = désactivé)",
    "label_format": "Format d’étiquette",
    "label_a4": "Feuille A4 (88×36 mm)",
    "label_action": "Impression des étiquettes",
    "label_print": "File d’impression (imprimante classique / pilote)",
    "label_image": "Image PNG pour une application d’impression d’étiquettes",
    "label_niimbot": "Directement via l’intégration Niimbot (BLE)",
    "label_printer": "Niimbot device_id (facultatif, si plusieurs imprimantes)",
    "label_font": "Police d’étiquette (facultatif, TTF dans www/fonts)",
    "qr_content": "Contenu du QR code",
    "qr_id": "Identifiant interne (compact, lecture dans la carte uniquement)",
    "qr_link": "Lien web (ouvre un navigateur, adresse publique nécessaire)",
    "qr_app": "Lien vers l’application HA (homeassistant://, sans adresse publique)",
    "qr_link_base": "Adresse/chemin du tableau de bord (vide = page actuelle)"
},
  en: {
    expiry_first: "Earliest expiry first",
    label_40x30_text: "40 × 30 mm — centered text without QR",

    freezer_id: "Freezer",
    name: "Name (optional)",
    icon: "Icon",
    display_mode: "Display mode",
    popup: "Tile with popup",
    list: "Inline list",
    stats: "Statistics",
    touch_mode: "Tablet mode (larger elements)",
    show_count: "Show item count",
    show_weight: "Show weight",
    show_note: "Show note",
    sort: "Sorting",
    oldest_first: "Oldest first",
    newest_first: "Newest first",
    group_by: "Default list view",
    group_items: "Packages",
    group_products: "Summary by product",
    old_months: "Highlight older than (months)",
    language: "Card language",
    lang_auto: "Follow integration",
    auto_close: "Auto-close after inactivity (seconds, empty = off)",
    label_format: "Label format",
    label_a4: "A4 sheet (88×36 mm)",
    label_action: "Label printing",
    label_print: "Print queue (regular printer / driver)",
    label_image: "PNG image for a label-printer app",
    label_niimbot: "Directly via the Niimbot integration (BLE)",
    label_printer: "Niimbot device_id (optional, only with multiple printers)",
    label_font: "Label font (optional, TTF from www/fonts)",
    qr_content: "QR code content",
    qr_id: "Internal ID (compact, scans in the card only)",
    qr_link: "Web link (opens a browser, public URL required)",
    qr_app: "HA app link (homeassistant://, no public URL needed)",
    qr_link_base: "Dashboard URL/path (empty = current page)",
  },
  de: {
    expiry_first: "Nächstes Ablaufdatum zuerst",
    label_40x30_text: "40 × 30 mm — zentrierter Text ohne QR",

    freezer_id: "Gefrierschrank",
    name: "Name (optional)",
    icon: "Symbol",
    display_mode: "Anzeigemodus",
    popup: "Kachel mit Popup",
    list: "Direkte Liste",
    stats: "Statistik",
    touch_mode: "Tablet-Modus (größere Elemente)",
    show_count: "Anzahl der Packungen anzeigen",
    show_weight: "Gewicht anzeigen",
    show_note: "Notiz anzeigen",
    sort: "Sortierung",
    oldest_first: "Älteste zuerst",
    newest_first: "Neueste zuerst",
    group_by: "Standardansicht der Liste",
    group_items: "Packungen",
    group_products: "Übersicht nach Produkt",
    old_months: "Hervorheben, wenn älter als (Monate)",
    language: "Sprache der Karte",
    lang_auto: "Wie Integration",
    auto_close: "Bei Inaktivität automatisch schließen (Sekunden, leer = aus)",
    label_format: "Etikettenformat",
    label_a4: "A4-Bogen (88×36 mm)",
    label_action: "Etikettendruck",
    label_print: "Druckwarteschlange (normaler Drucker / Treiber)",
    label_image: "PNG-Bild für eine Etikettendrucker-App",
    label_niimbot: "Direkt über die Niimbot-Integration (BLE)",
    label_printer: "Niimbot device_id (optional, nur bei mehreren Druckern)",
    label_font: "Etiketten-Schrift (optional, TTF aus www/fonts)",
    qr_content: "Inhalt des QR-Codes",
    qr_id: "Interne ID (kompakt, Scan nur in der Karte)",
    qr_link: "Web-Link (öffnet den Browser, öffentliche Adresse nötig)",
    qr_app: "Link in die HA-App (homeassistant://, keine öffentliche Adresse nötig)",
    qr_link_base: "Dashboard-Adresse/Pfad (leer = aktuelle Seite)",
  },
};

class FreezerInventoryCardEditor extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;

  @state() private _config: CardConfig = { type: "" };
  @state() private _freezers: FreezerInfo[] = [];

  setConfig(config: CardConfig) {
    this._config = { ...config };
  }

  connectedCallback() {
    super.connectedCallback();
    loadHaComponents();
    this._loadFreezers();
  }

  private async _loadFreezers() {
    if (!this.hass) return;
    try {
      this._freezers = await fetchFreezers(this.hass);
    } catch {
      this._freezers = [];
    }
  }

  private get _t(): Record<string, string> {
    const hassLang = this.hass?.locale?.language?.split("-")[0] ?? "";
    const language = hassLang in TEXTS ? hassLang : "en";
    return TEXTS[language];
  }

  private _update(changes: Partial<CardConfig>) {
    this._config = { ...this._config, ...changes };
    // Drop keys set to undefined so the YAML stays clean
    for (const [key, value] of Object.entries(this._config)) {
      if (value === undefined) {
        delete (this._config as unknown as Record<string, unknown>)[key];
      }
    }
    fireEvent(this, "config-changed", { config: this._config });
  }

  render() {
    if (!this.hass) return html``;
    const t = this._t;
    const c = this._config;
    return html`
      <div class="editor">
        <div class="field">
          <label>${t.freezer_id}</label>
          <select
            .value=${c.freezer_id ?? "main_freezer"}
            @change=${(e: Event) =>
              this._update({ freezer_id: (e.target as HTMLSelectElement).value })}
          >
            ${(this._freezers.length
              ? this._freezers
              : [{ id: "main_freezer", name: "main_freezer" } as FreezerInfo]
            ).map(
              (freezer) => html`
                <option
                  value=${freezer.id}
                  ?selected=${(c.freezer_id ?? "main_freezer") === freezer.id}
                >
                  ${freezer.name}
                </option>
              `
            )}
          </select>
        </div>

        <div class="field">
          <label>${t.name}</label>
          <input
            type="text"
            .value=${c.name ?? ""}
            @input=${(e: InputEvent) =>
              this._update({
                name: (e.target as HTMLInputElement).value || undefined,
              })}
          />
        </div>

        <div class="field">
          <label>${t.icon}</label>
          <input
            type="text"
            placeholder="mdi:snowflake"
            .value=${c.icon ?? ""}
            @input=${(e: InputEvent) =>
              this._update({
                icon: (e.target as HTMLInputElement).value || undefined,
              })}
          />
        </div>

        <div class="field">
          <label>${t.display_mode}</label>
          <select
            .value=${c.display_mode ?? "popup"}
            @change=${(e: Event) =>
              this._update({
                display_mode: (e.target as HTMLSelectElement).value as
                  | "popup"
                  | "list"
                  | "stats",
              })}
          >
            <option value="popup" ?selected=${(c.display_mode ?? "popup") === "popup"}>
              ${t.popup}
            </option>
            <option value="list" ?selected=${c.display_mode === "list"}>
              ${t.list}
            </option>
            <option value="stats" ?selected=${c.display_mode === "stats"}>
              ${t.stats}
            </option>
          </select>
        </div>

        <div class="field">
          <label>${t.sort}</label>
          <select
            .value=${c.sort ?? "oldest_first"}
            @change=${(e: Event) =>
              this._update({
                sort: (e.target as HTMLSelectElement).value as
                  | "oldest_first"
                  | "newest_first"
                  | "expiry_first",
              })}
          >
            <option
              value="oldest_first"
              ?selected=${(c.sort ?? "oldest_first") === "oldest_first"}
            >
              ${t.oldest_first}
            </option>
            <option value="newest_first" ?selected=${c.sort === "newest_first"}>
              ${t.newest_first}
            </option>
            <option value="expiry_first" ?selected=${c.sort === "expiry_first"}>
              ${t.expiry_first}
            </option>
          </select>
        </div>

        <div class="field">
          <label>${t.group_by}</label>
          <select
            .value=${c.group_by ?? "items"}
            @change=${(e: Event) => {
              const value = (e.target as HTMLSelectElement).value;
              this._update({
                group_by: value === "products" ? "products" : undefined,
              });
            }}
          >
            <option value="items" ?selected=${c.group_by !== "products"}>
              ${t.group_items}
            </option>
            <option value="products" ?selected=${c.group_by === "products"}>
              ${t.group_products}
            </option>
          </select>
        </div>

        <div class="field">
          <label>${t.old_months}</label>
          <input
            type="number"
            min="1"
            step="1"
            .value=${c.old_months != null ? String(c.old_months) : ""}
            @input=${(e: InputEvent) => {
              const raw = (e.target as HTMLInputElement).value.trim();
              const value = Number(raw);
              this._update({
                old_months:
                  raw && Number.isInteger(value) && value > 0 ? value : undefined,
              });
            }}
          />
        </div>

        <div class="field">
          <label>${t.auto_close}</label>
          <input
            type="number"
            min="5"
            step="5"
            .value=${c.auto_close != null ? String(c.auto_close) : ""}
            @input=${(e: InputEvent) => {
              const raw = (e.target as HTMLInputElement).value.trim();
              const value = Number(raw);
              this._update({
                auto_close:
                  raw && Number.isFinite(value) && value > 0
                    ? Math.round(value)
                    : undefined,
              });
            }}
          />
        </div>

        <div class="field">
          <label>${t.label_format}</label>
          <select
            .value=${c.label_format ?? "a4"}
            @change=${(e: Event) => {
              const value = (e.target as HTMLSelectElement).value;
              this._update({
                label_format: value === "a4" ? undefined : value,
              });
            }}
          >
            <option value="a4" ?selected=${!c.label_format}>${t.label_a4}</option>
            <option value="40x30-text" ?selected=${c.label_format === "40x30-text"}>${t.label_40x30_text}</option>
            ${["50x30", "40x30", "40x12", "30x15"].map(
              (size) => html`
                <option value=${size} ?selected=${c.label_format === size}>
                  ${size.replace("x", " × ")} mm
                </option>
              `
            )}
          </select>
        </div>

        <div class="field">
          <label>${t.label_action}</label>
          <select
            .value=${c.label_action ?? "print"}
            @change=${(e: Event) => {
              const value = (e.target as HTMLSelectElement).value;
              this._update({
                label_action:
                  value === "image" || value === "niimbot"
                    ? (value as "image" | "niimbot")
                    : undefined,
              });
            }}
          >
            <option
              value="print"
              ?selected=${!c.label_action || c.label_action === "print"}
            >
              ${t.label_print}
            </option>
            <option value="image" ?selected=${c.label_action === "image"}>
              ${t.label_image}
            </option>
            <option value="niimbot" ?selected=${c.label_action === "niimbot"}>
              ${t.label_niimbot}
            </option>
          </select>
        </div>

        ${c.label_action === "niimbot"
          ? html`
              <div class="field">
                <label>${t.label_printer}</label>
                <input
                  type="text"
                  .value=${c.label_printer ?? ""}
                  @input=${(e: InputEvent) =>
                    this._update({
                      label_printer:
                        (e.target as HTMLInputElement).value.trim() || undefined,
                    })}
                />
              </div>
              <div class="field">
                <label>${t.label_font}</label>
                <input
                  type="text"
                  placeholder="ppb.ttf"
                  .value=${c.label_font ?? ""}
                  @input=${(e: InputEvent) =>
                    this._update({
                      label_font:
                        (e.target as HTMLInputElement).value.trim() || undefined,
                    })}
                />
              </div>
            `
          : nothing}

        <div class="field">
          <label>${t.qr_content}</label>
          <select
            .value=${c.qr_content ?? "id"}
            @change=${(e: Event) => {
              const value = (e.target as HTMLSelectElement).value;
              this._update({
                qr_content:
                  value === "link" || value === "app"
                    ? (value as "link" | "app")
                    : undefined,
              });
            }}
          >
            <option
              value="id"
              ?selected=${!c.qr_content || c.qr_content === "id"}
            >
              ${t.qr_id}
            </option>
            <option value="link" ?selected=${c.qr_content === "link"}>
              ${t.qr_link}
            </option>
            <option value="app" ?selected=${c.qr_content === "app"}>
              ${t.qr_app}
            </option>
          </select>
        </div>

        ${c.qr_content === "link" || c.qr_content === "app"
          ? html`
              <div class="field">
                <label>${t.qr_link_base}</label>
                <input
                  type="url"
                  placeholder="https://xxxx.ui.nabu.casa/lovelace/mrazak"
                  .value=${c.qr_link_base ?? ""}
                  @input=${(e: InputEvent) =>
                    this._update({
                      qr_link_base:
                        (e.target as HTMLInputElement).value.trim() || undefined,
                    })}
                />
              </div>
            `
          : nothing}

        <div class="field">
          <label>${t.language}</label>
          <select
            .value=${c.language ?? ""}
            @change=${(e: Event) => {
              const value = (e.target as HTMLSelectElement).value;
              this._update({
                language: (value || undefined) as "cs" | "en" | "de" | "de_at" | "fr" | undefined,
              });
            }}
          >
            <option value="" ?selected=${!c.language}>${t.lang_auto}</option>
            <option value="fr" ?selected=${c.language === "fr"}>Français</option>
            <option value="cs" ?selected=${c.language === "cs"}>Čeština</option>
            <option value="en" ?selected=${c.language === "en"}>English</option>
            <option value="de" ?selected=${c.language === "de"}>Deutsch (Deutschland)</option>
            <option value="de_at" ?selected=${c.language === "de_at"}>Deutsch (Österreich)</option>
          </select>
        </div>

        ${(
          [
            ["touch_mode", t.touch_mode],
            ["show_count", t.show_count],
            ["show_weight", t.show_weight],
            ["show_note", t.show_note],
          ] as const
        ).map(
          ([key, label]) => html`
            <label class="toggle-row">
              <input
                type="checkbox"
                .checked=${this._config[key] !== false}
                @change=${(e: Event) =>
                  this._update({
                    [key]: (e.target as HTMLInputElement).checked
                      ? undefined
                      : false,
                  } as Partial<CardConfig>)}
              />
              ${label}
            </label>
          `
        )}
      </div>
    `;
  }

  static styles = css`
    .editor {
      display: flex;
      flex-direction: column;
      padding: 4px 0;
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-bottom: 14px;
    }

    label {
      font-size: 13px;
      font-weight: 600;
      color: var(--secondary-text-color);
    }

    input,
    select {
      font: inherit;
      color: var(--primary-text-color);
      background: var(--card-background-color, #fff);
      border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
      border-radius: 8px;
      min-height: 40px;
      padding: 8px 12px;
    }

    .toggle-row {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 40px;
      font-size: 14px;
      color: var(--primary-text-color);
      cursor: pointer;
    }

    .toggle-row input {
      width: 18px;
      height: 18px;
      min-height: 0;
    }
  `;
}

customElements.define(
  "freezer-inventory-card-editor",
  FreezerInventoryCardEditor
);
