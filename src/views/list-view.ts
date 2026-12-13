import { LitElement, html, css, nothing } from "lit";
import { property, state } from "lit/decorators.js";
import type { CardConfig, Category, FreezerItem, Product } from "../types";
import type { LocalizeFunc } from "../localize";
import {
  storageRemaining,
  expiryDate,
  formatExpiryDate,
  formatDate,
  formatWeight,
  itemCountText,
  shortId,
} from "../localize";
import { avatarStyle, fireEvent, iconTemplate, matchesSearch } from "../ha-helpers";
import { sharedStyles } from "../styles";
import { scanSupported } from "./scan-view";

const UNCATEGORIZED = "__none__";

export class FiListView extends LitElement {
  @property({ attribute: false }) items: FreezerItem[] = [];
  @property({ attribute: false }) categories: Category[] = [];
  @property({ attribute: false }) products: Product[] = [];
  @property({ attribute: false }) localize!: LocalizeFunc;
  @property({ attribute: false }) oldMonths = 6;
  @property({ attribute: false }) sort: CardConfig["sort"] = "oldest_first";
  @property({ attribute: false }) showWeight = true;
  @property({ attribute: false }) showNote = true;
  @property({ attribute: false }) isAdmin = false;
  @property({ type: Boolean }) busy = false;
  @property({ attribute: false }) language = "en";
  /** Start in the per-product summary view (card option group_by). */
  @property({ attribute: false }) defaultGrouped = false;

  @state() private _search = "";
  @state() private _filter: string | null = null;
  @state() private _grouped = false;
  @state() private _expanded = new Set<string>();

  willUpdate(changed: Map<string, unknown>) {
    if (changed.has("defaultGrouped")) this._grouped = this.defaultGrouped;
    if (this._filter && !this._filterChips.some(chip => chip.id === this._filter)) {
      this._filter = null;
    }
  }

  private _clockTimer?: ReturnType<typeof setInterval>;

  connectedCallback() {
    super.connectedCallback();
    this._clockTimer = setInterval(() => this.requestUpdate(), 60_000);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    clearInterval(this._clockTimer);
  }

  private _expiry(item: FreezerItem): Date {
    return expiryDate(item, item.storage_months ?? this._categoryFor(item)?.max_months ?? this.oldMonths);
  }

