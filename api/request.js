import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { authenticate } from './_utils/middleware.js';

// Outbound HTTP client: lets an authenticated user send a request
// (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS) from the Vercel server.

const ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_TIMEOUT_MS = 25000;
const MAX_REDIRECTS = 5;
const MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MB returned to the browser

// Headers the runtime manages itself; forwarding them breaks the request.
const STRIPPED_REQUEST_HEADERS = new Set([
  'host', 'content-length', 'connection', 'transfer-encoding', 'keep-alive', 'upgrade',
]);

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) ||           // link-local / cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224                              // multicast / reserved
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateIp(v6.slice(7));
  return (
    v6 === '::' || v6 === '::1' ||
    v6.startsWith('fc') || v6.startsWith('fd') || // unique local
    v6.startsWith('fe80')                         // link-local
  );
}

// Reject URLs that point at internal infrastructure (SSRF protection).
async function assertPublicUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw Object.assign(new Error('Invalid URL'), { status: 400 });
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw Object.assign(new Error('Only http and https URLs are allowed'), { status: 400 });
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host)
    ? [{ address: host }]
    : await lookup(host, { all: true }).catch(() => {
        throw Object.assign(new Error(`Could not resolve host: ${host}`), { status: 400 });
      });
  if (addresses.some(({ address }) => isPrivateIp(address))) {
    throw Object.assign(new Error('Requests to private or internal addresses are not allowed'), { status: 400 });
  }
  return url;
}

function normalizeHeaders(headers) {
  const out = {};
  const entries = Array.isArray(headers)
    ? headers.map(h => [h?.key, h?.value])
    : Object.entries(headers || {});
  for (const [key, value] of entries) {
    if (!key || typeof key !== 'string') continue;
    const name = key.trim();
    if (!name || STRIPPED_REQUEST_HEADERS.has(name.toLowerCase())) continue;
    out[name] = value == null ? '' : String(value);
  }
  return out;
}

async function readBody(response) {
  if (!response.body) return { text: '', size: 0, truncated: false };
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let truncated = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      chunks.push(value.subarray(0, value.byteLength - (size - MAX_RESPONSE_BYTES)));
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  const text = Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf8');
  return { text, size: truncated ? MAX_RESPONSE_BYTES : size, truncated };
}

const handler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const {
    method = 'GET',
    url,
    headers,
    body,
    timeout,
    followRedirects = true,
  } = req.body || {};

  const httpMethod = String(method).toUpperCase();
  if (!ALLOWED_METHODS.includes(httpMethod)) {
    return res.status(400).json({ error: `Method must be one of ${ALLOWED_METHODS.join(', ')}` });
  }
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'URL required' });
  }

  const requestHeaders = normalizeHeaders(headers);
  let requestBody;
  if (body != null && body !== '' && !['GET', 'HEAD'].includes(httpMethod)) {
    requestBody = typeof body === 'string' ? body : JSON.stringify(body);
    const hasContentType = Object.keys(requestHeaders).some(k => k.toLowerCase() === 'content-type');
    if (!hasContentType && typeof body !== 'string') {
      requestHeaders['Content-Type'] = 'application/json';
    }
  }

  const timeoutMs = Math.min(Math.max(Number(timeout) || DEFAULT_TIMEOUT_MS, 1000), MAX_TIMEOUT_MS);
  const started = Date.now();

  try {
    let currentUrl = await assertPublicUrl(url);
    let currentMethod = httpMethod;
    let currentBody = requestBody;
    let response;
    const redirects = [];

    // Follow redirects manually so every hop passes the SSRF check.
    for (let hop = 0; ; hop++) {
      response = await fetch(currentUrl, {
        method: currentMethod,
        headers: requestHeaders,
        body: currentBody,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });

      const location = response.headers.get('location');
      if (!followRedirects || !location || response.status < 300 || response.status > 399) break;
      if (hop >= MAX_REDIRECTS) {
        return res.status(502).json({ error: `Too many redirects (max ${MAX_REDIRECTS})` });
      }
      redirects.push({ status: response.status, url: currentUrl.toString() });
      currentUrl = await assertPublicUrl(new URL(location, currentUrl).toString());
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
        currentMethod = 'GET';
        currentBody = undefined;
      }
    }

    const { text, size, truncated } = await readBody(response);
    const contentType = response.headers.get('content-type') || '';
    let json = null;
    if (contentType.includes('json')) {
      try { json = JSON.parse(text); } catch { /* not valid JSON, keep text */ }
    }

    return res.status(200).json({
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers.entries()),
      body: text,
      json,
      size,
      truncated,
      durationMs: Date.now() - started,
      finalUrl: currentUrl.toString(),
      redirects,
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ error: error.message });
    }
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return res.status(504).json({ error: `Request timed out after ${timeoutMs} ms`, durationMs: Date.now() - started });
    }
    console.error('Outbound request error:', error);
    return res.status(502).json({
      error: `Request failed: ${error.cause?.message || error.message}`,
      durationMs: Date.now() - started,
    });
  }
};

export default authenticate(handler);
