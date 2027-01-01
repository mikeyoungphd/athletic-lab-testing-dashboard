// app.js — Athletic Lab Performance Testing Dashboard (Static / GitHub Pages)
// Data source: ALTA live testing feed (POST code → JSON rows). No Google Sheets,
// no CSV parsing, no secrets in page source — ALTA validates every access code.
// Preserves all dashboard logic: weekly best-value aggregation (Mon–Sun),
// ≥2SD outlier filtering, trendlines, transposed table, percentiles from ALTA,
// landscape single-page print.

// ---- ALTA feed ----
const ALTA_ENDPOINT = 'https://trainwithalta.com/api/public/testing-dashboard';

// ---- brand colors ----
const RED = '#9C1B20';
const SLATE = '#2D4C62';
const GOLD = '#C8920D';
const CRIMSON_DK = '#7A1418';
const STEEL = '#5E86A5';

// ---- exercise → metric mapping ----
// agg: 'max' = higher is better (power), 'min' = lower is better (time).
// chart: null = data table only, no chart (Nordic Curl, Medicine Ball Slam).
// Display names are standardized (Push-up, Pull-up); exerciseKey() maps any
// feed variation (Pushup, Push Up Test, Pullup, Pull-Up, …) onto the keys.
const EXERCISES = [
  { key: 'Reactive Strength Index',  display: 'Reactive Strength Index',   agg: 'max', unit: '',      chart: 1, axis: 'y',  color: RED,   dp: 2 },
  { key: 'Vertical Jump',            display: 'Vertical Jump',            agg: 'max', unit: 'cm',    chart: 1, axis: 'y1', color: SLATE, dp: 2 },
  { key: 'Push Up',                  display: 'Push-up',                  agg: 'max', unit: 'reps',  chart: 2, axis: 'y',  color: RED,   dp: 0 },
  { key: 'Pull-up Test',             display: 'Pull-up',                  agg: 'max', unit: 'reps',  chart: 2, axis: 'y',  color: SLATE, dp: 0 },
  { key: '5-10-5 Right',            display: '5-10-5 Right',             agg: 'min', unit: 'sec',   chart: 3, axis: 'y',  color: RED,   dp: 2 },
  { key: '5-10-5 Left',             display: '5-10-5 Left',              agg: 'min', unit: 'sec',   chart: 3, axis: 'y',  color: SLATE, dp: 2 },
  { key: '30m Sprint',               display: '30m Sprint',               agg: 'min', unit: 'sec',   chart: 3, axis: 'y',  color: GOLD,  dp: 2 },
  { key: 'Nordic Curl',              display: 'Nordic Curl',              agg: 'max', unit: 'sec',   chart: null,          color: RED,   dp: 2 },
  { key: 'Medicine Ball Slam',       display: 'Medicine Ball Slam',       agg: 'max', unit: 'watts', chart: null,          color: GOLD,  dp: 0 },
  { key: 'Back Squat 1RM',           display: 'Back Squat 1RM',          agg: 'max', unit: 'kg',    chart: 4, axis: 'y',  color: RED,   dp: 1 },
  { key: 'Barbell Bench Press 1RM',  display: 'Barbell Bench Press 1RM',  agg: 'max', unit: 'kg',    chart: 4, axis: 'y',  color: SLATE, dp: 1 },
  { key: 'Power Clean 1RM',          display: 'Power Clean 1RM',          agg: 'max', unit: 'kg',    chart: 4, axis: 'y',  color: GOLD,  dp: 1 },
];

const CHART_DEFS = {
  1: { title: 'Jumping Power and Elasticity',  dual: true,  yL: 'RSI',           yR: 'Jump Height (cm)' },
  2: { title: 'Upper Body Power & Endurance',  dual: false, yL: 'Reps',          yR: null },
  3: { title: 'Speed & Change of Direction',   dual: false, yL: 'Duration (s)',  yR: null },
  4: { title: 'Max Strength',                  dual: false, yL: 'Weight (kg)',   yR: null },
};

// ---- spider chart categories (percentile-based profile, past 13 weeks) ----
// Each ray averages the exact-age percentiles of its tests; a ray is only
// shown when at least one of its tests has a graded result in the window.
const SPIDER_CATEGORIES = [
  { label: 'Lower Body Strength',  tests: ['Back Squat 1RM', 'Power Clean 1RM'] },
  { label: 'Upper Body Strength',  tests: ['Barbell Bench Press 1RM'] },
  { label: 'Upper Body Endurance', tests: ['Push-up', 'Pull-up'] },
  { label: 'Power & Elasticity',   tests: ['Reactive Strength Index', 'Vertical Jump'] },
  { label: 'Speed',                tests: ['30m Sprint'] },
  { label: 'Change of Direction',  tests: ['5-10-5 Right', '5-10-5 Left'] },
];

let RAW = null;             // mapped ALTA rows: { athlete, ts, ex, val, pct, agpct, variant, unit }
let ALL_ATHLETES = [];      // athletes present in the current response (sorted)
let charts = {};
let currentAthlete = null;
let loginMode = null;       // 'admin' | 'athlete' | null
let loginAthlete = null;    // athlete name when loginMode === 'athlete'

