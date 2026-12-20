// statistics.html (<site>/statistics): the private usage page. It asks the sync function for every month's totals (op 'stats',
// with the secret STATS_KEY, remembered in this browser) and draws them: visitors per day, unique
// devices per week and month, puzzles and games per mode, the ratings of the puzzles played, devices,
// and where new visitors came from. What is counted: src/counter.js and sync/stats.js. At the top,
// what the daily check mails about (sync/feedback.js, sync/alerts.js): problems (function errors of
// the last 30 days, modes running out of puzzles in the period) and the feedback of the last 90 days.
const SYNC_URL = typeof __SYNC_URL__ !== 'undefined' ? __SYNC_URL__ : '';
const KEY = 'bt.stats.key', KEY_OFF = 'bt.v1.nocount';
const MODE_NAMES = { tactics: 'Visualisation tactics', opening: 'Opening visualisation', blind: 'Blind tactics', storm: 'Blind storm',
  streak: 'Blind streak', endgame: 'Endgames', maia: 'Games vs Maia', memo: 'Memorisation', drills: 'Drills' };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => (n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}K` : n.toLocaleString('en-GB'));
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '–');
const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* */ } } };

let MONTHS = {}, FEEDBACK = null, ERRORS = null, range = 30;   // (null: an older sync function without them)

// ------------------------------------------------------------------ data --
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const allDays = () => Object.values(MONTHS).flatMap((m) => Object.entries(m.days || {})).sort((a, b) => (a[0] < b[0] ? -1 : 1));
const dayData = (d) => MONTHS[d.slice(0, 7)]?.days?.[d] || null;
/** the days of the chosen period, oldest first, with empty days too */
function period() {
  const today = iso(Date.now());
  const first = range ? iso(Date.now() - (range - 1) * 864e5) : (allDays()[0]?.[0] || today);
  const out = [];
  for (let t = Date.parse(first); iso(t) <= today; t += 864e5) out.push(iso(t));
  return out;
}
function isoWeek(d) {
  const t = new Date(`${d}T00:00:00Z`), wd = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - wd);
  const y = t.getUTCFullYear(), w = Math.ceil(((t - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
  return `${y}-W${String(w).padStart(2, '0')}`;
}
const num = (v) => (Number.isFinite(v) ? v : 0);
const sumOf = (days, f) => days.reduce((s, d) => s + num(f(dayData(d) || {})), 0);

// ---------------------------------------------------------------- charts --
const NS = 'http://www.w3.org/2000/svg';
/** a bar with a 4px rounded data end (top), square at the baseline */
function bar(x, y, w, h, color, round = true) {
  if (h <= 0) return '';
  const r = round ? Math.min(4, w / 2, h) : 0;
  return `<path class="m" fill="${color}" d="M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z"/>`;
}
/** a horizontal bar, rounded at its end (right) */
function hbar(x, y, w, h, color) {
  if (w <= 0) return '';
  const r = Math.min(4, h / 2, w);
  return `<path class="m" fill="${color}" d="M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z"/>`;
}
/** whole-number axis ticks: about 4 steps of 1, 2 or 5 × 10^k */
function ticks(v) {
  const raw = Math.max(1, v / 4), p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  const max = Math.max(step, Math.ceil(v / step) * step);
  return { max, list: Array.from({ length: max / step + 1 }, (_, i) => i * step) };
}
/** the drawing width = the card's width, so text stays 11px */
const widthOf = (card) => Math.max(260, Math.round(card.clientWidth - 32));
function tipper(card) {
  let tip = card.querySelector('.tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; card.append(tip); }
  return {
    show(html, ev) {
      tip.innerHTML = html; tip.hidden = false;
      const c = card.getBoundingClientRect(), w = tip.offsetWidth;
      let x = ev.clientX - c.left + 12;
      if (x + w > c.width - 4) x = ev.clientX - c.left - w - 12;
      tip.style.left = `${Math.max(4, x)}px`; tip.style.top = `${ev.clientY - c.top - tip.offsetHeight - 10}px`;
    },
    hide() { tip.hidden = true; },
  };
}
function hover(card, svg, tips) {
  const t = tipper(card);
  svg.querySelectorAll('[data-i]').forEach((el) => {
    const i = Number(el.dataset.i);
    const on = (ev) => { svg.querySelectorAll('g.on').forEach((g) => g.classList.remove('on')); el.nextElementSibling?.classList.add('on'); t.show(tips[i], ev); };
    el.addEventListener('pointermove', on);
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerleave', () => { el.nextElementSibling?.classList.remove('on'); t.hide(); });
  });
}
/**
 * Columns, stacked when there are several series.
 * @param {{ series: {label: string, color: string}[], rows: {label: string, values: number[], tip: string}[], every?: number }} o
 */
function columns(o) {
  const W = o.width || 720, H = 220, L = 34, B = 22, T = 8, n = o.rows.length;
  const { max, list } = ticks(Math.max(1, ...o.rows.map((r) => r.values.reduce((a, b) => a + b, 0))));
  const slot = (W - L) / Math.max(1, n), bw = Math.max(2, Math.min(24, slot - 2));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  let g = '';
  for (const v of list) {
    g += `<line class="${v ? 'grid' : 'base'}" x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  }
  // x labels: as many as fit (about 48px each)
  const every = Math.max(o.every || 1, Math.ceil(n / Math.max(2, Math.floor((W - L) / 48))));
  o.rows.forEach((r, i) => {
    const x = L + slot * i + (slot - bw) / 2;
    let base = 0, marks = '';
    const top = r.values.reduce((a, v, k) => (v > 0 ? k : a), -1);
    r.values.forEach((v, k) => {
      if (v <= 0) return;
      const y0 = y(base + v), h = y(base) - y0 - (base > 0 ? 2 : 0);   // 2px surface gap between segments
      marks += bar(x, y0, bw, h, o.series[k].color, k === top);
      base += v;
    });
    g += `<rect class="hit" data-i="${i}" x="${L + slot * i}" y="${T}" width="${slot}" height="${H - T - B}"/><g>${marks}</g>`;
    if (i % every === 0) g += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(r.label)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.title || 'chart')}">${g}</svg>`;
}
/** Horizontal bars with the value at the tip. rows: { label, value, tip } */
function hbars(rows, color, title, width = 480) {
  const W = width, rowH = 26, L = Math.min(150, Math.round(W * 0.36)), R = 56, H = rows.length * rowH + 4;
  const max = Math.max(1, ...rows.map((r) => r.value));
  let g = `<line class="base" x1="${L}" x2="${L}" y1="0" y2="${H}"/>`;
  rows.forEach((r, i) => {
    const y = i * rowH + 4, w = ((W - L - R) * r.value) / max;
    g += `<rect class="hit" data-i="${i}" x="0" y="${y - 2}" width="${W}" height="${rowH}"/><g>${hbar(L, y + 3, w, 16, color)}</g>`
      + `<text x="${L - 8}" y="${y + 15}" text-anchor="end">${esc(r.label)}</text><text class="val" x="${L + w + 6}" y="${y + 15}">${esc(r.shown ?? fmt(r.value))}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${g}</svg>`;
}
const legend = (series) => `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join('')}</div>`;
const table = (head, rows) => `<details class="tbl"><summary>Show as a table</summary><div class="tblwrap"><table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>`
  + rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') + '</tbody></table></div></details>';
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const short = (d) => { const [, m, day] = d.split('-'); return `${Number(day)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]}`; };

// ---------------------------------------------------------------- render --
function render() {
  const days = period(), s1 = css('--s1'), s2 = css('--s2');
  const any = days.some((d) => dayData(d));
  if (!DEMO) $('status').textContent = any ? '' : 'Nothing counted in this period yet.';
  renderProblems(days);
  renderFeedback();

  // tiles
  const today = iso(Date.now()), week = isoWeek(today), month = today.slice(0, 7);
  const allD = allDays().map(([d]) => d);
  const tile = (l, v, s = '') => `<div class="tile"><div class="l">${esc(l)}</div><div class="v">${esc(v)}</div>${s ? `<div class="s">${esc(s)}</div>` : ''}</div>`;
  const pz = sumOf(days, (x) => Object.values(x.modes || {}).reduce((a, m) => a + m.n, 0));
  $('tiles').innerHTML = tile('Devices today', fmt(num(dayData(today)?.visits)), `${fmt(num(dayData(today)?.new))} new`)
    + tile('Devices this week', fmt(allD.filter((d) => isoWeek(d) === week).reduce((a, d) => a + num(dayData(d).week), 0)), week)
    + tile('Devices this month', fmt(allD.filter((d) => d.startsWith(month)).reduce((a, d) => a + num(dayData(d).month), 0)), month)
    + tile('New devices', fmt(sumOf(days, (x) => x.new)), range ? `last ${range} days` : 'all time')
    + tile('Puzzles and games', fmt(pz), range ? `last ${range} days` : 'all time');

  // visitors per day
  const vs = [{ label: 'Returning', color: s1 }, { label: 'New', color: s2 }];
  const vrows = days.map((d) => { const x = dayData(d) || {}; const nw = num(x.new), ret = Math.max(0, num(x.visits) - nw);
    return { label: short(d), values: [ret, nw], tip: `<b>${esc(d)}</b><br>${fmt(ret + nw)} devices: ${fmt(ret)} returning, ${fmt(nw)} new` }; });
  const cv = $('c-visits');
  cv.innerHTML = '<h2>Devices per day</h2><p class="sub">Each device counts once a day, the first time it opens the app.</p>'
    + legend(vs) + columns({ series: vs, rows: vrows, width: widthOf(cv), title: 'Devices per day, new and returning' })
    + table(['Day', 'Devices', 'Returning', 'New'], days.slice().reverse().map((d) => { const x = dayData(d) || {}; return [d, num(x.visits), Math.max(0, num(x.visits) - num(x.new)), num(x.new)]; }));
  hover(cv, cv.querySelector('svg'), vrows.map((r) => r.tip));

  // unique devices per week / month
  const cu = $('c-unique'), per = cu.dataset.per || 'week';
  const keys = [...new Set(days.map((d) => (per === 'week' ? isoWeek(d) : d.slice(0, 7))))];
  const urows = keys.map((k) => { const v = days.filter((d) => (per === 'week' ? isoWeek(d) : d.slice(0, 7)) === k).reduce((a, d) => a + num(dayData(d)?.[per]), 0);
    return { label: per === 'week' ? k.slice(5) : k, values: [v], tip: `<b>${esc(k)}</b><br>${fmt(v)} different devices` }; });
  cu.innerHTML = `<h2>Different devices per ${per}</h2><div class="row"><p class="sub" style="margin:0;flex:1 1 260px">Each device once per ${per}, without any ID: it says when it's its first day of the ${per}. The first and last ${per} may be partly outside the period.</p>`
    + `<div class="seg" role="group" aria-label="Per week or month"><button type="button" data-per="week" aria-pressed="${per === 'week'}">Per week</button><button type="button" data-per="month" aria-pressed="${per === 'month'}">Per month</button></div></div>`
    + columns({ series: [{ label: 'Devices', color: s1 }], rows: urows, width: widthOf(cu), title: `Different devices per ${per}` })
    + table([per === 'week' ? 'Week' : 'Month', 'Devices'], urows.slice().reverse().map((r, i) => [keys[keys.length - 1 - i], r.values[0]]));
  cu.querySelectorAll('[data-per]').forEach((b) => { b.onclick = () => { cu.dataset.per = b.dataset.per; render(); }; });
  hover(cu, cu.querySelector('svg'), urows.map((r) => r.tip));

  // puzzles and games per mode
  const modes = {};
  for (const d of days) for (const [m, x] of Object.entries(dayData(d)?.modes || {})) {
    const t = (modes[m] ||= { dev: 0, n: 0, ok: 0, b: {} });
    t.dev += num(x.dev); t.n += num(x.n); t.ok += num(x.ok);
    for (const [band, [n, ok]] of Object.entries(x.b || {})) { const c = (t.b[band] ||= [0, 0]); c[0] += n; c[1] += ok; }
  }
  const mlist = Object.keys(MODE_NAMES).filter((m) => modes[m]?.n).sort((a, b) => modes[b].n - modes[a].n);
  const cm = $('c-modes');
  const mrows = mlist.map((m) => ({ label: MODE_NAMES[m], value: modes[m].n,
    tip: `<b>${esc(MODE_NAMES[m])}</b><br>${fmt(modes[m].n)} played, ${pct(modes[m].ok, modes[m].n)} ${m === 'maia' ? 'won' : m === 'drills' ? 'finished' : 'solved'}<br>${fmt(modes[m].dev)} device-days` }));
  cm.innerHTML = '<h2>Puzzles and games per mode</h2><p class="sub">Puzzles (or games, memorisation runs and drills) played in the period.</p>'
    + (mrows.length ? hbars(mrows, s1, 'Puzzles and games per mode', widthOf(cm)) : '<p class="empty">Nothing played in this period.</p>')
    + table(['Mode', 'Played', 'Solved / won', 'Device-days'], mlist.map((m) => [MODE_NAMES[m], modes[m].n, pct(modes[m].ok, modes[m].n), modes[m].dev]));
  if (mrows.length) hover(cm, cm.querySelector('svg'), mrows.map((r) => r.tip));

  // the ratings of the puzzles played
  const cr = $('c-ratings');
  const rated = mlist.filter((m) => Object.keys(modes[m].b).length);
  const opts = ['all', ...rated];
  let pick = cr.dataset.mode || 'all';
  if (!opts.includes(pick)) pick = 'all';
  const bands = {};
  for (const m of pick === 'all' ? rated.filter((x) => x !== 'maia') : [pick]) for (const [b, [n, ok]] of Object.entries(modes[m].b)) { const c = (bands[b] ||= [0, 0]); c[0] += n; c[1] += ok; }
  const bkeys = Object.keys(bands).map(Number).sort((a, b) => a - b);
  const full = bkeys.length ? Array.from({ length: (bkeys.at(-1) - bkeys[0]) / 100 + 1 }, (_, i) => bkeys[0] + i * 100) : [];
  const rs = [{ label: 'Solved', color: s1 }, { label: 'Not solved', color: s2 }];
  const rrows = full.map((b) => { const [n, ok] = bands[b] || [0, 0];
    return { label: String(b), values: [ok, n - ok], tip: `<b>${b}–${b + 99}</b><br>${fmt(n)} played, ${pct(ok, n)} ${pick === 'maia' ? 'won' : 'solved'}` }; });
  cr.innerHTML = `<h2>Ratings of the puzzles played</h2><div class="row"><p class="sub" style="margin:0;flex:1 1 260px">Per 100 points${pick === 'maia' ? ': Maia\'s rating in games' : ''}.</p>`
    + `<select id="r-mode" aria-label="Mode">${opts.map((m) => `<option value="${m}"${m === pick ? ' selected' : ''}>${m === 'all' ? 'All puzzle modes' : esc(MODE_NAMES[m])}</option>`).join('')}</select></div>`
    + (rrows.length ? legend(pick === 'maia' ? [{ label: 'Won', color: s1 }, { label: 'Not won', color: s2 }] : rs)
      + columns({ series: rs, rows: rrows, width: widthOf(cr), title: 'Puzzles played per rating band' }) : '<p class="empty">No rated puzzles in this period.</p>')
    + table(['Rating', 'Played', pick === 'maia' ? 'Won' : 'Solved'], full.map((b) => [`${b}–${b + 99}`, (bands[b] || [0])[0], pct((bands[b] || [0, 0])[1], (bands[b] || [0])[0])]));
  $('r-mode').onchange = (e) => { cr.dataset.mode = e.target.value; render(); };
  if (rrows.length) hover(cr, cr.querySelector('svg'), rrows.map((r) => r.tip));

  // devices
  const visits = sumOf(days, (x) => x.visits), cd = $('c-devices');
  const drows = [
    ['Phone', (x) => x.dev?.phone], ['Tablet', (x) => x.dev?.tablet], ['Computer', (x) => x.dev?.computer],
    ['Installed app', (x) => x.app?.installed], ['In the browser', (x) => x.app?.browser], ['Lichess sync on', (x) => x.sync], ['Beta version', (x) => x.beta],
  ].map(([label, f]) => { const v = sumOf(days, f); return { label, value: v, shown: pct(v, visits), tip: `<b>${esc(label)}</b><br>${fmt(v)} of ${fmt(visits)} device-days (${pct(v, visits)})` }; });
  cd.innerHTML = '<h2>Devices</h2><p class="sub">Share of the device-days in the period.</p>'
    + (visits ? hbars(drows, s1, 'Devices', widthOf(cd)) : '<p class="empty">No visits in this period.</p>')
    + table(['', 'Device-days', 'Share'], drows.map((r) => [r.label, r.value, r.shown]));
  if (visits) hover(cd, cd.querySelector('svg'), drows.map((r) => r.tip));

  // where new visitors came from
  const from = {};
  for (const d of days) for (const [k, v] of Object.entries(dayData(d)?.from || {})) from[k] = (from[k] || 0) + v;
  const newN = sumOf(days, (x) => x.new), named = Object.values(from).reduce((a, b) => a + b, 0);
  const frows = Object.entries(from).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => ({ label: k, value: v, tip: `<b>${esc(k)}</b><br>${fmt(v)} new devices` }));
  if (newN > named) frows.push({ label: 'Direct or unknown', value: newN - named, tip: '<b>Direct or unknown</b><br>typed the address, a bookmark, an app, or a site that doesn\'t say' });
  const cf = $('c-from');
  cf.innerHTML = '<h2>Where new devices came from</h2><p class="sub">The website a new device came from (the domain only).</p>'
    + (frows.length ? hbars(frows, s1, 'Where new devices came from', widthOf(cf)) : '<p class="empty">No new devices in this period.</p>')
    + table(['Website', 'New devices'], Object.entries(from).sort((a, b) => b[1] - a[1]).concat(newN > named ? [['Direct or unknown', newN - named]] : []));
  if (frows.length) hover(cf, cf.querySelector('svg'), frows.map((r) => r.tip));
}

// ------------------------------------------------- problems and feedback --
const MAILTO_SUBJECT = 'Re: your visuallychess feedback';
const mailto = (a) => `mailto:${encodeURIComponent(a).replace(/%40/g, '@')}?subject=${encodeURIComponent(MAILTO_SUBJECT)}`;
const when = (at) => { const d = new Date(at); return Number.isNaN(+d) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const OLD_FN = '<p class="muted">The sync function doesn\'t send these yet: upload the newest zip (scaleway-setup.md).</p>';
function renderProblems(days) {
  const c = $('c-problems');
  // modes running low in the period: { "mode band": { mode, band, n, last } }
  const lows = {};
  for (const d of days) for (const [m, bands] of Object.entries(dayData(d)?.lows || {})) for (const [b, n] of Object.entries(bands || {})) {
    const x = (lows[`${m} ${b}`] ||= { mode: m, band: Number(b), n: 0, last: d });
    x.n += num(n); x.last = d;
  }
  const lowRows = Object.values(lows).filter((x) => x.n > 0).sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : b.n - a.n));
  const errs = (ERRORS || []).slice().sort((a, b) => (a.day < b.day ? 1 : -1));
  let h = '<h2>Problems</h2><p class="sub">What the daily email warns about: errors in the sync function (last 30 days) and modes where devices ran out of new puzzles near their rating with every part downloaded (in the period).</p>';
  if (!errs.length && !lowRows.length) h += `<p class="ok">No errors${ERRORS ? '' : ' counted'} and no mode running low.</p>`;
  if (errs.length) {
    h += `<h3>Function errors</h3><table><thead><tr><th>Day</th><th>Failed requests</th><th class="what" style="text-align:left">What</th></tr></thead><tbody>${errs.map((e) => {
      const kinds = Object.entries(e.kinds || {}).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${esc(k)} (${fmt(n)}×)`).join('<br>');
      return `<tr><td>${esc(e.day)}</td><td>${fmt(num(e.n))}</td><td class="what">${kinds}</td></tr>`; }).join('')}</tbody></table>`;
  }
  if (lowRows.length) {
    h += `<h3>Running low on puzzles</h3><table><thead><tr><th>Mode</th><th>Rating</th><th>Device reports</th><th>Last</th></tr></thead><tbody>${lowRows.map((x) =>
      `<tr><td>${esc(MODE_NAMES[x.mode] || x.mode)}</td><td>${x.band}–${x.band + 99}</td><td>${fmt(x.n)}</td><td>${esc(x.last)}</td></tr>`).join('')}</tbody></table>`;
  }
  if (!ERRORS && !DEMO) h += OLD_FN;
  c.className = 'card probs';
  c.innerHTML = h;
}
function renderFeedback() {
  const c = $('c-feedback'), all = FEEDBACK || [], shown = c.dataset.all ? all : all.slice(0, 10);
  let h = `<h2>Feedback${all.length ? ` (${fmt(all.length)})` : ''}</h2><p class="sub">From Home → Send feedback, the last 90 days, newest first. Messages are deleted after 12 months. Times are this computer's.</p>`;
  if (!FEEDBACK && !DEMO) h += OLD_FN;
  else if (!all.length) h += '<p class="empty">No feedback in the last 90 days.</p>';
  h += shown.map((x) => `<div class="fb"><div class="meta">${esc(when(x.at))} · ${x.email ? `<a href="${esc(mailto(x.email))}">${esc(x.email)}</a>` : 'no email address given'}${x.build ? ` · app ${esc(x.build)}` : ''}</div>`
    + `<div class="msg">${esc(x.message)}</div></div>`).join('');
  if (all.length > shown.length) h += `<p><button type="button" class="plain" id="fb-all">Show all ${fmt(all.length)}</button></p>`;
  c.innerHTML = h;
  const more = $('fb-all');
  if (more) more.onclick = () => { c.dataset.all = '1'; renderFeedback(); };
}

