# Card configuration audit — 2026-12-13

Local audit against fork version 1.7.26. The README rewrite is on hold until these fixes have been reviewed. No release or push is part of this audit.

## Automated coverage

| Area | Coverage |
| --- | --- |
| Inventory | 960 combinations: popup/inline list × three sorts × individual/grouped × five languages × touch on/off × weight on/off × notes on/off × count on/off |
| Narrow layouts | 80 combinations: card widths 280/340/390/800 CSS px × five languages × touch on/off × individual/grouped; commands and badges checked for overflow and overlap |
| Visual editor | 54 combinations: three display modes × six label formats × three output actions; selected values and unrelated YAML options preserved |
| Labels | 54 combinations: six formats × three output actions × three QR modes; PNG, print-frame layout and Niimbot payload/device/font checked |
| Configuration changes | Freezer switch, switching into statistics, automatic language, fallback durations, live regrouping, disappearing selected category, inline keyboard isolation, inactivity timeout and closing inline dialogs |
| Existing regression tests | Search/category/priority/printing, group sorting, piece controls and undo metadata, keyboard input, management navigation, icons, label margins and monochrome rendering |
| Python | 22 targeted unittest cases for calendar expiry, persistence/sensor, category/product icons and catalog duplicate protection |
| Translations | All five dictionaries checked for matching keys and interpolation placeholders |

## Corrections made locally

- `show_weight: false` now hides weight in product summaries as well as item rows, while keeping piece quantities visible.
- Changing `group_by` in the editor updates an existing list. The runtime view switch still works until the configured default is changed.
- Individual-item sorting explicitly uses freezing dates rather than assuming an incoming array is already sorted. Group sorting retains oldest/newest/earliest-expiry semantics.
- Product summaries keep same-name products in different categories separate.
- A category with stock remains filterable even if disabled in the creation catalog. A category filter resets to All when its last item is removed, so the control cannot show All while an invisible stale filter hides the inventory.
- The resolved card language is used consistently for labels, default freezer name, quantities and date/number formatting.
- Switching freezer reloads the correct items; switching into statistics loads statistics for the selected freezer. Unrelated freezer events do not refresh these statistics. Refresh results are guarded against stale requests.
- Inline mode now isolates keyboard input from dashboard shortcuts and releases the popup history/overscroll lock when returning from a form.
- The item/piece total is shared by the popup and the tile/inline heading. `show_count` continues to control the tile/inline count; popup totals remain visible as before.
- Inventory responsiveness is based on the list container width, including narrow desktop dashboard columns. At very small widths, actions may move below the badge to avoid overlap.
- The editor caption for `old_months` now describes the actual fallback storage duration rather than the obsolete age-highlighting behavior. Its configuration key is unchanged.

## Configuration semantics retained

- Expiry duration precedence: item override, then category duration, then the card `old_months` override, then the integration default (six months if unset).
- The backend date sensor remains freezer-wide and uses integration settings; card-only filters, searches and fallback overrides do not change that sensor.
- Weight/notes/count/grouping/sort are inventory display options, not instructions to alter printed labels or the independent statistics view.
- Labels in `40x30-text` have no QR regardless of `qr_content`; QR options remain stored for switching back to a QR format.
- A4 is the sheet layout for browser printing. Image output produces individual labels. Direct Niimbot output uses its existing 50 × 30 mm default when no explicit label-printer dimensions are supplied.
- Category order is configurable; product management lists follow category order and alphabetize names within each category. Inventory sorting is separate.

## Limits

Tests use headless Microsoft Edge and mocked Home Assistant services/WebSocket replies. Print, download and Niimbot outputs are intercepted: no physical printer or BLE device is used. Home Assistant server execution, the installed Android/iOS WebView, theme-specific styling, native share sheets and actual printer output still require live checks. The complete Home Assistant pytest harness is not available on Windows due to its `fcntl` dependency; the targeted Python unittest suite passes.

This is structured coverage of the available options and meaningful interactions, not an exhaustive Cartesian product of every numeric value, dataset, device and theme.

## Reproduction

```powershell
npx tsc --noEmit
npm run build
$env:PLAYWRIGHT_CHANNEL='msedge'
npm run test:configuration
$frontendTests = @(Get-ChildItem -LiteralPath tests -Filter '*.test.mjs' | ForEach-Object { $_.FullName })
node --test --test-concurrency=1 @frontendTests
.venv/Scripts/python.exe -m unittest tests.test_expiry tests.test_product_icons tests.test_catalog_duplicates -q
```
