// A tiny client for Scaleway Object Storage (S3-compatible): get, put and delete one object, and
// list keys by prefix, signed with AWS Signature Version 4. No dependencies, so the sync function
// stays one small file.
import { createHash, createHmac } from 'node:crypto';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
// RFC 3986 encoding per path segment, as S3 expects (slashes stay)
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encodePath = (p) => p.split('/').map(enc).join('/');
/** The canonical query string: names sorted, names and values RFC 3986 encoded (slashes too). */
export const encodeQuery = (q = {}) => Object.keys(q).sort().map((k) => `${enc(k)}=${enc(String(q[k]))}`).join('&');

/**
 * Signature V4 headers for one request. headers: extra headers to sign (e.g. content-type).
 * Returns every header to send (host is set by fetch itself and must match).
 */
export function signS3({ method, host, path, query = {}, headers = {}, body = '', region, accessKey, secretKey, date = new Date(), payloadHash }) {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const hash = payloadHash || sha256(body);
  const h = { host, 'x-amz-content-sha256': hash, 'x-amz-date': amzDate };
  for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = String(v);
  const names = Object.keys(h).sort();
  const canonical = [method, encodePath(path), encodeQuery(query), names.map((n) => `${n}:${h[n].trim().replace(/\s+/g, ' ')}\n`).join(''),
    names.join(';'), hash].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, day), region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  const out = { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` };
  delete out.host;
  return out;
}

/**
 * Bucket access. endpoint: optional, e.g. "http://localhost:9000" for tests (path style);
 * otherwise https://<bucket>.s3.<region>.scw.cloud.
 */
export function bucket({ name, region, accessKey, secretKey, endpoint = '' }) {
  const base = endpoint ? new URL(endpoint) : new URL(`https://${name}.s3.${region}.scw.cloud`);
  const prefix = endpoint ? `/${name}` : '';
  async function call(method, key, body = '', headers = {}, query = {}) {
    const path = `${prefix}/${key}`;
    const signed = signS3({ method, host: base.host, path, query, headers, body, region, accessKey, secretKey });
    const qs = encodeQuery(query);
    return fetch(new URL(encodePath(path) + (qs ? `?${qs}` : ''), base), { method, headers: signed, body: method === 'PUT' ? body : undefined });
  }
  // the S3 error code (e.g. NoSuchBucket, AccessDenied, SignatureDoesNotMatch) says what to fix
  const fail = async (what, res) => {
    const code = /<Code>([^<]+)<\/Code>/.exec(await res.text().catch(() => ''))?.[1] || '';
    return new Error(`storage ${what} ${res.status}${code ? ` ${code}` : ''}`);
  };
  return {
    async get(key) {
      const res = await call('GET', key);
      if (res.status === 404) {
        const e = await fail('GET', res);
        if (/NoSuchBucket/.test(e.message)) throw e;   // a missing object is fine, a missing bucket isn't
        return null;
      }
      if (!res.ok) throw await fail('GET', res);
      return res.text();
    },
    async put(key, text) {
      const res = await call('PUT', key, text, { 'content-type': 'application/json' });
      if (!res.ok) throw await fail('PUT', res);
    },
    async del(key) {
      const res = await call('DELETE', key);
      if (!res.ok && res.status !== 404) throw await fail('DELETE', res);
    },
    /**
     * Keys under prefix, in key order (ListObjectsV2), after startAfter if given, at most max.
     * Keys are plain here (letters, digits, - _ . / only), so no XML entities to undo.
     */
    async list(prefix, { startAfter = '', max = 1000 } = {}) {
      const keys = [];
      let token = '';
      while (keys.length < max) {
        const q = { 'list-type': 2, prefix, 'max-keys': Math.min(1000, max - keys.length) };
        if (token) q['continuation-token'] = token; else if (startAfter) q['start-after'] = startAfter;
        const res = await call('GET', '', '', {}, q);
        if (!res.ok) throw await fail('LIST', res);
        const xml = await res.text();
        for (const m of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) keys.push(m[1]);
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? (/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1] || '') : '';
        if (!token) break;
      }
      return keys.slice(0, max);
    },
  };
}
