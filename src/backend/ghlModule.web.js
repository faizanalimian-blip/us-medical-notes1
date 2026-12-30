/**
 * US MEDICAL NOTES — GHL Integration Backend Module
 * FILE: backend/ghlModule.web.js
 * Adapted from Home Owners Delight pattern.
 */

import { Permissions, webMethod } from 'wix-web-module';
import { fetch } from 'wix-fetch';

const GHL_STEP1_WEBHOOK = 'https://services.leadconnectorhq.com/hooks/bKYGZ8xdjy4HKoo73FNv/webhook-trigger/205a0b15-c837-4f0b-bbe1-b5ecb2d6bb8e';
const GHL_STEP2_WEBHOOK = 'https://services.leadconnectorhq.com/hooks/bKYGZ8xdjy4HKoo73FNv/webhook-trigger/6aaa306a-3207-437b-ae7e-33c1d1a04dac';
const GHL_PAYMENT_ATTEMPT_WEBHOOK = 'https://services.leadconnectorhq.com/hooks/bKYGZ8xdjy4HKoo73FNv/webhook-trigger/d0b5041d-d58a-46cc-8589-8cd2bf6dd818';

async function postToGHL(url, payload) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return { ok: res.ok, status: res.status };
  } catch (e) {
    console.error('GHL webhook error:', String(e));
    return { ok: false, error: String(e) };
  }
}

/** Fired the instant Step 1 is completed — before payment. Enables abandonment recovery. */
export const sendStep1ToGHL = webMethod(Permissions.Anyone, async (lead) => {
  return postToGHL(GHL_STEP1_WEBHOOK, {
    first_name: lead.firstName,
    last_name: lead.lastName,
    full_name: lead.fullName,
    email: lead.email,
    phone: lead.phone,
    service: lead.serviceTitle,
    service_slug: lead.serviceSlug,
    consent_ts: lead.consentTimestamp,
    intake_id: lead.intakeId, // Wix CMS record ID — used to build the resume link in recovery emails
    tag: `us • ${lead.serviceSlug} • step1-complete`,
    source: 'Wix Intake Form - Step 1'
  });
});

/** Fired after successful payment. Matches the existing GHL contact by email/phone, moves pipeline stage. */
export const sendStep2ToGHL = webMethod(Permissions.Anyone, async (details) => {
  return postToGHL(GHL_STEP2_WEBHOOK, {
    email: details.email,
    phone: details.phone,
    addressed_to: details.addressedTo,
    date_from: details.dateFrom,
    date_to: details.dateTo,
    feedback: details.feedback,
    org_name: details.orgName || '',
    rush: details.rush ? 'Yes' : '', // matches the "Yes" checkbox option label in GHL's Rush Upsell field
    amount: details.amount,
    payment_ref: details.paymentRef,
    status: 'Paid – To Fulfill',
    source: 'Wix Intake Form - Step 2 Paid'
  });
});

/** Fired when a visitor reaches checkout but doesn't complete payment (cancelled/failed) — a high-intent signal worth GHL visibility into. */
export const sendPaymentAttemptToGHL = webMethod(Permissions.Anyone, async (details) => {
  return postToGHL(GHL_PAYMENT_ATTEMPT_WEBHOOK, {
    email: details.email,
    phone: details.phone,
    service: details.service,
    addressed_to: details.addressedTo,
    date_from: details.dateFrom,
    date_to: details.dateTo,
    feedback: details.feedback,
    org_name: details.orgName || '',
    rush: details.rush ? 'Yes' : '',
    amount: details.amount,
    status: details.status, // 'cancelled' | 'failed' etc.
    source: details.source || 'Wix Payment Attempt'
  });
});