// ---------- date helpers ----------
function parseDate(s) {
  if (!s) return null;
  const str = String(s).trim();
  // ISO YYYY-MM-DD (ALTA's format) — construct as LOCAL date, never UTC
  let m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return mkDate(+m[1], +m[2], +m[3]);
  // legacy tolerant fallbacks: YYYY/M/D, M/D/YY, M/D/YYYY
  m = str.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (m) return mkDate(+m[1], +m[2], +m[3]);
  m = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) {
    let y = +m[3];
    if (y < 100) y += 2000;
    return mkDate(y, +m[1], +m[2]);
  }
  return null;
}
function mkDate(y, mo, d) {
  const dt = new Date(y, mo - 1, d);
  // reject rollover dates (e.g. 13/45/26) where components shift
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt.getTime();
}
function fmtDate(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear()).slice(-2)}`;
}
function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}
function mondayTs(ts) {
  const d = new Date(ts);
  const diff = (d.getDay() + 6) % 7; // Monday = 0
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - diff).getTime();
}
function weekKey(ts) { return dayKey(mondayTs(ts)); }
function fmtWeekRange(monTs) { return fmtDate(monTs); }

// ---------- ALTA data loading ----------
// POST the visitor's code to ALTA. ALTA validates it and returns only what
// that code may see (one athlete, or every active athlete for a coach code).
// No API key and no coach code ever appear in this page's source.
async function loadAltaData(code) {
  const res = await fetch(ALTA_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Unable to load testing data');
  return data;
}

// Map ALTA rows to the internal record shape. 5-10-5 rows arrive with
// exercise "5-10-5 Pro Agility" plus variant "Right"/"Left" — keep the two
// directions as separate series (the variant must stay text, never dropped).
function exerciseKey(exName, variant) {
  const v = String(variant || '').trim().toLowerCase();
  if (/5-10-5/i.test(exName) && (v === 'right' || v === 'left')) {
    return '5-10-5 ' + v[0].toUpperCase() + v.slice(1);
  }
  // Medicine Ball Slam may arrive under either historical name
  if (/med(icine)?\s*ball/i.test(exName) && /slam/i.test(exName)) {
    return 'Medicine Ball Slam';
  }
  // Standardize push-up / pull-up naming (Pushup, Push Up Test, Pullup, Pull-Up, …)
  if (/push[\s-]?ups?\b/i.test(exName)) return 'Push Up';
  if (/pull[\s-]?ups?\b/i.test(exName)) return 'Pull-up Test';
  return exName;
}

function mapRows(rows) {
  const recs = [];
  for (const row of rows) {
    const athlete = (row.athlete_name || '').trim();
    if (!athlete) continue;
    const ts = parseDate(row.completed_date);
    if (ts == null) continue;
    const exKey = exerciseKey(row.exercise, row.variant);
    const ex = EXERCISES.find(e => e.key === exKey);
    if (!ex) continue; // unknown test — skip rather than guess semantics
    const val = Number(row.value);
    if (!isFinite(val)) continue;
    recs.push({
      athlete,
      ts,
      ex: ex.display,
      val,
      variant: String(row.variant || '').trim(),
      unit: row.unit || ex.unit,
      pct: row.percentile == null ? null : Number(row.percentile),
      agpct: row.age_group_percentile == null ? null : Number(row.age_group_percentile),
    });
  }
  return recs;
}

function computeAthletes() {
  const set = new Set();
  for (const r of RAW) set.add(r.athlete);
  ALL_ATHLETES = [...set].sort((a, b) => a.localeCompare(b));
}

// ---------- login ----------
async function handleLogin() {
  const input = document.getElementById('loginInput');
  const errEl = document.getElementById('loginError');
  const btn = document.getElementById('loginBtn');
  const statusEl = document.getElementById('loginStatus');
  const code = input.value.trim();

  errEl.hidden = true;
  if (!code) {
    errEl.textContent = 'Please enter an access code.';
    errEl.hidden = false;
    return;
  }

  btn.disabled = true;
  input.disabled = true;
  statusEl.textContent = 'Verifying access code…';
  try {
    const data = await loadAltaData(code);
    const rows = Array.isArray(data.rows) ? data.rows : [];
    if (!rows.length) throw new Error('No testing results are currently available for this code.');
    RAW = mapRows(rows);
    if (!RAW.length) throw new Error('No usable testing results were returned for this code.');
    if (data.mode === 'athlete') {
      loginMode = 'athlete';
      loginAthlete = data.athlete || RAW[0].athlete;
    } else {
      loginMode = 'admin';
      loginAthlete = null;
    }
    computeAthletes();
    showDashboard();
  } catch (e) {
    errEl.textContent = e.message || 'Could not verify that code. Please try again.';
    errEl.hidden = false;
    statusEl.textContent = '';
  } finally {
    if (loginMode !== 'admin' && loginMode !== 'athlete') {
      statusEl.textContent = '';
      btn.disabled = false;
      input.disabled = false;
      input.focus();
    }
  }
}

function showDashboard() {
  document.getElementById('loginScreen').hidden = true;
  document.getElementById('dashboardApp').hidden = false;
  document.getElementById('main').hidden = false;
  document.getElementById('status').textContent = '';
  buildDropdown();
  render();
}

function handleLogout() {
  loginMode = null;
  loginAthlete = null;
  currentAthlete = null;
  RAW = null;
  ALL_ATHLETES = [];
  const input = document.getElementById('loginInput');
  const btn = document.getElementById('loginBtn');
  input.value = '';
  input.disabled = false;
  btn.disabled = false;
  document.getElementById('loginError').hidden = true;
  document.getElementById('loginStatus').textContent = '';
  document.getElementById('loginScreen').hidden = false;
  document.getElementById('dashboardApp').hidden = true;
  document.getElementById('main').hidden = true;
  document.getElementById('datatable').innerHTML = '';
  for (const k of Object.keys(charts)) { if (charts[k]) { charts[k].destroy(); charts[k] = null; } }
  if (spiderChart) { spiderChart.destroy(); spiderChart = null; }
  input.focus();
}

function buildDropdown() {
  const sel = document.getElementById('athlete');
  sel.innerHTML = '';

  if (loginMode === 'athlete') {
    // Single athlete — no dropdown, show name in a label
    sel.style.display = 'none';
    const label = document.getElementById('athleteLabel');
    if (label) { label.textContent = loginAthlete; label.style.display = 'inline'; }
    document.querySelector('label[for="athlete"]').style.display = 'none';
    currentAthlete = loginAthlete;
    return;
  }

  // Coach mode — dropdown of every athlete ALTA returned (all active)
  sel.style.display = '';
  const label = document.getElementById('athleteLabel');
  if (label) label.style.display = 'none';
  document.querySelector('label[for="athlete"]').style.display = '';

  // Tiered dropdown: Active = tested in the past 5 weeks; Archived = no
  // results in that window. Both tiers are alphabetical.
  const cutoff = Date.now() - 5 * 7 * 86400000;
  const activeSet = new Set();
  for (const r of RAW) {
    if (r.ts >= cutoff) activeSet.add(r.athlete);
  }
  const active = ALL_ATHLETES.filter(a => activeSet.has(a));
  const archived = ALL_ATHLETES.filter(a => !activeSet.has(a));
  const tiers = [['Active', active], ['Archived', archived]];
  for (const [label, names] of tiers) {
    if (!names.length) continue;
    const og = document.createElement('optgroup');
    og.label = label;
    for (const a of names) {
      const o = document.createElement('option');
      o.value = a; o.textContent = a;
      og.appendChild(o);
    }
    sel.appendChild(og);
  }

  currentAthlete = active[0] || archived[0] || null;
  if (currentAthlete) sel.value = currentAthlete;
  sel.removeEventListener('change', onAthleteChange);
  sel.addEventListener('change', onAthleteChange);
}

function onAthleteChange() {
  currentAthlete = this.value;
  render();
}

// ---------- aggregation ----------
function aggByDay(athlete) {
  const map = {};
  for (const r of RAW) {
    if (r.athlete !== athlete) continue;
    const k = dayKey(r.ts);
    if (!map[r.ex]) map[r.ex] = {};
    const cur = map[r.ex][k];
    if (!cur) map[r.ex][k] = { ts: r.ts, val: r.val, pct: r.pct, agpct: r.agpct };
    else {
      const ex = EXERCISES.find(e => e.display === r.ex);
      const better = ex.agg === 'max' ? r.val > cur.val : r.val < cur.val;
      if (better) map[r.ex][k] = { ts: r.ts, val: r.val, pct: r.pct, agpct: r.agpct };
      else map[r.ex][k].ts = Math.max(map[r.ex][k].ts, r.ts);
    }
  }
  // Collapse to weekly bests (Monday–Sunday); keep the winning result's percentiles
  for (const ex of Object.keys(map)) {
    const daily = map[ex];
    const ex0 = EXERCISES.find(e => e.display === ex);
    const weekly = {};
    for (const dk of Object.keys(daily)) {
      const entry = daily[dk];
      const wk = weekKey(entry.ts);
      const cur = weekly[wk];
      if (!cur) { weekly[wk] = { ...entry }; continue; }
      const better = ex0.agg === 'max'
        ? entry.val > cur.val || (entry.val === cur.val && entry.ts > cur.ts)
        : entry.val < cur.val || (entry.val === cur.val && entry.ts > cur.ts);
      if (better) weekly[wk] = { ...entry };
    }
    map[ex] = weekly;
  }
  // Outlier filtering
  for (const ex of Object.keys(map)) {
    map[ex] = filterOutliers(map[ex]);
  }
  return map;
}

function filterOutliers(dayMap) {
  const entries = Object.values(dayMap);
  if (entries.length < 3) return dayMap;
  const n = entries.length;
  const mean = entries.reduce((s, e) => s + e.val, 0) / n;
  let ss = 0;
  for (const e of entries) ss += (e.val - mean) * (e.val - mean);
  const sd = Math.sqrt(ss / (n - 1));
  if (!isFinite(sd) || sd <= 1e-9) return dayMap;
  const out = {};
  for (const k of Object.keys(dayMap)) {
    const z = Math.abs((dayMap[k].val - mean) / sd);
    if (z < 2) out[k] = dayMap[k];
  }
  return out;
}

// ---------- charts ----------
function linreg(points) {
  if (!points || points.length < 2) return null;
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  const xs = new Set();
  for (const p of points) {
    if (p.x == null || p.y == null || !isFinite(p.x) || !isFinite(p.y)) continue;
    n++; sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; xs.add(p.x);
  }
  if (n < 2 || xs.size < 2) return null;
  const denom = n * sxx - sx * sx;
  if (denom === 0) return null;
  const slope = (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  return { slope, intercept };
}

function layoutCharts() {
  const grid = document.querySelector('.charts-grid');
  if (!grid) return;
  const cards = [...grid.querySelectorAll('.chart-card')];
  const visible = cards.filter(c => c.style.display !== 'none');
  for (const c of cards) c.style.gridColumn = '';
  // Fill space responsively: when an odd number of charts is shown,
  // the trailing chart spans the full row so no space is left empty.
  if (visible.length && visible.length % 2 === 1) {
    visible[visible.length - 1].style.gridColumn = '1 / -1';
  }
}

// ---------- spider (radar) profile ----------
let spiderChart = null;

// Percentile profile from the trailing testing window (13 calendar weeks, the
// 3 most recent testing cycles, labeled "past 12 weeks" on the page): for each
// category, take each test's BEST weekly result inside the window that carries
// an exact-age percentile, then average the percentiles.
function spiderStats(byDay) {
  const cutoff = Date.now() - 13 * 7 * 86400000;
  const cats = [];
  let testCount = 0;
  const weekSet = new Set();
  for (const cat of SPIDER_CATEGORIES) {
    const pcts = [];
    for (const t of cat.tests) {
      const dm = byDay[t];
      if (!dm) continue;
      const ex = EXERCISES.find(x => x.display === t);
      let best = null;
      for (const k of Object.keys(dm)) {
        const e = dm[k];
        if (e.ts < cutoff) continue;
        weekSet.add(weekKey(e.ts));
        if (e.pct == null) continue;
        if (!best) { best = e; continue; }
        // Best performance in the window (max for power, min for time)
        const better = ex && ex.agg === 'min'
          ? e.val < best.val || (e.val === best.val && e.ts > best.ts)
          : e.val > best.val || (e.val === best.val && e.ts > best.ts);
        if (better) best = e;
      }
      if (best) { pcts.push(best.pct); testCount++; }
    }
    if (pcts.length) {
      cats.push({
        label: cat.label,
        pct: Math.round(pcts.reduce((s, p) => s + p, 0) / pcts.length),
        tests: pcts.length,
      });
    }
  }
  return { cats, tests: testCount, weeks: weekSet.size };
}

function buildSpider(spider) {
  const section = document.getElementById('spiderSection');
  const canvas = document.getElementById('spiderChart');
  if (spiderChart) { spiderChart.destroy(); spiderChart = null; }
  if (!spider.cats.length || !canvas) {
    if (section) section.style.display = 'none';
    return;
  }
  if (section) section.style.display = '';
  const cc = chartColors();
  // On narrow cards, shrink the ray labels and reserve horizontal layout
  // padding so long category names are never clipped at the canvas edge.
  const card = canvas.closest('.chart-card');
  const avail = card ? card.clientWidth : window.innerWidth;
  const narrow = avail < 560;
  const labelFont = narrow ? 10 : 11;
  const pad = narrow ? Math.round(avail * 0.17) : 0;
  spiderChart = new Chart(canvas.getContext('2d'), {
    type: 'radar',
    data: {
      labels: spider.cats.map(c => c.label),
      datasets: [{
        label: 'Age-graded percentile',
        data: spider.cats.map(c => c.pct),
        backgroundColor: 'rgba(156, 27, 32, 0.18)',
        borderColor: RED,
        borderWidth: 2,
        pointBackgroundColor: RED,
        pointBorderColor: '#fff',
        pointRadius: 4,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { left: pad, right: pad } },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: ctx => ordinal(ctx.parsed.r) + ' percentile (exact age)' } },
      },
      scales: {
        r: {
          min: 0, max: 100,
          ticks: { stepSize: 25, backdropColor: 'transparent', color: cc.ticks, font: { size: 10 } },
          grid: { color: cc.grid },
          angleLines: { color: cc.grid },
          pointLabels: { color: cc.legendText, font: { size: labelFont, weight: 600 } },
        },
      },
    },
  });
}

// Auto-generated narrative from the same trailing window as the spider chart.
function buildSummary(name, spider) {
  const el = document.getElementById('aiSummary');
  if (!el) return;
  const cats = spider.cats;
  if (!cats.length) {
    el.textContent = `${name} has no age-graded test results in the past 12 weeks, so no performance profile can be drawn yet.`;
    return;
  }
  const sorted = [...cats].sort((a, b) => b.pct - a.pct);
  const top = sorted[0];
  const bottom = sorted[sorted.length - 1];
  const parts = [];
  parts.push(`Over the past 12 weeks (3 testing cycles), ${name} has age-graded results in ${cats.length} of 6 performance categories (${cats.map(c => c.label).join(', ')}), from ${spider.tests} graded ${spider.tests === 1 ? 'test' : 'tests'} across ${spider.weeks} testing ${spider.weeks === 1 ? 'week' : 'weeks'}.`);
  if (cats.length === 1) {
    parts.push(`${top.label} is the only graded category, ranking in the ${ordinal(top.pct)} percentile against same-age, same-sex athletes.`);
  } else {
    parts.push(`Their strongest category is ${top.label} (${ordinal(top.pct)} percentile), while ${bottom.label} is currently the lowest (${ordinal(bottom.pct)} percentile).`);
    if (cats.length >= 3) {
      parts.push(`${sorted[1].label} ranks next at the ${ordinal(sorted[1].pct)} percentile.`);
    }
  }
  const missing = SPIDER_CATEGORIES.filter(c => !cats.some(x => x.label === c.label)).map(c => c.label);
  if (missing.length) {
    parts.push(`No graded results are available for ${missing.length === 1 ? missing[0] : missing.slice(0, -1).join(', ') + ' and ' + missing[missing.length - 1]} in this window, so ${missing.length === 1 ? 'that ray is' : 'those rays are'} omitted from the chart.`);
  }
  el.textContent = parts.join(' ');
}

// Positive performance trends within the same trailing window as the spider
// chart. Shown only when a test has at least two results in the window and at
// least one test improved — negative trends are never highlighted.
function buildTrends(byDay) {
  const block = document.getElementById('trendsBlock');
  const el = document.getElementById('aiTrends');
  if (!block || !el) return;
  const cutoff = Date.now() - 13 * 7 * 86400000;
  const ups = [];
  for (const ex of EXERCISES) {
    const dm = byDay[ex.display];
    if (!dm) continue;
    const entries = Object.values(dm).filter(e => e.ts >= cutoff);
    if (entries.length < 2) continue;
    entries.sort((a, b) => a.ts - b.ts);
    const first = entries[0];
    const last = entries[entries.length - 1];
    const delta = Math.abs(last.val - first.val);
    const improved = ex.agg === 'max' ? last.val > first.val : last.val < first.val;
    // Only highlight improvements that are visible at the test's display precision
    if (improved && Number(delta.toFixed(ex.dp)) > 0) {
      ups.push({ ex, first, last, delta });
    }
  }
  if (!ups.length) {
    block.hidden = true;
    el.textContent = '';
    return;
  }
  block.hidden = false;
  // Largest relative improvement first
  ups.sort((a, b) => (b.delta / Math.abs(b.first.val || 1)) - (a.delta / Math.abs(a.first.val || 1)));
  const parts = ups.map(u => {
    const change = u.ex.agg === 'max'
      ? `is up ${u.delta.toFixed(u.ex.dp)}${u.ex.unit ? ' ' + u.ex.unit : ''}`
      : `is ${u.delta.toFixed(u.ex.dp)}${u.ex.unit ? ' ' + u.ex.unit : ''} faster`;
    return `${u.ex.display} ${change} (from ${u.first.val.toFixed(u.ex.dp)}${u.ex.unit ? ' ' + u.ex.unit : ''} to ${u.last.val.toFixed(u.ex.dp)}${u.ex.unit ? ' ' + u.ex.unit : ''})`;
  });
  el.textContent = `${ups.length} ${ups.length === 1 ? 'test shows' : 'tests show'} improvement over the past 12 weeks: ${parts.join('; ')}.`;
}

function render() {
  if (!currentAthlete) return;
  const byDay = aggByDay(currentAthlete);
  const spider = spiderStats(byDay);
  buildSpider(spider);
  buildSummary(currentAthlete, spider);
  buildTrends(byDay);
  for (let c = 1; c <= 4; c++) buildChart(c, byDay);
  layoutCharts();
  buildTable(byDay);
  const pa = document.getElementById('printAthlete');
  if (pa) pa.textContent = currentAthlete;
}

// Theme-aware chart colors
function chartColors() {
  return {
    grid: '#f0f1f3',
    ticks: '#6b7280',
    axisTitle: SLATE,
    legendText: '#374151',
  };
}

function buildChart(num, byDay) {
  const def = CHART_DEFS[num];
  const exs = EXERCISES.filter(e => e.chart === num);
  const datasets = [];
  for (const ex of exs) {
    const dayMap = byDay[ex.display];
    if (!dayMap) continue;
    const days = Object.keys(dayMap).map(k => dayMap[k]);
    if (!days.length) continue;
    days.sort((a, b) => a.ts - b.ts);
    datasets.push({
      label: ex.display,
      data: days.map(d => ({ x: d.ts, y: d.val, pct: d.pct, agpct: d.agpct })),
      borderColor: ex.color,
      backgroundColor: ex.color + '20',
      pointBackgroundColor: ex.color,
      pointRadius: 3.5,
      pointHoverRadius: 5,
      borderWidth: 2.2,
      tension: 0.25,
      yAxisID: ex.axis,
      spanGaps: true,
      fill: exs.length === 1 ? 'origin' : false,
    });
    const pts = days.map(d => ({ x: d.ts, y: d.val }));
    const reg = linreg(pts);
    if (reg) {
      const xMin = pts[0].x, xMax = pts[pts.length - 1].x;
      datasets.push({
        label: ex.display + ' (trend)',
        data: [{ x: xMin, y: reg.slope * xMin + reg.intercept }, { x: xMax, y: reg.slope * xMax + reg.intercept }],
        borderColor: ex.color,
        backgroundColor: 'transparent',
        pointRadius: 0, pointHoverRadius: 0,
        borderWidth: 1.6,
        borderDash: [6, 5],
        tension: 0,
        yAxisID: ex.axis,
        spanGaps: true,
        _isTrend: true,
      });
    }
  }

  // Charts are contingent on data: hide the whole card when this athlete
  // has no data for it; the CSS grid refills the space responsively.
  const card = document.getElementById('chart' + num).closest('.chart-card');
  if (charts[num]) { charts[num].destroy(); charts[num] = null; }
  if (!datasets.length) {
    card.style.display = 'none';
    return;
  }
  card.style.display = '';
  const ctx = document.getElementById('chart' + num).getContext('2d');

  let tsMin = Infinity, tsMax = -Infinity;
  for (const ds of datasets) for (const p of ds.data) {
    if (p.x < tsMin) tsMin = p.x;
    if (p.x > tsMax) tsMax = p.x;
  }
  const pad = (tsMax - tsMin) * 0.02 || 86400000;
  const cc = chartColors();

  const scales = {
    x: {
      type: 'linear',
      min: tsMin - pad,
      max: tsMax + pad,
      ticks: { maxTicksLimit: 6, callback: v => fmtDate(v), color: cc.ticks, maxRotation: 0 },
      grid: { color: cc.grid },
      title: { display: true, text: 'Completed Date', color: cc.ticks, font: { size: 11 } },
    },
    y: {
      position: 'left',
      ticks: { color: cc.ticks },
      grid: { color: cc.grid },
      title: { display: true, text: def.yL, color: cc.axisTitle, font: { size: 12, weight: '600' } },
    },
  };
  if (def.dual && datasets.some(d => d.yAxisID === 'y1')) {
    scales.y1 = {
      position: 'right',
      ticks: { color: cc.ticks, padding: 4 },
      grid: { drawOnChartArea: false },
      title: { display: true, text: def.yR, color: cc.axisTitle, font: { size: 11, weight: '600' }, padding: { top: 4, bottom: 4 } },
    };
  }

  charts[num] = new Chart(ctx, {
    type: 'line',
    data: { datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { right: 6, top: 4 } },
      interaction: { mode: 'nearest', intersect: false, axis: 'x' },
      plugins: {
        legend: {
          display: true, position: 'top',
          onClick(e, item, legend) {
            const ci = legend.chart;
            const ds = ci.data.datasets[item.datasetIndex];
            if (ds._isTrend) return;
            Chart.defaults.plugins.legend.onClick(e, item, legend);
          },
          labels: {
            boxWidth: 12, boxHeight: 12, font: { size: 11 }, color: cc.legendText,
            filter: (item, data) => !data.datasets[item.datasetIndex]._isTrend,
          },
        },
        tooltip: {
          backgroundColor: 'rgba(26,26,24,0.92)',
          padding: 10,
          cornerRadius: 6,
          callbacks: {
            title: items => fmtDate(items[0].parsed.x),
            label: ctx => {
              const ds = ctx.dataset;
              if (ds._isTrend) return null;
              const ex = EXERCISES.find(e => e.display === ds.label);
              let s = `${ds.label}: ${fmtVal(ctx.parsed.y, ex)}`;
              const raw = ctx.raw;
              if (raw && (raw.pct != null || raw.agpct != null)) {
                const parts = [];
                if (raw.pct != null) parts.push(`${ordinal(raw.pct)} percentile (exact age)`);
                if (raw.agpct != null) parts.push(`${ordinal(raw.agpct)} (age group)`);
                s += ` · ${parts.join(' · ')}`;
              }
              return s;
            },
          },
        },
      },
      scales,
    },
  });
}

// ---------- value formatting ----------
function fmtVal(v, ex) {
  let s = v.toFixed(ex.dp);
  if (ex.unit) s += ' ' + ex.unit;
  return s;
}
function ordinal(n) {
  const v = n % 100;
  const suffix = ['th', 'st', 'nd', 'rd'][(v - 20) % 10] || ['th', 'st', 'nd', 'rd'][v] || 'th';
  return n + suffix;
}

// ---------- transposed data table ----------
function buildTable(byDay) {
  const weekSet = {};
  for (const ex of EXERCISES) {
    const dm = byDay[ex.display];
    if (!dm) continue;
    for (const k of Object.keys(dm)) weekSet[k] = mondayTs(dm[k].ts);
  }
  let weeks = Object.keys(weekSet).map(k => ({ k, ts: weekSet[k] }));
  weeks.sort((a, b) => b.ts - a.ts);
  weeks = weeks.slice(0, 12);

  const tbl = document.getElementById('datatable');
  const exRows = EXERCISES.map(e => e.display);

  let html = '<thead><tr><th>Exercise</th>';
  for (const w of weeks) html += `<th>${fmtWeekRange(w.ts)}</th>`;
  html += '</tr></thead><tbody>';
  for (const exDisp of exRows) {
    const ex = EXERCISES.find(e => e.display === exDisp);
    html += `<tr><td>${exDisp}</td>`;
    const dm = byDay[exDisp] || {};
    for (const w of weeks) {
      const cell = dm[w.k];
      if (cell == null) html += '<td class="blank">—</td>';
      else {
        let pctLine = '';
        if (cell.pct != null || cell.agpct != null) {
          const parts = [];
          if (cell.pct != null) parts.push(ordinal(cell.pct));
          if (cell.agpct != null) parts.push(ordinal(cell.agpct) + ' AG');
          pctLine = `<span class="cell-pct">${parts.join(' · ')}</span>`;
        }
        html += `<td><span class="cell-val">${fmtVal(cell.val, ex)}</span>${pctLine}</td>`;
      }
    }
    html += '</tr>';
  }
  html += '</tbody>';
  tbl.innerHTML = html;
}

// ---------- init ----------
document.addEventListener('DOMContentLoaded', () => {
  // Exclusive accordions in the profile explainer: opening one closes the
  // others, and the 12-Week Summary pane is always the default open one —
  // closing another pane returns to it, and the summary cannot be closed.
  const summary = document.getElementById('summaryAcc');
  const accs = [...document.querySelectorAll('.explainer-card .exp-acc')];
  for (const acc of accs) {
    acc.querySelector('.exp-acc-header').addEventListener('click', () => {
      const isOpen = acc.classList.contains('open');
      accs.forEach(a => a.classList.remove('open'));
      (isOpen && acc !== summary ? summary : acc).classList.add('open');
    });
  }

  // Re-render on resize (debounced) so the radar's label padding adapts
  // when the card width changes (rotation, window resize).
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (currentAthlete) render(); }, 300);
  });

  // Nothing is fetched until a code is submitted — ALTA validates access.
  const input = document.getElementById('loginInput');
  input.disabled = false;
  input.focus();
  document.getElementById('loginBtn').addEventListener('click', handleLogin);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleLogin();
  });
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) logoutBtn.addEventListener('click', handleLogout);

  // Share dialog
  document.getElementById('shareBtn').addEventListener('click', openShareDialog);
  document.getElementById('shareCancel').addEventListener('click', closeShareDialog);
  document.getElementById('shareSend').addEventListener('click', sendShareReport);
  document.getElementById('shareEmail').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendShareReport();
  });
  const shareDlg = document.getElementById('shareDialog');
  shareDlg.addEventListener('click', (e) => { if (e.target === shareDlg) closeShareDialog(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !shareDlg.hidden) closeShareDialog();
  });
});

// ---------- share report by email ----------
// Generates a multi-page PDF of the athlete's report entirely in the
// browser (profile + summary + trends, charts, and the data table) and
// sends it through a small relay that emails it from
// no-reply@athleticlab.com via Resend. No secrets exist in this page.
const SHARE_ENDPOINT = 'https://al-share-relay.vercel.app/api/share';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function svgToPngDataUrl(url, heightPx) {
  // The logo is an SVG; rasterize it so html2canvas can embed it reliably.
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let aspect = 6.79; // al-logo.svg viewBox ratio fallback
      if (img.naturalWidth && img.naturalHeight && img.naturalWidth / img.naturalHeight !== 2) {
        aspect = img.naturalWidth / img.naturalHeight;
      }
      const c = document.createElement('canvas');
      c.width = Math.round(heightPx * aspect * 2);
      c.height = heightPx * 2;
      const ctx = c.getContext('2d');
      ctx.scale(2, 2);
      ctx.drawImage(img, 0, 0, Math.round(heightPx * aspect), heightPx);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => resolve('');
    img.src = url;
  });
}

function buildReportWrap(logoDataUrl) {
  const wrap = document.createElement('div');
  wrap.className = 'pdf-report';

  const today = new Date().toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York',
  });
  const name = currentAthlete || 'Athlete';

  // Page 1 — performance profile, summary and trends
  const spiderImg = (spiderChart && !document.getElementById('spiderSection').hidden)
    ? spiderChart.toBase64Image('image/png', 1) : null;
  const summaryText = (document.getElementById('aiSummary').textContent || '').trim();
  const trendsEl = document.getElementById('trendsBlock');
  const trendsText = (!trendsEl.hidden && trendsEl.querySelector('p'))
    ? trendsEl.querySelector('p').textContent.trim() : '';

  const p1 = document.createElement('div');
  p1.className = 'pdf-page';
  p1.innerHTML = `
    <div class="rp-band">
      ${logoDataUrl ? `<img class="rp-logo" src="${logoDataUrl}" alt="Athletic Lab">` : ''}
      <div>
        <div class="rp-band-title">Performance Testing Report</div>
        <div class="rp-band-sub">${name} · Generated ${today}</div>
      </div>
    </div>
    <div class="rp-p1-body">
      ${spiderImg ? `
      <div class="rp-spider">
        <img src="${spiderImg}" alt="Performance profile radar chart">
        <div class="rp-cap">Performance Profile — Past 12 Weeks (age-graded percentiles)</div>
      </div>` : ''}
      <div class="rp-text-col">
        <div class="rp-h">12-Week Summary</div>
        <p class="rp-text">${summaryText}</p>
        ${trendsText ? `<div class="rp-h rp-gap">Performance Trends</div><p class="rp-text">${trendsText}</p>` : ''}
      </div>
    </div>`;
  wrap.appendChild(p1);

  // Page 2 — charts
  const chartEntries = [];
  for (const k of Object.keys(charts)) {
    if (!charts[k]) continue;
    const card = document.getElementById('chart' + k).closest('.chart-card');
    if (!card || card.style.display === 'none') continue;
    const title = card.querySelector('.chart-title').textContent;
    chartEntries.push({ title, img: charts[k].toBase64Image('image/png', 1) });
  }
  if (chartEntries.length) {
    const p2 = document.createElement('div');
    p2.className = 'pdf-page';
    p2.innerHTML = `<div class="rp-band rp-band-slim"><div class="rp-band-title">Test Results — Past 12 Weeks</div></div>
      <div class="rp-charts">${chartEntries.map(c => `
        <div class="rp-chart"><h4>${c.title}</h4><img src="${c.img}" alt="${c.title}"></div>`).join('')}
      </div>`;
    wrap.appendChild(p2);
  }

  // Page 3 — data table
  const tableClone = document.getElementById('datatable').cloneNode(true);
  tableClone.removeAttribute('id');
  const p3 = document.createElement('div');
  p3.className = 'pdf-page';
  p3.innerHTML = `<div class="rp-band rp-band-slim"><div class="rp-band-title">Data Table — Most Recent 12 Test Weeks</div></div>
    <div class="rp-table-wrap"></div>
    <div class="rp-foot">Best result per calendar week is shown. Values are paired with age-graded percentiles where available.
      Test descriptions: www.athleticlab.com/services/sport-performance/scholastic-testing/</div>`;
  p3.querySelector('.rp-table-wrap').appendChild(tableClone);
  wrap.appendChild(p3);

  return wrap;
}

async function generateReportPdfBase64() {
  if (!window.jspdf || !window.html2canvas) throw new Error('PDF libraries failed to load. Refresh the page and try again.');
  const logoDataUrl = await svgToPngDataUrl('assets/al-logo.svg', 26);
  const wrap = buildReportWrap(logoDataUrl);
  document.body.appendChild(wrap);
  try {
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter' });
    const pages = Array.from(wrap.querySelectorAll('.pdf-page'));
    for (let i = 0; i < pages.length; i++) {
      // Let fonts/images settle in the off-screen tree before capture.
      await new Promise(r => requestAnimationFrame(() => r()));
      const canvas = await html2canvas(pages[i], { scale: 2, backgroundColor: '#ffffff', logging: false });
      const img = canvas.toDataURL('image/jpeg', 0.92);
      if (i > 0) pdf.addPage('letter', 'landscape');
      pdf.addImage(img, 'JPEG', 0, 0, 792, 612);
    }
    return pdf.output('datauristring').split(',')[1];
  } finally {
    wrap.remove();
  }
}

function openShareDialog() {
  if (!currentAthlete) return;
  const dlg = document.getElementById('shareDialog');
  document.getElementById('shareAthleteName').textContent = currentAthlete;
  const status = document.getElementById('shareStatus');
  status.hidden = true;
  status.textContent = '';
  status.className = 'share-status';
  document.getElementById('shareEmail').value = '';
  document.getElementById('shareSend').disabled = false;
  document.getElementById('shareCancel').disabled = false;
  dlg.hidden = false;
  document.getElementById('shareEmail').focus();
}

function closeShareDialog() {
  document.getElementById('shareDialog').hidden = true;
}

function setShareStatus(msg, kind) {
  const status = document.getElementById('shareStatus');
  status.textContent = msg;
  status.className = 'share-status ' + (kind || '');
  status.hidden = !msg;
}

async function sendShareReport() {
  const email = document.getElementById('shareEmail').value.trim();
  if (!EMAIL_RE.test(email)) {
    setShareStatus('Please enter a valid email address.', 'err');
    return;
  }
  const sendBtn = document.getElementById('shareSend');
  const cancelBtn = document.getElementById('shareCancel');
  sendBtn.disabled = true;
  cancelBtn.disabled = true;
  try {
    setShareStatus('Generating the report PDF…', '');
    const pdf = await generateReportPdfBase64();
    setShareStatus('Sending…', '');
    const res = await fetch(SHARE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: email, athlete: currentAthlete, pdf }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'The report could not be sent.');
    setShareStatus(`Report sent to ${email}.`, 'ok');
    setTimeout(() => {
      closeShareDialog();
      sendBtn.disabled = false;
      cancelBtn.disabled = false;
    }, 2200);
  } catch (e) {
    setShareStatus(e.message || 'Something went wrong. Please try again.', 'err');
    sendBtn.disabled = false;
    cancelBtn.disabled = false;
  }
}

// ---- print support ----
window.addEventListener('beforeprint', () => {
  for (const k of Object.keys(charts)) { if (charts[k]) charts[k].resize(); }
});
window.addEventListener('afterprint', () => {
  for (const k of Object.keys(charts)) { if (charts[k]) charts[k].resize(); }
});
