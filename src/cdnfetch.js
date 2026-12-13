// Downloading the engines' files (src/cdn.js): the CDN's copy when it arrives and has the right sha256,
// otherwise nothing, and the caller takes the copy on this host. Used by the page (Stockfish) and by
// maia-worker.js (Maia).

const STALL_MS = 15000;   // a CDN that sends nothing for this long is given up for the own copy

/** All of a file's bytes; onBytes(n) after each piece (for a progress bar). stall = ms without a
 *  byte after which the download is given up. */
export async function fetchBytes(url, onBytes = () => {}, { init, stall } = {}) {
  const ctl = stall && typeof AbortController === 'function' ? new AbortController() : null;
  let timer = 0;
  const arm = () => { if (ctl) { clearTimeout(timer); timer = setTimeout(() => ctl.abort(), stall); } };
  arm();
  try {
    const res = await fetch(url, { ...init, ...(ctl ? { signal: ctl.signal } : {}) });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    if (!res.body || !res.body.getReader) { const b = new Uint8Array(await res.arrayBuffer()); onBytes(b.length); return b; }
    const reader = res.body.getReader(), parts = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      arm();
      parts.push(value); n += value.length; onBytes(value.length);
    }
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  } finally { clearTimeout(timer); }
}

export async function sha256(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));   // only on https (and localhost)
  return Array.from(d, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** The CDN's copy of f = { cdn, sha256 } if it arrives whole and right, else null. Progress that
 *  turns out wasted is taken back (onBytes(-n)). */
export async function fromCdn(f, onBytes = () => {}) {
  if (!f || !f.cdn) return null;
  let got = 0;
  try {
    const b = await fetchBytes(f.cdn, (k) => { got += k; onBytes(k); },
      { stall: STALL_MS, init: { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' } });
    if (await sha256(b) === f.sha256) return b;
  } catch { /* CDN blocked, offline or stalled */ }
  if (got) onBytes(-got);
  return null;
}
