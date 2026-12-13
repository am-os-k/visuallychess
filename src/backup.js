// Backups in the browser: this device's id, saving and opening backup files, and the reminder.
// The merging itself lives in progress-model.js. A file is the only "transport" today; a sync
// server later would be a second one (send a backup, receive one, merge), see README.
import { APP_ID, newId, resultsSince } from './progress-model.js';

export const KEY_META = 'bt.v1.meta';   // also tells a first visit (main.js)
const DAY = 86400e3;

export function deviceLabel() {
  const ua = navigator.userAgent;
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const os = /iPhone/.test(ua) ? 'iPhone' : ipad ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows' : /Linux|CrOS/.test(ua) ? 'Linux' : 'Device';
  const browser = /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Edg/.test(ua) ? 'Edge' : navigator.brave ? 'Brave'
    : /Chrome|CriOS|Chromium/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'browser';
  const app = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;
  return app ? `${os} app (${browser})` : `${os} ${browser}`;
}

/** Per-browser bookkeeping (not part of the progress): device id, last backup, settings time. */
export function loadMeta() {
  let m = null;
  try { m = JSON.parse(localStorage.getItem(KEY_META)); } catch { /* storage off */ }
  if (!m || typeof m !== 'object') m = {};
  if (!m.device?.id) m.device = { id: newId(), created: Date.now() };
  m.device.label = deviceLabel();
  m.backup ||= null;
  m.settingsAt ||= 0;
  saveMeta(m);
  return m;
}
export function saveMeta(m) { try { localStorage.setItem(KEY_META, JSON.stringify(m)); } catch { /* storage off */ } }

export function backupFileName(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${APP_ID}-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}

const asFile = (text, name) => new File([text], name, { type: 'application/json' });
/** Can this browser hand a file to the system share sheet (AirDrop, Save to Files, mail…)? */
export function canShareFile() {
  try { return !!navigator.canShare?.({ files: [asFile('{}', 'x.json')] }); } catch { return false; }
}
/** Phones and tablets: the share sheet is the reliable way to keep a file (downloads in home-screen apps are not). */
export const shareFirst = () => canShareFile() && !!window.matchMedia?.('(pointer: coarse)').matches;

export function downloadFile(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener'; a.hidden = true;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}
/** Resolves true when shared, false when the person closed the share sheet. */
export async function shareFile(text, name) {
  try { await navigator.share({ files: [asFile(text, name)], title: name }); return true; }
  catch (e) { if (e?.name === 'AbortError') return false; throw e; }
}

/** Ask the browser not to clear this site's storage when space runs low or after inactivity. */
export async function keepStorage() {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    if (/Firefox|FxiOS/.test(navigator.userAgent)) return false;   // Firefox would show a prompt for this
    return await navigator.storage.persist();
  } catch { return null; }
}

export const REMIND_EVERY = 30 * DAY;   // about once a month
/**
 * How many results aren't in a backup yet, and whether to remind about it: at most about once a
 * month, and only when there is something new. With no backup yet, the month counts from the
 * first result. "Not now" (meta.snoozeUntil) also waits a month.
 */
export function backupStatus(progress, meta, now = Date.now()) {
  const last = meta.backup?.at || 0;
  const unsaved = resultsSince(progress, last);
  let since = last;
  if (!since) for (const l of [progress.attempts, progress.endgames, progress.maia?.games || []]) for (const x of l) since = since ? Math.min(since, x.t) : x.t;
  const snoozed = (meta.snoozeUntil || 0) > now;
  const remind = !snoozed && unsaved > 0 && now - since > REMIND_EVERY;
  return { last, unsaved, remind };
}

export function ago(t, now = Date.now()) {
  if (!t) return 'never';
  const d = Math.floor((now - t) / DAY);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 30) return `${d} days ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
