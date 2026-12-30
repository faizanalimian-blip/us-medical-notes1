/**
 * FILE: backend/events.js
 * Wix backend event handlers. This file name and the function name below
 * are fixed by Wix — do not rename either, or the event won't fire.
 *
 * wixPay_onPaymentUpdate fires server-side whenever a Wix Pay payment's
 * status changes. This is the ONLY trustworthy place to mark an intake as
 * paid and notify GHL — the frontend's payment result (in page code) is
 * for showing a success/failure message to the visitor only, per Wix's
 * own documentation on wix-pay-frontend.startPayment().
 *
 * NOTE: backend events don't fire in Preview — only on the published site.
 */

import wixData from 'wix-data';
import { markIntakePaidAndNotifyGHL } from 'backend/intake.web';

const INTAKES = 'Intakes';

export async function wixPay_onPaymentUpdate(event) {
  const paymentId = event.payment.id;
  const status = event.status;

  console.log('[events] wixPay_onPaymentUpdate', paymentId, status);

  if (status !== 'Successful') {
    // Failed / Cancelled / Pending — nothing to do yet. Pending payments
    // will fire this event again later with a final status.
    return;
  }

  const res = await wixData.query(INTAKES)
    .eq('wixPaymentId', paymentId)
    .limit(1)
    .find({ suppressAuth: true });

  if (!res.items.length) {
    console.error('[events] No intake found for paymentId', paymentId);
    return;
  }

  const intake = res.items[0];

  // Idempotency guard — onPaymentUpdate can fire more than once for the
  // same payment; don't re-notify GHL if we've already processed this one.
  if (intake.status === 'Paid – To Fulfill') {
    console.log('[events] Intake already marked paid, skipping duplicate event', intake._id);
    return;
  }

  await markIntakePaidAndNotifyGHL(intake._id, event.transactionId || paymentId);
  console.log('[events] Intake marked paid + GHL notified', intake._id);
}