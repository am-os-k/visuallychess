// Test doubles for the sync function: an in-memory S3 bucket that checks every request's
// signature, and a Lichess that knows which login key belongs to whom. Used by test-sync-server.mjs
// and test-sync.mjs.
import http from 'node:http';
import { signS3 } from './s3.js';

export const KEYS = { accessKey: 'SCWTESTACCESSKEY', secretKey: 'test-secret-key-0123456789', region: 'nl-ams', bucket: 'vc-test' };

export function fakeS3(port) {
  const objects = new Map();
  const log = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const u = new URL(req.url, 'http://x');
      const path = decodeURIComponent(u.pathname);
      const query = Object.fromEntries(u.searchParams);
      const signed = {};
      for (const k of ['content-type']) if (req.headers[k]) signed[k] = req.headers[k];
      const amz = req.headers['x-amz-date'] || '';
      const date = new Date(`${amz.slice(0, 4)}-${amz.slice(4, 6)}-${amz.slice(6, 8)}T${amz.slice(9, 11)}:${amz.slice(11, 13)}:${amz.slice(13, 15)}Z`);
      let ok = false;
      try {
        ok = signS3({ method: req.method, host: req.headers.host, path, query, headers: signed, body, region: KEYS.region,
          accessKey: KEYS.accessKey, secretKey: KEYS.secretKey, date }).authorization === req.headers.authorization;
      } catch { ok = false; }
      log.push({ method: req.method, path, ok, size: body.length });
      if (!ok) { res.writeHead(403); return res.end('SignatureDoesNotMatch'); }
      const key = path.replace(`/${KEYS.bucket}/`, '');
      if (req.method === 'GET' && query['list-type'] === '2') {   // ListObjectsV2, 2 keys a page to test paging
        const after = query['continuation-token'] || query['start-after'] || '';
        const all = [...objects.keys()].filter((k) => k.startsWith(query.prefix || '') && k > after).sort();
        const page = all.slice(0, Math.min(2, Number(query['max-keys']) || 1000));
        const more = all.length > page.length;
        res.writeHead(200, { 'content-type': 'application/xml' });
        return res.end(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${KEYS.bucket}</Name><KeyCount>${page.length}</KeyCount>${page.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${page.at(-1)}</NextContinuationToken>` : ''}</ListBucketResult>`);
      }
      if (req.method === 'GET') {
        if (!objects.has(key)) { res.writeHead(404); return res.end('NoSuchKey'); }
        res.writeHead(200, { 'content-type': 'application/json' }); return res.end(objects.get(key));
      }
      if (req.method === 'PUT') { objects.set(key, body); res.writeHead(200); return res.end(); }
      if (req.method === 'DELETE') { objects.delete(key); res.writeHead(204); return res.end(); }
      res.writeHead(405); res.end();
    });
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ server, objects, log, url: `http://localhost:${port}` })));
}

/** tokens: Map token → { id, username } (shared with the browser-side fake). */
export function fakeLichess(port, tokens) {
  const server = http.createServer((req, res) => {
    const t = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (req.url === '/api/account' && tokens.has(t)) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(tokens.get(t))); }
    res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"No such token"}');
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ server, url: `http://localhost:${port}` })));
}

/** Point the sync function at the fakes (call before the first request). */
export function useFakes({ s3, lichess, origins = 'http://localhost:8765' }) {
  Object.assign(process.env, { S3_BUCKET: KEYS.bucket, S3_REGION: KEYS.region, S3_ACCESS_KEY: KEYS.accessKey,
    S3_SECRET_KEY: KEYS.secretKey, S3_ENDPOINT: s3.url, LICHESS_URL: lichess.url, ALLOWED_ORIGINS: origins });
}
