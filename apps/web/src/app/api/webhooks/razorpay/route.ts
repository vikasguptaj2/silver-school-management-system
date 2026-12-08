import { NextRequest } from 'next/server';
import { processRazorpayWebhookRaw } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    // PAY-03: Read raw unparsed bytes BEFORE JSON parsing for exact HMAC verification
    const rawArrayBuffer = await req.arrayBuffer();
    const rawBody = Buffer.from(rawArrayBuffer);
    const signature = req.headers.get('x-razorpay-signature');
    const eventId = req.headers.get('x-razorpay-event-id');

    const result = await processRazorpayWebhookRaw({
      rawBody,
      signature,
      eventId,
      requestId,
    });
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'webhooks.razorpay' });
  }
}
