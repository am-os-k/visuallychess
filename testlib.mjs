// Test helper: answer the page's requests to Lichess/tablebase from Node (which can use
// the workspace proxy), so browser tests run against real data.
export async function relayRemote(page, hosts = ['lichess.org', 'tablebase.lichess.ovh', 'api.chess.com']) {
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    const u = new URL(req.url());
    if (!hosts.includes(u.hostname)) return req.continue();
    try {
      const res = await fetch(req.url(), { method: req.method(), body: req.postData(),
        headers: { Accept: req.headers().accept || '*/*', 'User-Agent': 'Mozilla/5.0 BlindTacticsTest' } });
      const body = Buffer.from(await res.arrayBuffer());
      await req.respond({ status: res.status, body, headers: { 'access-control-allow-origin': '*',
        'content-type': res.headers.get('content-type') || 'application/octet-stream' } });
    } catch (e) { console.log('relay failed', req.url(), e.message); req.abort(); }
  });
}

// Tests of the parked game import / bullet-game scan need a Lichess account that has games.
// No account is written into the code: run them as  LICHESS_USER=<username> node test3.mjs
export function lichessUser() {
  const u = process.env.LICHESS_USER;
  if (!u) { console.log('This test needs a Lichess username with games: LICHESS_USER=<username> node <test>'); process.exit(1); }
  return u;
}
