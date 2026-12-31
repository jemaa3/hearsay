// Every outside call goes through the Sprites connector gateway.
// The gateway adds the credential, so this process never holds an API key.
const ROOT = (process.env.SPRITES_GATEWAY_ROOT || 'http://sprite.internal/v1/gateway').replace(/\/$/, '');
let cache = { at: 0, list: [] };

export class GatewayError extends Error {
  constructor(provider, status, detail) {
    super(`${provider} returned ${status}`);
    this.provider = provider;
    this.status = status;
    this.detail = String(detail || '').slice(0, 500);
  }
}

export async function connectors(force = false) {
  if (!force && Date.now() - cache.at < 30_000) return cache.list;
  let list = [];
  try {
    const res = await fetch(`${ROOT}/list`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) list = (await res.json()).connections || [];
  } catch { /* not running on a Sprite, or no connectors granted yet */ }
  cache = { at: Date.now(), list };
  return list;
}

export async function find(provider) {
  return (await connectors()).find((c) =>
    String(c.provider || c.type || '').toLowerCase().replace(/[^a-z]/g, '') === provider);
}

export async function call(provider, path, { method = 'GET', json, body, headers = {}, timeout = 60_000 } = {}) {
  const connector = await find(provider);
  if (!connector) throw new GatewayError(provider, 503, 'connector not available to this Sprite');
  const id = connector.id || connector.connection_id;
  const base = (connector.gateway_base_url || `${ROOT}/${provider}/${id}`).replace(/\/$/, '');
  let res;
  try {
    res = await fetch(base + path, {
      method,
      headers: json ? { 'content-type': 'application/json', ...headers } : headers,
      body: json ? JSON.stringify(json) : body,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    throw new GatewayError(provider, err.name === 'TimeoutError' ? 504 : 502, err.message);
  }
  if (!res.ok) throw new GatewayError(provider, res.status, await res.text().catch(() => ''));
  return res;
}
