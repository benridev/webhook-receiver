import { parse as parseCookies } from 'cookie';

// Read the raw request body as a Buffer.
export async function getRawBody(req) {
  if (req.readableEnded) return Buffer.alloc(0);
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function first(value) {
  return Array.isArray(value) ? value[0] : value;
}

function decodeHeader(value) {
  if (!value) return null;
  try { return decodeURIComponent(value); } catch { return value; }
}

// Full URL as the caller sent it.
export function fullUrl(req) {
  const proto = first(req.headers['x-forwarded-proto']) || 'https';
  return new URL(req.url, `${proto}://${req.headers.host}`);
}

// Parse the body according to its content type; keep the raw text too.
function parseBody(rawBuffer, contentType) {
  if (rawBuffer.length === 0) return { body: null, rawBody: '', encoding: 'utf8' };

  const text = rawBuffer.toString('utf8');
  const isText = Buffer.from(text, 'utf8').equals(rawBuffer);
  if (!isText) {
    // Binary payload: keep it as base64 so nothing is lost.
    return { body: null, rawBody: rawBuffer.toString('base64'), encoding: 'base64' };
  }

  const type = (contentType || '').toLowerCase();
  let body = text;
  if (type.includes('json') || /^\s*[[{]/.test(text)) {
    try { body = JSON.parse(text); } catch { /* keep text */ }
  } else if (type.includes('application/x-www-form-urlencoded')) {
    body = Object.fromEntries(new URLSearchParams(text));
  }
  return { body, rawBody: text, encoding: 'utf8' };
}

// Collect everything we can learn about an incoming request.
export function captureRequest(req, rawBuffer) {
  const h = req.headers;
  const url = fullUrl(req);
  const forwardedFor = (first(h['x-forwarded-for']) || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  const { body, rawBody, encoding } = parseBody(rawBuffer, h['content-type']);

  return {
    method: req.method,
    url: url.toString(),
    path: url.pathname,
    query: Object.fromEntries(url.searchParams),
    httpVersion: req.httpVersion,
    timestamp: new Date().toISOString(),

    client: {
      ip: first(h['x-real-ip']) || first(h['x-vercel-forwarded-for']) || forwardedFor[0]
        || req.socket?.remoteAddress || null,
      forwardedFor,
      userAgent: h['user-agent'] || null,
      referer: h['referer'] || h['referrer'] || null,
      origin: h['origin'] || null,
      acceptLanguage: h['accept-language'] || null,
      protocol: first(h['x-forwarded-proto']) || null,
      // Geo-location headers added by Vercel's edge network
      geo: {
        country: h['x-vercel-ip-country'] || null,
        region: h['x-vercel-ip-country-region'] || null,
        city: decodeHeader(h['x-vercel-ip-city']),
        postalCode: h['x-vercel-ip-postal-code'] || null,
        latitude: h['x-vercel-ip-latitude'] || null,
        longitude: h['x-vercel-ip-longitude'] || null,
        timezone: h['x-vercel-ip-timezone'] || null,
      },
      vercelRequestId: h['x-vercel-id'] || null,
    },

    headers: h,
    cookies: parseCookies(h.cookie || ''),
    contentType: h['content-type'] || null,
    size: rawBuffer.length,
    body,
    rawBody,
    bodyEncoding: encoding,
  };
}

export const CHECK_REQUEST_PATH = 'check_request';

// Headers added by the network/proxy layer; not useful when replaying a request.
const SKIP_CURL_HEADERS = /^(host|content-length|connection|accept-encoding|forwarded|x-real-ip|x-forwarded-.*|x-vercel-.*|x-matched-path)$/i;

// cURL command that replays a captured request (importable into Postman via Raw Text).
export function buildRequestCurl(captured) {
  const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const lines = [`curl ${quote(captured?.url || '')}`, `  -X ${captured?.method || 'GET'}`];
  for (const [key, value] of Object.entries(captured?.headers || {})) {
    if (SKIP_CURL_HEADERS.test(key)) continue;
    lines.push(`  -H ${JSON.stringify(`${key}: ${value}`)}`);
  }
  if (captured?.rawBody && captured.bodyEncoding !== 'base64') {
    lines.push(`  --data-raw ${quote(captured.rawBody)}`);
  }
  return lines.join(' \\\n');
}
