# Athletic Lab Testing Dashboard — Data Feed Handoff (for ALTA / Lovable)

This document describes the current Google Sheets data connection in the
dashboard so it can be replaced with a like-for-like ALTA database feed.
Source files: `index.html`, `style.css`, `app.js` (vanilla JS, no build step).

Live site: https://testing.athleticlab.com/ (GitHub Pages, repo
`mikeyoungphd/athletic-lab-testing-dashboard`). Client-side only — all data
processing happens in the browser.

## 1. Current connection (what gets replaced)

Everything the dashboard needs flows through three functions in `app.js`:

- `loadSheetCSV()` — fetches the published Google Sheet as CSV text
  (`PUB_CSV_URL`, a CORS-enabled "publish to web" CSV export).
  This is the ONLY line that needs replacing with the ALTA feed.
- `normalize(csv)` — parses CSV rows into internal records.
- `parseDate(s)` — parses the Completed Date column.

Everything downstream of `normalize()` operates on an internal record shape:

```js
{ athlete: "Full Name", ts: <epoch millis>, ex: "<display name>", val: <number> }
```

The cleanest ALTA integration: provide a JSON/CSV endpoint (CORS-enabled) that
returns rows the client can map to this same shape — fields: athlete full
name, test date, exercise, variant (for 5-10-5 Right/Left), numeric value.
If ALTA supplies per-exercise standardized values, they can replace the raw
value directly (see §5 on updated standards).

## 2. Raw sheet schema (what the CSV columns mean)

Ragged "per-exercise" format: every row is one rep/attempt; which column holds
the result value depends on the exercise. 0-based column indices:

| Col | Field | Notes |
|-----|-------|-------|
| 0 | Exercise Name | raw exercise name (see §3) |
| 1 | Exercise Category | unused by dashboard |
| 2 | Last Name | unused |
| 3 | First Name | unused |
| 4 | Full Name | athlete identity (login codes derive from this) |
| 5 | Completed Date | see date formats, §4 |
| 6 | Note | unused |
| 7 | Input Type | unused |
| 8 | Set | for 5-10-5 rows only: contains "Right" or "Left" |
| 9 | Rep | Push Up (reps) and 30m Sprint (sec) values |
| 10 | RSI | RSI, Vertical Jump (cm), 5-10-5 (sec) values |
| 12 | Jump Height (cm) | Med Ball (watts) and Nordic Curl (sec) values |

Athletes named "free trial" are excluded. Rows whose exercise is not in the
mapping are skipped.

## 3. Exercise mapping (the `EXERCISES` config in app.js)

| Display name | Raw sheet name | Value col | Variant (col 8) | Better direction | Unit | Chart |
|---|---|---|---|---|---|---|
| Reactive Strength Index | 10-5 Test (Arms Free) | 10 | — | higher | (unitless) | 1 (y-left) |
| Vertical Jump | Repeated CMJs (Arms Free) | 10 | — | higher | cm | 1 (y-right) |
| Push Up | Push Up | 9 | — | higher | reps | 2 |
| 5-10-5 Right | 5-10-5 Pro Agility Test | 10 | "Right" | lower (faster) | sec | 3 |
| 5-10-5 Left | 5-10-5 Pro Agility Test | 10 | "Left" | lower (faster) | sec | 3 |
| 30m Sprint | 30m Sprint Time | 9 | — | lower (faster) | sec | 3 |
| Nordic Curl | Nordic Curl | 12 | — | higher | sec | 4 |

"Med Ball Downward Slam" exists in the source data but is intentionally
EXCLUDED from all dashboard charts and tables (deliberate design decision —
do not re-add it).

## 4. Date handling

The Completed Date column has historically arrived in multiple formats
(`YYYY/MM/DD HH:MM:SS` and US `M/D/YY H:MM`, e.g. `8/3/26 20:13`).
`parseDate()` accepts `YYYY/M/D`, `M/D/YY`, and `M/D/YYYY` and rejects
invalid component rollovers. If ALTA returns ISO-8601 dates this all
simplifies, but keep the tolerant parsing if raw strings are passed through.

## 5. Processing rules downstream of the feed (must be preserved)

These all live in `app.js` and are independent of the data source, but they
define the report the user sees:

1. **Per-day aggregation** (`aggByDay`): multiple attempts on the same test
   day collapse to one value — max for power metrics (RSI, Vertical Jump,
   Push Up, Nordic Curl), min for time metrics (5-10-5 Right/Left, 30m Sprint).
2. **Weekly aggregation**: values collapse to the best value per calendar
   week (Monday–Sunday). Charts and the data table show one point per week.
   Table dates display the "week of" Monday in M/D/YY format.
3. **Outlier rule**: any weekly value >= 2 standard deviations from that
   athlete-exercise mean (absolute, sample SD, only applied when >= 3
   weekly points exist) is excluded from charts and the table.
4. **Login/access**: client-side gate before any data renders.
   - Admin: code `athlab` (constant `ADMIN_PASSWORD` in app.js) — shows an
     athlete dropdown with "Active (past 30 days)" group then "Archived
     results" group.
   - Athletes/parents: code derived from the athlete's name,
     `firstname.lastname` (lowercase, spaces split, hyphens preserved — see
     `nameToCode()`), e.g. "Kai Holloway" → `kai.holloway`. Only athletes
     with results in the past 30 days may log in.
   - Design goals: no stored passwords, no credential distribution, limited
     cross-athlete access. High security is explicitly not a requirement.
5. **Charts**: 4 Chart.js charts (dual-axis for chart 1), trend lines, and a
   transposed data table with exercises as rows, weeks as columns, most
   recent week first, clustered by exercise.
6. **Print layout**: landscape single-page PDF — chart grid and data table
   fill the page, hidden login/controls (see `@media print` in style.css).
7. **Test descriptions**: each chart/test links to
   https://www.athleticlab.com/services/sport-performance/scholastic-testing/
   for protocol details.

**Updated standards from ALTA**: the `EXERCISES` array in app.js is the single
config point for tests (names, units, colors, aggregation direction, chart
assignment). If ALTA provides normative standards/percentiles, they can be
added as fields there and surfaced in charts/tables.

## 6. Dependencies

- Chart.js 4.4.3 and PapaParse 5.4.1 via jsdelivr CDN (see index.html)
- Exo font (Google Fonts)
- Brand colors: crimson `#9C1B20`, slate `#2D4C62`, gold `#C8920D`
- Logo: `assets/al-logo.svg` (white wordmark)

## 7. Known gotchas learned from the Sheets setup

- If a feed returns "typed" columns (e.g. gviz JSONP), text values like
  "Right"/"Left" in variant columns get silently dropped — that bug cost all
  5-10-5 data once. Whatever ALTA returns must preserve variant strings.
- CORS is required for a static client: the Sheets "publish to web" CSV was
  used precisely because the normal export redirect lacked CORS headers.
- Date format drift in the source silently blanks the whole dashboard;
  a hardcoded format check once dropped ~85% of rows. Validate record counts
  after switching feeds (current healthy count: ~7,850 records, ~58 athletes).