// ------------------------------------------------------------------- CSV --
function csv() {
  const modes = Object.keys(MODE_NAMES);
  const head = ['day', 'devices', 'new', 'first_this_week', 'first_this_month', 'phone', 'tablet', 'computer', 'installed', 'browser', 'sync', 'beta',
    ...modes.flatMap((m) => [`${m}_played`, `${m}_solved`, `${m}_devices`])];
  const lines = [head.join(',')];
  for (const d of period()) {
    const x = dayData(d) || {};
    lines.push([d, ...[x.visits, x.new, x.week, x.month, x.dev?.phone, x.dev?.tablet, x.dev?.computer, x.app?.installed, x.app?.browser, x.sync, x.beta,
      ...modes.flatMap((m) => [x.modes?.[m]?.n, x.modes?.[m]?.ok, x.modes?.[m]?.dev])].map(num)].join(','));
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' })),
    download: `visuallychess-usage-${iso(Date.now())}.csv` });
  document.body.append(a); a.click(); a.remove();
}

// ---------------------------------------------------------- sample data --
// Made-up numbers to look at the page before there are real ones: statistics.html#demo, or a copy of the page
// whose <script> has data-demo (the claude.ai sample). Never mixed with real numbers.
const DEMO = (() => { try { return location.hash === '#demo' || document.currentScript?.dataset.demo != null; } catch { return false; } })();
function sampleMonths() {
  let seed = 20261217;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const out = {}, sites = ['reddit.com', 'lichess.org', 'chess.com', 'duckduckgo.com', 'perpetualchesspod.com', 'google.com'];
  for (let i = 120; i >= 0; i--) {
    const d = iso(Date.now() - i * 864e5), grow = 1 + (120 - i) / 25, wk = new Date(`${d}T00:00:00Z`).getUTCDay();
    const visits = Math.round(grow * (4 + 6 * rnd()) * (wk === 0 || wk === 6 ? 1.4 : 1)), nw = Math.round(visits * (0.15 + 0.25 * rnd()));
    const from = {};
    for (let k = 0; k < nw; k++) if (rnd() < 0.6) { const s = sites[Math.floor(rnd() ** 1.6 * sites.length)]; from[s] = (from[s] || 0) + 1; }
    const modes = {};
    for (const [m, w, mid] of [['tactics', 9, 1550], ['blind', 6, 1450], ['opening', 3, 1600], ['storm', 4, 1300], ['streak', 2, 1400], ['endgame', 1.5, 1700], ['maia', 0.8, 1500], ['memo', 0.5, 0], ['drills', 1.2, 0]]) {
      const n = Math.round(visits * w * (0.4 + rnd()));
      if (!n) continue;
      const b = {};
      let ok = 0;
      for (let k = 0; mid && k < n; k++) {
        const r = Math.round((mid + (rnd() + rnd() + rnd() - 1.5) * 500) / 100) * 100, s = rnd() < 0.85 - (r - mid) / 1500 ? 1 : 0;
        const c = (b[r] ||= [0, 0]); c[0]++; c[1] += s; ok += s;
      }
      if (!mid) ok = Math.round(n * 0.7);
      modes[m] = { dev: Math.max(1, Math.round(visits * w / 12)), n, ok, b };
    }
    const phone = Math.round(visits * (0.4 + 0.2 * rnd())), tablet = Math.round(visits * 0.08 * rnd());
    (out[d.slice(0, 7)] ||= { v: 1, days: {} }).days[d] = { visits, new: nw, week: Math.round(visits * (wk === 1 ? 0.7 : 0.25)), month: Math.round(visits * (d.endsWith('-01') ? 0.8 : 0.08)),
      dev: { phone, tablet, computer: Math.max(0, visits - phone - tablet) }, app: { installed: Math.round(visits * 0.2), browser: visits - Math.round(visits * 0.2) },
      sync: Math.round(visits * 0.15), beta: Math.round(visits * 0.03 * rnd()), from, modes };
    if (i === 3 || i === 11) out[d.slice(0, 7)].days[d].lows = { storm: { 2400: i === 3 ? 2 : 1 } };
    if (i === 6) out[d.slice(0, 7)].days[d].lows = { blind: { 1900: 1 } };
  }
  return out;
}
const sampleFeedback = () => [
  [0.2, 'The storm timer feels too fast on my phone. Could there be a slower version for beginners?', 'anna@example.org', '2026.12.18.2'],
  [1.4, 'Love the blind tactics! Would be great to see the board for one second after a wrong move.', '', '2026.12.18.2'],
  [3.1, 'Small bug: on my iPad the move box is hidden behind the keyboard in landscape.', 'tom@example.net', '2026.12.18 beta'],
  [9.6, 'Thank you for making this. Memorisation of the Opera game helped me a lot.', '', '2026.12.17.3'],
].map(([daysAgo, message, email, build]) => ({ at: new Date(Date.now() - daysAgo * 864e5).toISOString(), message, email, build }));
const sampleErrors = () => [{ day: iso(Date.now() - 2 * 864e5), n: 3, kinds: { 'sync: storage PUT 503 SlowDown': 2, 'feedback: storage GET 500 InternalError': 1 } }];

