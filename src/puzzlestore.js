// Puzzles in parts (December 2026). The puzzle file is split into a starter set and, per pool, a few
// parts (tools/split_puzzles.mjs; pools: vs/vl visualisation tactics with 1–10 / 11–20 hidden plies,
// os/ol opening games of 5–10 / 11–20 plies). A puzzle page first loads the small index (it comes with
// the app), the starter set and the parts this device fetched before; main.js asks for the next part
// of a pool when you run low on fresh puzzles near your rating (refill), and the installed app keeps a
// part ahead. Every file is kept in the offline copy (the cache sw.js keeps across deploys), so each
// downloads once, and files never change: new puzzles come as new parts, removed ones are listed in
// the index.
//
// Rare themes are all in part 1 of their pool, so they are over-represented until the whole pool is
// in. weight(p) = (puzzles of that pool and kind, rare or not, in the whole pool) / (of them loaded)
// gives each puzzle its real share: main.js picks puzzles and estimates counts with it.
//
// The blind modes have pools of their own (December 2026): bt Blind tactics, br Blind storm and streak.
// Their puzzles are in no other pool, their files say which pool they are (data.pool), and they have
// no starter share: a blind page loads part 1 of its pool first (open). No rare themes in them.
const KEY = 'bt.v1.parts';   // { pool: number of its parts this device has fetched }
export const MAIN = ['vs', 'vl', 'os', 'ol'], BLIND = ['bt', 'br'];
export const POOLS = [...MAIN, ...BLIND];
/** The pools a puzzle is in: a visualisation pool, an opening pool, or both (as in split_puzzles.mjs). */
export function poolsOf(p) {
  const out = [];
  if (p.hlen > 0) out.push(p.hlen <= 10 ? 'vs' : 'vl');
  if (p.oc > 0) out.push(p.ply <= 10 ? 'os' : 'ol');
  return out;
}

/** A JSON file named by its content (puzzle parts, the endgame trainer's parts): from the offline copy
 *  if it is there, else downloaded and put there (only where the offline copy may run: offlineOk). */
export async function fetchKept(url, { offlineOk, cacheName }) {
  let store = null, res = null;
  if (offlineOk) { try { store = await caches.open(cacheName); res = await store.match(url); } catch { store = null; } }
  const kept = !!res;
  if (!res) { res = await fetch(url); if (!res.ok) throw new Error(`HTTP ${res.status}`); }
  const text = await res.text();
  if (store && !kept) store.put(url, new Response(text, { headers: { 'Content-Type': 'application/json' } })).catch(() => {});
  return JSON.parse(text);
}

