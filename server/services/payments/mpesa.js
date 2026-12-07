function normalizePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
  if (/^254[17]\d{8}$/.test(digits)) return digits;
  throw new Error('Enter a valid Kenyan M-PESA phone number');
}

function isConfigured() {
  return Boolean(
    process.env.MPESA_CONSUMER_KEY &&
    process.env.MPESA_CONSUMER_SECRET &&
    process.env.MPESA_SHORTCODE &&
    process.env.MPESA_PASSKEY &&
    process.env.MPESA_CALLBACK_URL
  );
}

function baseUrl() {
  return process.env.MPESA_ENV === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';
}

async function getAccessToken() {
  const credentials = Buffer.from(`${process.env.MPESA_CONSUMER_KEY}:${process.env.MPESA_CONSUMER_SECRET}`).toString('base64');
  const response = await fetch(`${baseUrl()}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${credentials}` }
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) throw new Error(`M-PESA OAuth failed (HTTP ${response.status})`);
  return result.access_token;
}

function timestamp() {
  const date = new Date();
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

async function createPayment({ amount, phone, bookingRef }) {
  const normalizedPhone = normalizePhone(phone);
  const shortcode = process.env.MPESA_SHORTCODE;
  const time = timestamp();
  const password = Buffer.from(`${shortcode}${process.env.MPESA_PASSKEY}${time}`).toString('base64');
  const token = await getAccessToken();
  const response = await fetch(`${baseUrl()}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: time,
      TransactionType: process.env.MPESA_TRANSACTION_TYPE || 'CustomerPayBillOnline',
      Amount: Math.ceil(amount),
      PartyA: normalizedPhone,
      PartyB: shortcode,
      PhoneNumber: normalizedPhone,
      CallBackURL: process.env.MPESA_CALLBACK_URL,
      AccountReference: bookingRef.slice(0, 12),
      TransactionDesc: `Hostel booking ${bookingRef}`.slice(0, 20)
    })
  });
  const result = await response.json();
  if (!response.ok || result.ResponseCode !== '0') throw new Error(`M-PESA STK Push failed (HTTP ${response.status})`);
  return {
    status: 'pending',
    providerReference: result.MerchantRequestID,
    checkoutRequestId: result.CheckoutRequestID,
    rawPayload: result,
    message: result.CustomerMessage || 'Check your phone to complete the M-PESA payment'
  };
}

async function queryStatus({ checkoutRequestId }) {
  const shortcode = process.env.MPESA_SHORTCODE;
  const time = timestamp();
  const password = Buffer.from(`${shortcode}${process.env.MPESA_PASSKEY}${time}`).toString('base64');
  const token = await getAccessToken();
  const response = await fetch(`${baseUrl()}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ BusinessShortCode: shortcode, Password: password, Timestamp: time, CheckoutRequestID: checkoutRequestId })
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`M-PESA status query failed (HTTP ${response.status})`);
  return result;
}

module.exports = { createPayment, isConfigured, normalizePhone, queryStatus };