// ------------------------------------------------------------------ load --
async function load(key) {
  const res = await fetch(SYNC_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ op: 'stats', key }) });
  const j = await res.json().catch(() => ({}));
  if (res.status === 403) throw Object.assign(new Error('That key is not right.'), { key: true });
  if (res.status === 503) throw new Error('The sync function has no STATS_KEY yet (Scaleway → the function → Secrets).');
  if (res.status === 429) throw new Error('Too many wrong keys: try again in an hour.');
  if (!res.ok) throw new Error(`The sync function answered ${res.status}${j.detail ? `: ${j.detail}` : ''}.`);
  return j;
}
async function open(key) {
  $('login-msg').textContent = 'Loading…';
  try {
    const j = await load(key);
    MONTHS = j.months || {};
    FEEDBACK = Array.isArray(j.feedback) ? j.feedback : null;
    ERRORS = Array.isArray(j.errors) ? j.errors : null;
    ls.set(KEY, key);
    $('login').hidden = true; $('app').hidden = false;
    render();
  } catch (e) {
    if (e.key) ls.set(KEY, null);
    $('login').hidden = false; $('app').hidden = true;
    $('login-msg').innerHTML = `<span class="err">${esc(e.message === 'Failed to fetch' ? 'No connection to the sync function.' : e.message)}</span>`;
  }
}

