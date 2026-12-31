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

// ---- exercise → metric mapping (display names match ALTA's exercise field) ----
// agg: 'max' = higher is better (power), 'min' = lower is better (time).
// chart 5 = the 1RM strength lifts; percentiles come from ALTA per result.
const EXERCISES = [
  { key: 'Reactive Strength Index',  display: 'Reactive Strength Index',   agg: 'max', unit: '',     chart: 1, axis: 'y',  color: RED,         dp: 2 },
  { key: 'Vertical Jump',            display: 'Vertical Jump',           agg: 'max', unit: 'cm',   chart: 1, axis: 'y1', color: SLATE,       dp: 2 },
  { key: 'Push Up',                  display: 'Push Up',                 agg: 'max', unit: 'reps', chart: 2, axis: 'y',  color: RED,         dp: 0 },
  { key: 'Pull-up Test',             display: 'Pull-up Test',            agg: 'max', unit: 'reps', chart: 2, axis: 'y',  color: SLATE,       dp: 0 },
  { key: '5-10-5 Right',            display: '5-10-5 Right',            agg: 'min', unit: 'sec',  chart: 3, axis: 'y',  color: RED,         dp: 2 },
  { key: '5-10-5 Left',             display: '5-10-5 Left',             agg: 'min', unit: 'sec',  chart: 3, axis: 'y',  color: SLATE,       dp: 2 },
  { key: '30m Sprint',               display: '30m Sprint',             agg: 'min', unit: 'sec',  chart: 3, axis: 'y',  color: GOLD,        dp: 2 },
  { key: 'Nordic Curl',              display: 'Nordic Curl',             agg: 'max', unit: 'sec',  chart: 4, axis: 'y',  color: RED,         dp: 2 },
  { key: 'Back Squat 1RM',           display: 'Back Squat 1RM',          agg: 'max', unit: 'kg',   chart: 5, axis: 'y',  color: RED,         dp: 1 },
  { key: 'Barbell Bench Press 1RM',  display: 'Barbell Bench Press 1RM', agg: 'max', unit: 'kg',   chart: 5, axis: 'y',  color: SLATE,       dp: 1 },
  { key: 'Power Clean 1RM',          display: 'Power Clean 1RM',         agg: 'max', unit: 'kg',   chart: 5, axis: 'y',  color: GOLD,        dp: 1 },
  { key: 'Front Squat 1RM',          display: 'Front Squat 1RM',         agg: 'max', unit: 'kg',   chart: 5, axis: 'y',  color: CRIMSON_DK,  dp: 1 },
  { key: 'Barbell Push Press 1RM',   display: 'Barbell Push Press 1RM',  agg: 'max', unit: 'kg',   chart: 5, axis: 'y',  color: STEEL,       dp: 1 },
];

const CHART_DEFS = {
  1: { title: 'Jumping Power and Elasticity',  dual: true,  yL: 'RSI',            yR: 'Jump Height (cm)' },
  2: { title: 'Upper Body Power & Endurance',  dual: false, yL: 'Reps',          yR: null },
  3: { title: 'Speed & Change of Direction',   dual: false, yL: 'Duration (s)',  yR: null },
  4: { title: 'Nordic Curl Eccentric Duration', dual: false, yL: 'Duration (s)',  yR: null },
  5: { title: 'Max Strength',                   dual: false, yL: 'Weight (kg)',   yR: null },
};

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
  return exName;
}

