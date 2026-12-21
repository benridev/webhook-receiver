import { db } from './_utils/db.js';
import { getRawBody, captureRequest, CHECK_REQUEST_PATH } from './_utils/capture.js';

// /api/check_request — accepts any method and any body (no signature),
// and logs everything about the request: IP, user agent, location, headers, query, body.
// Logs are stored under the "check_request" endpoint, enabled from the Dashboard.

// Keep the raw body intact
export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');

  // Answer CORS preflight without logging it
  if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {
    return res.status(204).end();
  }

  try {
    const rawBuffer = await getRawBody(req);
    const captured = captureRequest(req, rawBuffer);

    const endpoint = await db.getEndpointByPath(CHECK_REQUEST_PATH);
    if (!endpoint) {
      return res.status(404).json({ error: 'check_request is not enabled. Enable it from the Dashboard.' });
    }

    const log = await db.saveWebhookLog(endpoint.id, req.method, captured);

    if (req.method === 'HEAD') return res.status(200).end();
    return res.status(200).json({
      message: 'Request logged',
      id: log?.id,
      receivedAt: captured.timestamp,
      ip: captured.client.ip,
    });
  } catch (error) {
    console.error('check_request error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
