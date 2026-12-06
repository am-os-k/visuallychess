// Address of the sync function (sync/handler.js) on Scaleway, e.g.
// "https://visuallychessxxxx-sync.functions.fnc.fr-par.scw.cloud". Empty: sync isn't set up yet
// and the app says so. build.mjs puts it into the app and into the Content-Security-Policy
// (VC_SYNC_URL in the environment overrides it, for tests).
export const SYNC_URL = 'https://visuallychessran8pg5t-sync.functions.fnc.fr-par.scw.cloud/';