function mapRows(rows) {
  // First pass: normalize raw rows
  const raws = [];
  for (const row of rows) {
    const athlete = (row.athlete_name || '').trim();
    if (!athlete) continue;
    const ts = parseDate(row.completed_date);
    if (ts == null) continue;
    const val = Number(row.value);
    if (!isFinite(val)) continue;
    raws.push({
      athlete,
      ts,
      rawEx: row.exercise,
      variant: String(row.variant || '').trim(),
      val,
      unit: row.unit || '',
      pct: row.percentile == null ? null : Number(row.percentile),
      agpct: row.age_group_percentile == null ? null : Number(row.age_group_percentile),
    });
  }

  // Direction recovery: when an athlete's entire 5-10-5 session on a test day
  // arrives without Right/Left labels, assign Left to the first results and
  // Right to the second (per Mike's convention). Sessions that carry any
  // labeled row are left untouched — never overwrite real directions.
  const unlabeledGroups = {};
  const labeledGroups = new Set();
  for (const r of raws) {
    if (!/5-10-5/i.test(r.rawEx)) continue;
    const k = r.athlete + '|' + r.ts;
    if (r.variant === 'Right' || r.variant === 'Left') labeledGroups.add(k);
    else (unlabeledGroups[k] = unlabeledGroups[k] || []).push(r);
  }
  for (const k of Object.keys(unlabeledGroups)) {
    if (labeledGroups.has(k)) continue; // partially labeled session — don't guess
    const grp = unlabeledGroups[k];
    const nLeft = Math.ceil(grp.length / 2);
    grp.forEach((r, i) => { r.variant = i < nLeft ? 'Left' : 'Right'; });
  }

  // Second pass: map to exercises
  const recs = [];
  for (const r of raws) {
    const exKey = exerciseKey(r.rawEx, r.variant);
    const ex = EXERCISES.find(e => e.key === exKey);
    if (!ex) continue; // unknown test — skip rather than guess semantics
    recs.push({
      athlete: r.athlete,
      ts: r.ts,
      ex: ex.display,
      val: r.val,
      variant: r.variant,
      unit: r.unit || ex.unit,
      pct: r.pct,
      agpct: r.agpct,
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

  const og = document.createElement('optgroup');
  og.label = 'Scholastic & Prep athletes';
  for (const a of ALL_ATHLETES) {
    const o = document.createElement('option');
    o.value = a; o.textContent = a;
    og.appendChild(o);
  }
  sel.appendChild(og);

  currentAthlete = ALL_ATHLETES[0] || null;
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

function render() {
  if (!currentAthlete) return;
  const byDay = aggByDay(currentAthlete);
  for (let c = 1; c <= 5; c++) buildChart(c, byDay);
  buildTable(byDay);
  const pa = document.getElementById('printAthlete');
  if (pa) pa.textContent = currentAthlete;
}

// Theme-aware chart colors
function chartColors() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  return {
    grid: isDark ? '#333231' : '#f0f1f3',
    ticks: isDark ? '#9a9a97' : '#6b7280',
    axisTitle: isDark ? '#6a9ab8' : SLATE,
    legendText: isDark ? '#e0dedc' : '#374151',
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

  const nodata = document.getElementById('nodata' + num);
  nodata.hidden = datasets.length > 0;

  if (charts[num]) { charts[num].destroy(); charts[num] = null; }
  const ctx = document.getElementById('chart' + num).getContext('2d');
  if (!datasets.length) return;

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

// ---------- dark mode toggle ----------
(function () {
  const t = document.querySelector('[data-theme-toggle]');
  const r = document.documentElement;
  let d = matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light';
  r.setAttribute('data-theme', d);
  if (t) {
    t.addEventListener('click', () => {
      d = d === 'dark' ? 'light' : 'dark';
      r.setAttribute('data-theme', d);
      t.setAttribute('aria-label', 'Switch to ' + (d === 'dark' ? 'light' : 'dark') + ' mode');
      t.innerHTML = d === 'dark'
        ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'
        : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>';
      if (currentAthlete) render();
    });
  }
})();

// ---------- init ----------
document.addEventListener('DOMContentLoaded', () => {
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
});

// ---- print support ----
window.addEventListener('beforeprint', () => {
  for (const k of Object.keys(charts)) { if (charts[k]) charts[k].resize(); }
});
window.addEventListener('afterprint', () => {
  for (const k of Object.keys(charts)) { if (charts[k]) charts[k].resize(); }
});