function init() {
  if (DEMO) {
    MONTHS = sampleMonths(); FEEDBACK = sampleFeedback(); ERRORS = sampleErrors();
    $('app').hidden = false;
    $('status').innerHTML = '<b>Sample numbers, made up</b> to show what the page looks like. The real page asks for your stats key.';
    for (const id of ['reload', 'forget']) $(id).hidden = true;
    $('nocount').closest('label').style.display = 'none';
  }
  $('range').querySelectorAll('button').forEach((b) => { b.onclick = () => {
    range = Number(b.dataset.days);
    $('range').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    render();
  }; });
  $('csv').onclick = csv;
  if (DEMO) { render(); return; }
  if (!SYNC_URL) { $('login').hidden = false; $('login-msg').textContent = 'This build has no sync function address.'; return; }
  $('login-form').onsubmit = (e) => { e.preventDefault(); const k = $('key').value.trim(); if (k) open(k); };
  $('reload').onclick = () => open(ls.get(KEY));
  $('forget').onclick = () => { ls.set(KEY, null); location.reload(); };
  $('nocount').checked = !!ls.get(KEY_OFF);
  $('nocount').onchange = (e) => ls.set(KEY_OFF, e.target.checked ? '1' : null);
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (!$('app').hidden) render(); });
  let lastW = innerWidth, timer = 0;
  addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(() => { if (innerWidth !== lastW && !$('app').hidden) { lastW = innerWidth; render(); } }, 150); });
  const k = ls.get(KEY);
  if (k) open(k); else $('login').hidden = false;
}
init();
window.__stats = { get months() { return MONTHS; }, get feedback() { return FEEDBACK; }, get errors() { return ERRORS; }, render, period };
