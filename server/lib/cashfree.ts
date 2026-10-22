import crypto from "crypto";

const CASHFREE_APP_ID = process.env.CASHFREE_APP_ID!;
const CASHFREE_SECRET_KEY = process.env.CASHFREE_SECRET_KEY!;
const CASHFREE_ENV = process.env.CASHFREE_ENV || "sandbox";

const BASE_URL = CASHFREE_ENV === "production"
  ? "https://api.cashfree.com/pg"
  : "https://sandbox.cashfree.com/pg";

const API_VERSION = "2023-08-01";

interface CreateOrderParams {
  orderId: string;
  orderAmount: number;
  orderCurrency: string;
  customerEmail: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  returnUrl: string;
}

interface CashfreeOrderResponse {
  cf_order_id: string;
  order_id: string;
  order_status: string;
  payment_session_id: string;
  order_expiry_time: string;
}

export async function createCashfreeOrder(params: CreateOrderParams): Promise<CashfreeOrderResponse> {
  const response = await fetch(`${BASE_URL}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-client-id": CASHFREE_APP_ID,
      "x-client-secret": CASHFREE_SECRET_KEY,
      "x-api-version": API_VERSION,
    },
    body: JSON.stringify({
      order_id: params.orderId,
      order_amount: params.orderAmount,
      order_currency: params.orderCurrency,
      customer_details: {
        customer_id: params.customerId,
        customer_email: params.customerEmail,
        customer_name: params.customerName,
        customer_phone: params.customerPhone,
      },
      order_meta: {
        return_url: params.returnUrl,
      },
    }),
  });

  if (!response.ok) {
    const errorData = await response.text();
    console.error("Cashfree create order error:", errorData);
    throw new Error(`Failed to create Cashfree order: ${response.status}`);
  }

  return response.json();
}

export async function getCashfreeOrderStatus(orderId: string): Promise<any> {
  const response = await fetch(`${BASE_URL}/orders/${orderId}`, {
    method: "GET",
    headers: {
      "x-client-id": CASHFREE_APP_ID,
      "x-client-secret": CASHFREE_SECRET_KEY,
      "x-api-version": API_VERSION,
    },
  });

  if (!response.ok) {
    const errorData = await response.text();
    console.error("Cashfree get order error:", errorData);
    throw new Error(`Failed to get order status: ${response.status}`);
  }

  return response.json();
}

export function verifyCashfreeWebhook(timestamp: string, rawBody: string, receivedSignature: string): boolean {
  const MAX_TIMESTAMP_AGE_MS = 5 * 60 * 1000;
  const webhookTime = parseInt(timestamp, 10) * 1000;
  if (isNaN(webhookTime) || Math.abs(Date.now() - webhookTime) > MAX_TIMESTAMP_AGE_MS) {
    return false;
  }

  const expectedSignature = crypto
    .createHmac("sha256", CASHFREE_SECRET_KEY)
    .update(timestamp + rawBody)
    .digest("base64");

  const expectedBuf = Buffer.from(expectedSignature, "base64");
  const receivedBuf = Buffer.from(receivedSignature, "base64");
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export { BASE_URL, CASHFREE_ENV };