export function createStore({ indexUrl, decode, offlineOk, cacheName, say = () => {} }) {
  let index = null, indexLoading = null;
  const list = [], byId = new Map(), files = new Set(), loading = new Map();
  const cnt = Object.fromEntries(POOLS.map((p) => [p, { n: 0, r: 0 }]));
  let removed = new Set(), rare = new Set();
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const want = read();
  const remember = () => { try { localStorage.setItem(KEY, JSON.stringify(want)); } catch { /* storage off */ } };

  async function getIndex() {
    if (index) return index;
    indexLoading ||= fetch(indexUrl).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((x) => { index = x; removed = new Set(x.removed); rare = new Set(x.rare); return x; }, (e) => { indexLoading = null; throw e; });
    return indexLoading;
  }
  const getFile = (f) => fetchKept(`puzzles/${f}`, { offlineOk, cacheName });
  function add(data) {
    let n = 0;
    const own = BLIND.includes(data.pool) ? data.pool : null;
    for (const p of decode(data)) {
      if (byId.has(p.id) || removed.has(p.id)) continue;
      p.pools = own ? [own] : poolsOf(p);
      p.rare = !own && p.themes.some((t) => rare.has(t));
      byId.set(p.id, p); list.push(p); n++;
      for (const x of p.pools) cnt[x][p.rare ? 'r' : 'n']++;
    }
    return n;
  }
  /** Load files (in parallel; each once); resolves with how many new puzzles came in. */
  async function load(names, msg) {
    const todo = names.filter((f) => !files.has(f));
    if (!todo.length) return 0;
    let done = 0;
    if (msg) say(msg);
    const got = await Promise.all(todo.map((f) => {
      if (!loading.has(f)) loading.set(f, getFile(f).finally(() => loading.delete(f)));
      return loading.get(f).then((d) => { done++; if (msg && todo.length > 1) say(`${msg} ${done}/${todo.length}`); return [f, d]; });
    }));
    let n = 0;
    for (const [f, d] of got) if (!files.has(f)) { files.add(f); n += add(d); }
    return n;
  }
  const parts = (pool) => index?.pools[pool]?.parts || [];
  // the parts of a pool to load: the first `want` ones, plus eager ones (puzzles everyone gets) of a pool
  // in use (os is always in use: it is in the starter set)
  const wanted = (pool, all) => parts(pool).filter((x, i) => all || i < (want[pool] || 0) || (x.eager && (pool === 'os' || want[pool] > 0)));

  return {
    list,
    byId,
    /** Index, starter set and the parts of the visualisation and opening pools this device had
     *  (all = every part of every pool, the blind ones too: tests). */
    async start({ all = false } = {}) {
      const ix = await getIndex();
      await load([ix.starter.f, ...(all ? POOLS : MAIN).flatMap((p) => wanted(p, all).map((x) => x.f))], 'Loading puzzles…');
      return list;
    },
    /** A blind pool: the parts this device had, or its first part (all = every part: tests). */
    async open(pool, { all = false } = {}) {
      await getIndex();
      await load(wanted(pool, all).map((x) => x.f), 'Loading puzzles…');
      if (!this.loaded(pool) && parts(pool).length) await this.more(pool);
      return list;
    },
    /** Every part of the visualisation and opening pools (old results: upgradeWithPuzzles). */
    async loadAll() {
      const ix = await getIndex();
      await load([ix.starter.f, ...MAIN.flatMap((p) => parts(p).map((x) => x.f))], 'Loading all puzzles…');
      for (const p of MAIN) want[p] = parts(p).length;
      remember();
    },
    get allLoaded() { return !!index && MAIN.every((p) => this.complete(p)); },
    /** Every part of this pool is in. */
    complete(pool) { return !!index && parts(pool).every((x) => files.has(x.f)); },
    /** Parts of this pool still to load. */
    left(pool) { return parts(pool).filter((x) => !files.has(x.f)).length; },
    loaded(pool) { return parts(pool).filter((x) => files.has(x.f)).length; },
    busy: () => loading.size > 0,
    /** The kinds of puzzles this device downloaded before ('main', 'bt', 'br': the offline copy has a
     *  file of theirs, or it remembers parts of their pools), e.g. for the endgame trainer, which uses
     *  every batch at hand. */
    async usedKinds() {
      const ix = await getIndex();
      let kept = new Set();
      if (offlineOk) {
        try { kept = new Set((await (await caches.open(cacheName)).keys()).map((r) => new URL(r.url).pathname.split('/').pop())); } catch { /* no offline copy */ }
      }
      const used = (pools, starter) => (starter && kept.has(starter)) || pools.some((p) => (want[p] || 0) > 0 || parts(p).some((x) => kept.has(x.f)));
      return [used(MAIN, ix.starter.f) && 'main', used(['bt']) && 'bt', used(['br']) && 'br'].filter(Boolean);
    },
    /** The files loaded (starter set and parts), e.g. for the endgame trainer's notes. */
    loadedFiles: () => [...files],
    /** The next part of a pool; resolves with the number of new puzzles (0: none left). */
    async more(pool) {
      await getIndex();
      const next = parts(pool).find((x) => !files.has(x.f));
      if (!next) return 0;
      const n = await load([next.f], BLIND.includes(pool) && !this.loaded(pool) ? 'Loading puzzles…' : undefined);
      want[pool] = Math.max(want[pool] || 0, parts(pool).indexOf(next) + 1);
      // a pool now in use also gets its eager parts
      await load(parts(pool).filter((x) => x.eager).map((x) => x.f));
      remember();
      return n;
    },
    /** About how many puzzles like these (loaded ones, e.g. those near your rating with your settings)
     *  the next part of a pool would add: what their weights say is still missing, spread over the
     *  parts left (rare themes: all in part 1). */
    gain(pool, arr) {
      const left = this.left(pool);
      if (!left) return 0;
      let addR = 0, addN = 0;
      for (const p of arr) {
        if (!p.pools.includes(pool)) continue;
        const w = this.weight(p, pool) - 1;
        if (p.rare) addR += w; else addN += w;
      }
      const nextIsFirst = !files.has(parts(pool)[0].f);
      return (nextIsFirst ? addR : addR / left) + addN / left;
    },
    /** How much a puzzle counts for in a pool (default: its first): its share in the whole pool over
     *  its share in what is loaded. */
    weight(p, pool = p.pools[0]) {
      if (!index || !pool || this.complete(pool)) return 1;
      const t = index.pools[pool], k = p.rare ? 'r' : 'n';
      const total = p.rare ? t.r : t.n - t.r, have = cnt[pool][k];
      return have && total > have ? total / have : 1;
    },
  };
}
