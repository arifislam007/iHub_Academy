// Minimal shurjoPay v2 client: token -> secret-pay (checkout URL) -> verification.
// Docs: https://shurjopay.com.bd/developers

// Reads SHURJOPAY_* names first, then the older SP_* names. Placeholder values are ignored.
const env = (...names) =>
  names
    .map((n) => (process.env[n] || '').trim())
    .find((v) => v && !v.startsWith('replace_with')) || '';

const ENDPOINT = (env('SHURJOPAY_BASE_URL', 'SP_ENDPOINT') || 'https://sandbox.shurjopayment.com').replace(/\/+$/, '');
const USERNAME = env('SHURJOPAY_USERNAME', 'SP_USERNAME');
const PASSWORD = env('SHURJOPAY_PASSWORD', 'SP_PASSWORD');
export const SP_PREFIX = env('SHURJOPAY_PREFIX', 'SP_PREFIX') || 'NOK';
export const SP_ENDPOINT = ENDPOINT;

// sp_code values returned by /api/verification
export const SP_CODES = {
  SUCCESS: '1000',
  DECLINED: '1001',
  CANCELLED: '1002',
  INITIATED: '1068',
};

let cachedToken = null; // { token, storeId, expiresAt }

export function isShurjoPayConfigured() {
  return Boolean(USERNAME && PASSWORD);
}

async function postJson(path, body, token) {
  const res = await fetch(`${ENDPOINT}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) {
    throw new Error(`shurjoPay ${path} failed with HTTP ${res.status}`);
  }
  return data;
}

async function getToken() {
  // Tokens live 900s; refresh a minute early
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken;

  const data = await postJson('/api/get_token', { username: USERNAME, password: PASSWORD });
  if (String(data.sp_code) !== '200' || !data.token) {
    throw new Error(`shurjoPay token rejected: ${data.message || data.sp_code}`);
  }
  const ttl = Number(data.expires_in) || 900;
  cachedToken = {
    token: data.token,
    storeId: data.store_id,
    expiresAt: Date.now() + Math.max(ttl - 60, 30) * 1000,
  };
  return cachedToken;
}

/**
 * Start a payment. Returns { checkoutUrl, spOrderId }.
 * `orderId` is our own unique order reference (customer_order_id at shurjoPay).
 */
export async function createPayment({ orderId, amount, returnUrl, cancelUrl, customer, clientIp }) {
  const { token, storeId } = await getToken();
  const data = await postJson(
    '/api/secret-pay',
    {
      prefix: SP_PREFIX,
      token,
      store_id: storeId,
      return_url: returnUrl,
      cancel_url: cancelUrl,
      amount,
      order_id: orderId,
      currency: 'BDT',
      customer_name: customer.name,
      customer_address: customer.address,
      customer_phone: customer.phone,
      customer_city: customer.city || 'Dhaka',
      customer_post_code: customer.postCode || '1216',
      client_ip: clientIp || '127.0.0.1',
    },
    token
  );

  if (!data.checkout_url || !data.sp_order_id) {
    throw new Error(`shurjoPay did not return a checkout URL: ${data.message || JSON.stringify(data).slice(0, 200)}`);
  }
  return { checkoutUrl: data.checkout_url, spOrderId: data.sp_order_id };
}

/**
 * Ask shurjoPay for the authoritative status of a payment.
 * Returns the first verification record, or null when shurjoPay does not know the order.
 */
export async function verifyPayment(spOrderId) {
  const { token } = await getToken();
  const data = await postJson('/api/verification', { order_id: spOrderId }, token);
  const record = Array.isArray(data) ? data[0] : data;
  if (!record || !record.order_id) return null;
  return record;
}