  private get _expirySummary() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dated = this._visibleItems.map(item => ({ item, date: this._expiry(item) }));
    const next = dated.sort((a, b) => a.date.getTime() - b.date.getTime())[0];
    return { next, overdue: next != null && next.date < today, expired: dated.filter(row => row.date < today).length };
  }

  private _remainingText(expiry: Date): string {
    const remaining = storageRemaining(expiry);
    if (remaining.expired) return this.localize("remaining_expired");
    if (remaining.months === 0) return this.localize("remaining_today");
    if (remaining.months < 1) return this.localize("remaining_under_month");
    // Round up to a tenth so a green badge (>2) never misleadingly says 2.
    const months = Math.ceil((remaining.months - 1e-8) * 10) / 10;
    if (months === 1) return this.localize("remaining_one_month");
    return this.localize("remaining_months", {
      months: months.toLocaleString(this.language.replace("_", "-"), { maximumFractionDigits: 1 }),
    });
  }

  private _iconFor(item: FreezerItem): string {
    const product = item.product_id
      ? this.products.find(p => p.id === item.product_id)
      : undefined;
    return product?.icon || this._categoryFor(item)?.icon || "mdi:snowflake";
  }

  private _categoryFor(item: FreezerItem): Category | undefined {
    return item.category_id
      ? this.categories.find((c) => c.id === item.category_id)
      : undefined;
  }

  private get _filterChips(): { id: string; name: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const item of this.items) {
      const id = item.category_id ?? UNCATEGORIZED;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const chips = this.categories
      .filter(c => counts.has(c.id))
      .map(c => ({ id: c.id, name: c.name, count: counts.get(c.id)! }));
    if (counts.has(UNCATEGORIZED)) {
      chips.push({ id: UNCATEGORIZED, name: this.localize("uncategorized"), count: counts.get(UNCATEGORIZED)! });
    }
    return chips;
  }

  private get _visibleItems(): FreezerItem[] {
    return this.items.filter(item =>
      (!this._filter || (item.category_id ?? UNCATEGORIZED) === this._filter) &&
      matchesSearch(this._search, item.product_name, this._categoryFor(item)?.name ?? item.category_name, item.note)
    );
  }

  /** Per-product aggregation for the summary view. */
  private get _productGroups() {
    const groups = new Map<
      string,
      {
        name: string;
        items: FreezerItem[];
        weight: number;
        pieces: number;
        earliestExpiry: number;
        oldestDate: number;
        newestDate: number;
      }
    >();
    for (const item of this._visibleItems) {
      const key = JSON.stringify([item.category_id ?? null, item.product_name.trim().toLocaleLowerCase()]);
      let group = groups.get(key);
      if (!group) {
        group = {
          name: item.product_name,
          items: [],
          weight: 0,
          pieces: 0,
          earliestExpiry: Infinity,
          oldestDate: Infinity,
          newestDate: -Infinity,
        };
        groups.set(key, group);
      }
      group.items.push(item);
      const frozen = new Date(item.year, item.month - 1, item.day ?? 1).getTime();
      group.oldestDate = Math.min(group.oldestDate, frozen);
      group.newestDate = Math.max(group.newestDate, frozen);
      group.earliestExpiry = Math.min(group.earliestExpiry, this._expiry(item).getTime());
      group.weight += item.weight ?? 0;
      group.pieces += item.pieces ?? 0;
    }
    return [...groups.entries()]
      .map(([key, group]) => ({ key, ...group }))
      .sort((a, b) => {
        const delta = this.sort === "expiry_first"
          ? a.earliestExpiry - b.earliestExpiry
          : this.sort === "newest_first"
            ? b.newestDate - a.newestDate
            : a.oldestDate - b.oldestDate;
        if (delta) return delta;
        return a.name.localeCompare(b.name, this.language);
      });
  }

  render() {
    if (!this.items.length) {
      return html`
        <div class="empty">
          <div class="empty-icon"><ha-icon icon="mdi:snowflake"></ha-icon></div>
          <p>${this.localize("empty_freezer")}</p>
          <div class="footer empty-footer">
            <button
              class="btn btn-primary"
              @click=${() => fireEvent(this, "fi-add")}
            >
              ${this.localize("add_first_item")}
            </button>
            ${this.isAdmin
              ? html`
                  <button
                    class="btn btn-quiet manage-btn"
                    title=${this.localize("manage")}
                    aria-label=${this.localize("manage")}
                    @click=${() => fireEvent(this, "fi-manage")}
                  >
                    <ha-icon icon="mdi:cog-outline"></ha-icon>
                  </button>
                `
              : nothing}
          </div>
        </div>
      `;
    }

    const chips = this._filterChips;
    const expiry = this._expirySummary;
    const printLabel = this.localize(this._search.trim() ? "print_search_labels" : this._filter ? "print_category_labels" : "print_all_labels");
    const l = this.localize;
    return html`
      <div class="search-box">
        <ha-icon icon="mdi:magnify"></ha-icon>
        <input id="inventory-search" type="search"
          aria-label=${l("search_inventory")} placeholder=${l("search_inventory")}
          .value=${this._search}
          @input=${(e: InputEvent) => (this._search = (e.target as HTMLInputElement).value)} />
      </div>
      <div class="expiry-summary ${expiry.overdue ? "overdue" : ""}">
        ${expiry.next
          ? html`${l("next_expiry")}: <strong>${expiry.next.item.product_name}</strong> ·
              <span class="priority-date">${l(expiry.overdue ? "expired_since" : "expires_on", { date: formatExpiryDate(expiry.next.date) })}</span>
              ${expiry.next.item.day == null ? html`<span> (${l("estimated_date")})</span>` : nothing}`
          : l("no_upcoming_expiry")}
        ${expiry.expired ? html`<div class="expired-count">${l("expired_count", { count: expiry.expired })}</div>` : nothing}
      </div>
      <div class="toolbar">
        ${chips.length > 0
          ? html`
              <label class="category-filter">
                <ha-icon icon="mdi:filter-variant" aria-hidden="true"></ha-icon>
                <select aria-label=${l("filter_category")}
                  .value=${this._filter ?? ""}
                  @change=${(e: Event) => {
                    this._filter = (e.target as HTMLSelectElement).value || null;
                  }}>
                  <option value="">${l("all")} · ${this.items.length}</option>
                  ${chips.map(chip => html`
                    <option value=${chip.id}>${chip.name} · ${chip.count}</option>
                  `)}
                </select>
              </label>
            `
          : html`<span class="toolbar-spacer"></span>`}
        <div class="toolbar-actions">
          <button class="print-all-labels-btn" title=${printLabel}
            aria-label=${printLabel}
            ?disabled=${!this._visibleItems.length}
            @click=${() => fireEvent(this, "fi-print-all", { items: this._visibleItems })}>
            <ha-icon icon="mdi:printer"></ha-icon>
            <span class="print-all-caption">${printLabel}</span>
          </button>
        <div class="segment" role="group" aria-label=${l("view_toggle")}>
          <button
            class="segment-btn ${this._grouped ? "" : "active"}"
            title=${l("view_items")}
            aria-label=${l("view_items")}
            @click=${() => (this._grouped = false)}
          >
            <ha-icon icon="mdi:format-list-bulleted"></ha-icon>
          </button>
          <button
            class="segment-btn ${this._grouped ? "active" : ""}"
            title=${l("view_summary")}
            aria-label=${l("view_summary")}
            @click=${() => (this._grouped = true)}
          >
            <ha-icon icon="mdi:sigma"></ha-icon>
          </button>
        </div>
        </div>
      </div>
      ${!this._visibleItems.length ? html`<p class="no-search-results" role="status">${l("no_search_results")}</p>` : nothing}
      <div class="list" role="list">
        ${this._grouped
          ? this._productGroups.map((group) => this._renderGroup(group))
          : this._visibleItems.map((item) => this._renderRow(item))}
      </div>
      <div class="footer">
        <button class="btn btn-primary" @click=${() => fireEvent(this, "fi-add")}>
          ${this.localize("add")}
        </button>
        ${scanSupported()
          ? html`
              <button
                class="btn btn-quiet manage-btn"
                title=${this.localize("scan_button")}
                aria-label=${this.localize("scan_button")}
                @click=${() => fireEvent(this, "fi-scan")}
              >
                <ha-icon icon="mdi:qrcode-scan"></ha-icon>
              </button>
            `
          : nothing}
        ${this.isAdmin
          ? html`
              <button
                class="btn btn-quiet manage-btn"
                title=${this.localize("manage")}
                aria-label=${this.localize("manage")}
                @click=${() => fireEvent(this, "fi-manage")}
              >
                <ha-icon icon="mdi:cog-outline"></ha-icon>
              </button>
            `
          : nothing}
      </div>
    `;
  }

  private _renderGroup(group: {
    key: string;
    name: string;
    items: FreezerItem[];
    weight: number;
    pieces: number;
    earliestExpiry: number;
  }) {
    const l = this.localize;
    const category = this._categoryFor(group.items[0]);
    const expiry = new Date(group.earliestExpiry);
    const remaining = storageRemaining(expiry);
    const expanded = this._expanded.has(group.key);
    const parts: string[] = [];
    if (this.showWeight && group.weight > 0) parts.push(formatWeight(group.weight, this.language));
    if (group.pieces > 0) parts.push(`${group.pieces} ${l("pieces_short")}`);
    parts.push(itemCountText(l, group.items.length));
    return html`
      <button
        class="item-row group-row ${remaining.status}"
        role="listitem"
        aria-expanded=${expanded}
        @click=${() => {
          const next = new Set(this._expanded);
          if (expanded) next.delete(group.key);
          else next.add(group.key);
          this._expanded = next;
        }}
      >
        <span
          class="avatar ${remaining.status}"
          style=${remaining.status ? "" : avatarStyle(category?.color)}
        >
          ${iconTemplate(this._iconFor(group.items[0]))}
        </span>
        <span class="item-main">
          <span class="item-name">${group.name}</span>
          <span class="item-sub">${parts.join(" · ")}</span>
        </span>
        <span class="age-badge ${remaining.status}" title=${l("remaining_group_hint")}>
          ${this._remainingText(expiry)}
        </span>
        <ha-icon
          class="chevron"
          icon=${expanded ? "mdi:chevron-up" : "mdi:chevron-down"}
        ></ha-icon>
      </button>
      ${expanded
        ? html`
            <div class="group-items">
              ${group.items.map((item) => this._renderRow(item, true))}
            </div>
          `
        : nothing}
    `;
  }

  private _renderRow(item: FreezerItem, nested = false) {
    const expiry = this._expiry(item);
    const remaining = storageRemaining(expiry);
    const ageClass = remaining.status;
    const category = this._categoryFor(item);
    const amountParts: string[] = [];
    if (this.showWeight && item.weight != null) {
      amountParts.push(`${item.weight} ${item.unit || "g"}`);
    }
    if (item.pieces != null) {
      amountParts.push(`${item.pieces} ${this.localize("pieces_short")}`);
    }
    const weightText = amountParts.length
      ? amountParts.join(" · ")
      : this.showWeight ? this.localize("no_weight") : "";
    return html`
      <div
        class="item-row ${ageClass} ${nested ? "nested" : ""}"
        role="listitem"
      >
        <button class="row-select" @click=${() => fireEvent(this, "fi-select-item", { item })}>
        <span
          class="avatar ${ageClass}"
          style=${ageClass ? "" : avatarStyle(category?.color)}
        >
          ${iconTemplate(this._iconFor(item))}
        </span>
        <span class="item-main">
          <span class="item-name">${item.product_name}</span>
          <span class="item-sub item-details">
            <span class="detail-part">${this.localize("freezing_label")}: ${formatDate(item)}</span>${weightText ? html`<span class="detail-part"> · ${weightText}</span>` : nothing}
            ${this.showNote && item.note
              ? html`<span class="item-note"> · ${item.note}</span>`
              : nothing}
            <span class="detail-part item-note"> · ${this.localize("expiry")}: ${formatExpiryDate(expiry)}</span>${item.day == null ? html`<span class="item-note"> (${this.localize("estimated_date")})</span>` : nothing}
            <span class="row-id">${shortId(item.id)}</span>
          </span>
        </span>
        </button>
        <span class="age-badge ${ageClass}" title=${item.day == null ? this.localize("estimated_date") : formatExpiryDate(expiry)}>
          ${this._remainingText(expiry)}
        </span>
        <span class="item-actions">
          ${item.pieces != null && item.pieces > 0 ? html`
            <button class="piece-step-btn" ?disabled=${this.busy}
              aria-label=${this.localize("remove_one_piece")}
              title=${this.localize("remove_one_piece")}
              @click=${() => fireEvent(this, "fi-step-piece", { item, delta: -1 })}>−</button>
          ` : nothing}
          <button class="remove-item-btn" ?disabled=${this.busy} @click=${() => fireEvent(this, "fi-remove-item", { item })}>${this.localize("remove_direct")}</button>
          ${item.pieces != null && item.pieces > 0 ? html`
            <button class="piece-step-btn" ?disabled=${this.busy}
              aria-label=${this.localize("add_one_piece")}
              title=${this.localize("add_one_piece")}
              @click=${() => fireEvent(this, "fi-step-piece", { item, delta: 1 })}>+</button>
          ` : nothing}
        </span>
      </div>
    `;
  }

  static styles = [
    sharedStyles,
    css`
      :host { display: block; min-width: 0; container-type: inline-size; }
      .expiry-summary {
        margin-bottom: 12px;
        padding: 12px;
        border: 1px solid var(--fi-divider);
        border-radius: 10px;
        font-size: 14px;
      }
      .overdue .priority-date {
        color: var(--error-color, #db4437);
        font-weight: 600;
      }
      .expired-count {
        margin-top: 6px;
        color: var(--error-color, #db4437);
      }
      .toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
        padding: 4px 0 14px;
      }

      .toolbar .filter-row {
        flex: 1 1 180px;
        padding: 0;
      }

      .category-filter {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        max-width: 100%;
        padding: 0 10px;
        border: 1px solid var(--fi-divider);
        border-radius: 20px;
        background: var(--fi-chip-bg);
        color: var(--fi-accent);
      }
      .category-filter ha-icon { --mdc-icon-size: 20px; flex: none; }
      .category-filter select {
        min-height: 40px;
        min-width: 0;
        max-width: 230px;
        border: none;
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
      }
      .category-filter option {
        color: var(--fi-text);
        background: var(--card-background-color, #fff);
      }
      .category-filter:focus-within { outline: 2px solid var(--fi-accent); }

      .toolbar-spacer {
        flex: 1;
      }

      .toolbar-actions {
        display: flex;
        align-items: center;
        gap: 10px;
        margin-left: auto;
        max-width: 100%;
        min-width: 0;
      }

      .print-all-labels-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        min-width: 40px;
        min-height: 40px;
        padding: 8px 12px;
        border: 1px solid var(--fi-divider);
        border-radius: 20px;
        font-size: 13px;
        font-weight: 600;
        color: var(--fi-text);
      }

      .print-all-labels-btn:disabled {
        opacity: 0.4;
        cursor: default;
      }

      .print-all-labels-btn:hover {
        background: color-mix(in srgb, var(--fi-accent) 10%, transparent);
      }

      .print-all-labels-btn ha-icon {
        flex: none;
        --mdc-icon-size: 20px;
      }

      @container (max-width: 560px) {
        .print-all-caption {
          display: none;
        }
        .print-all-labels-btn {
          padding: 8px;
        }
      }

      .segment {
        flex: none;
        display: flex;
        border: 1px solid var(--fi-divider);
        border-radius: 20px;
        overflow: hidden;
      }

      .segment-btn {
        width: 46px;
        min-height: 40px;
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--fi-secondary);
      }

      .segment-btn.active {
        background: color-mix(in srgb, var(--fi-accent) 16%, transparent);
        color: var(--fi-accent);
      }

      .segment-btn ha-icon {
        --mdc-icon-size: 20px;
      }

      .group-row .chevron {
        flex: none;
        color: var(--fi-secondary);
        --mdc-icon-size: 22px;
      }

      .group-items {
        border-left: 3px solid var(--fi-chip-bg);
        margin-left: 10px;
      }

      .item-row.nested {
        padding-left: 16px;
        min-height: calc(var(--fi-row-height) - 12px);
      }

      .item-row.nested .avatar {
        width: 34px;
        height: 34px;
      }

      .item-row.nested .avatar .emoji-icon {
        font-size: 18px;
      }

      .item-row.nested .avatar ha-icon {
        --mdc-icon-size: 20px;
      }

      .item-row.nested .item-name {
        font-size: 15px;
      }

      .list {
        display: flex;
        flex-direction: column;
      }

      .item-row {
        display: flex;
        align-items: center;
        gap: 14px;
        width: 100%;
        min-height: var(--fi-row-height);
        padding: 8px 6px;
        border-bottom: 1px solid var(--fi-divider);
        text-align: left;
        position: relative;
        border-radius: 8px;
      }

      .row-select {
        display: flex;
        align-items: center;
        gap: 14px;
        flex: 1;
        min-width: 0;
        text-align: left;
      }
      .item-actions { display: flex; align-items: center; gap: 6px; flex: none; }
      .piece-step-btn {
        width: 40px;
        min-height: 40px;
        border: 1px solid var(--fi-divider);
        border-radius: 8px;
        color: var(--fi-text);
        font-size: 20px;
      }
      .item-actions button:disabled { opacity: 0.5; cursor: default; }
      .remove-item-btn {
        flex: none;
        padding: 8px;
        min-height: 40px;
        color: var(--fi-danger);
        border: 1px solid var(--fi-divider);
        border-radius: 8px;
      }
      @container (max-width: 560px) {
        .item-row {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          gap: 8px 12px;
        }
        .item-row .row-select { grid-column: 1 / -1; }
        .item-row .age-badge {
          grid-column: 1;
          justify-self: start;
          margin-left: 44px;
        }
        .item-row .item-actions { grid-column: 2; gap: 4px; }
        .item-actions .piece-step-btn { width: 34px; }
        .item-row:has(.piece-step-btn) > .age-badge { margin-left: 0; }
      }
      @container (max-width: 320px) {
        .item-row:not(.group-row) > .age-badge { grid-column: 1 / -1; margin-left: 44px; }
        .item-row .item-actions { grid-column: 1 / -1; justify-self: end; }
        .detail-part { white-space: normal; }

      }

      .item-row:hover {
        background: color-mix(in srgb, var(--fi-accent) 6%, transparent);
      }

      .item-row.success::before,
      .item-row.warn::before,
      .item-row.danger::before {
        content: "";
        position: absolute;
        left: -6px;
        top: 8px;
        bottom: 8px;
        width: 4px;
        border-radius: 2px;
      }

      .item-row.success::before {
        background: var(--fi-success);
      }

      .item-row.warn::before {
        background: var(--fi-warn);
      }

      .item-row.danger::before {
        background: var(--fi-danger);
      }

      .item-main {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
        flex: 1;
      }

      .item-name {
        font-size: 16px;
        font-weight: 600;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      :host([touch]) .item-name {
        font-size: 18px;
      }

      .item-sub {
        font-size: 14px;
        color: var(--fi-secondary);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .item-details {
        white-space: normal;
        overflow: visible;
        overflow-wrap: anywhere;
        line-height: 1.4;
      }

      @container (max-width: 560px) {
        .item-row .row-select {
          display: grid;
          grid-template-columns: 34px minmax(0, 1fr);
          column-gap: 10px;
        }
        .item-row .avatar { grid-column: 1; align-self: start; }
        .item-row .item-main { grid-column: 2; }

      }

      .detail-part {
        display: inline-block;
        white-space: nowrap;
        max-width: 100%;
      }

      .item-note {
        font-style: italic;
      }

      .row-id {
        font-family: monospace;
        font-size: 11px;
        opacity: 0.55;
        margin-left: 6px;
      }

      .age-badge {
        flex: none;
        font-size: 12px;
        font-weight: 700;
        padding: 4px 10px;
        border-radius: 12px;
      }

      .avatar.success,
      .age-badge.success {
        background: color-mix(in srgb, var(--fi-success) 16%, transparent);
        color: var(--fi-success);
      }

      .age-badge.warn {
        background: color-mix(in srgb, var(--fi-warn) 16%, transparent);
        color: var(--fi-warn);
      }

      .age-badge.danger {
        background: color-mix(in srgb, var(--fi-danger) 15%, transparent);
        color: var(--fi-danger);
      }

      .footer {
        display: flex;
        gap: 10px;
        padding-top: 16px;
        position: sticky;
        bottom: 0;
        background: var(--card-background-color, var(--ha-card-background, #fff));
      }

      .manage-btn {
        width: 52px;
        flex: none;
      }

      .empty {
        text-align: center;
        padding: 28px 8px;
      }

      .empty-icon ha-icon {
        --mdc-icon-size: 56px;
        color: var(--fi-secondary);
        opacity: 0.6;
      }

      .empty p {
        color: var(--fi-secondary);
        font-size: 16px;
        margin: 12px 0 20px;
      }

      .empty-footer {
        position: static;
        padding-top: 0;
      }
    `,
  ];
}

customElements.define("fi-list-view", FiListView);
