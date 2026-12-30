/**
 * FILE: backend/support.web.js  (US Medical Notes)
 *
 * §11 item 5 — the floating Support button (email-only, no live chat).
 * One webMethod: takes the 3 fields the widget collects (issue/custom
 * requirement, email, city), saves it to the SupportRequests CMS
 * collection, resolves the site owner to a Wix Contact, and emails them
 * the request with a timestamp + which site it came from.
 *
 * UPDATED: previously this only sent the owner notification email — there
 * was no persistent record of a support request anywhere, so a missed/
 * spam-filtered email or a Triggered Email that wasn't wired up correctly
 * in Studio meant the request was simply gone with no way to recover it or
 * see a list of past requests. Added a SupportRequests CMS write, same
 * "CMS record is the source of truth, the email is a best-effort notice on
 * top of it" pattern intake.web.js already uses for orders (Intakes is the
 * source of truth; the payment-confirmation/owner-notification emails are
 * best-effort). The insert happens FIRST and is what submitSupportRequest
 * actually gates success on — if it fails, this returns ok:false, since
 * silently losing the request from the CMS but still emailing (or the
 * reverse) is the failure mode being fixed here. The email is still sent
 * after, but is best-effort exactly like before: if it fails, the request
 * still exists in the CMS, so the failure is only logged, not returned.
 *
 * Same pattern as notifyOwnerOfPayment() in intake.web.js — the Triggered
 * Emails API has no owner-specific send method, so the owner is resolved/
 * created as a Contact first via contacts.appendOrCreateContact, then the
 * Triggered Email is sent to that contact.
 *
 * Still deliberately standalone from the order/chat flows — no GHL, no
 * checkout logic, own CMS collection (not Intakes). Per §11.5 this is an
 * email-only (now email + CMS record) path, separate from intake.web.js
 * and aiChat.web.js.
 *
 * DONE (via Wix MCP, live on the site already — no manual step needed):
 *   The "SupportRequests" CMS collection was created directly through the
 *   Wix Data Collections API — fields issue/email/city/site/status (Text)
 *   and submittedAt (Date and Time), permissions insert/update/remove/read
 *   all ADMIN (matches this webMethod's suppressAuth usage, same as
 *   Intakes — anonymous visitors never touch the collection directly).
 *   Check Content Manager > Support Requests to see submissions land there.
 *
 * REQUIRED MANUAL SETUP (Wix Studio side, one-time — still needed):
 *   Automations > Triggered Emails > create one with ID "supportRequest"
 *      (Custom code / "send via code" type), paste in the template from
 *      support-request-email-template.html, and map these variables in the
 *      template editor: {{issue}}, {{email}}, {{city}}, {{timestamp}}, {{site}}.
 */

import { Permissions, webMethod } from 'wix-web-module';
import wixData from 'wix-data';
import { contacts, triggeredEmails } from 'wix-crm-backend';

const SUPPORT_REQUESTS_COLLECTION = 'SupportRequests';
const SUPPORT_REQUEST_EMAIL_ID = 'supportRequest'; // must match the Triggered Email ID created in Studio
const OWNER_EMAIL = 'providers@usmedicalnotes.com';

function isEmailValid(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

// Called by masterPage.js when the #supportWidget custom element fires
// 'submitSupport'. Anyone-permission because it runs for anonymous site
// visitors, same as askAIChat/notifyPaymentAttempt.
export const submitSupportRequest = webMethod(Permissions.Anyone, async (data) => {
  const issue = String((data && data.issue) || '').trim();
  const email = String((data && data.email) || '').trim();
  const city = String((data && data.city) || '').trim();

  // Re-validate server-side — the widget's own check is just for instant
  // feedback and can't be trusted on its own.
  if (!issue) {
    return { ok: false, error: 'ISSUE_REQUIRED', message: 'Please describe what you need help with.' };
  }
  if (!isEmailValid(email)) {
    return { ok: false, error: 'EMAIL_INVALID', message: 'Please enter a valid email address.' };
  }
  if (!city) {
    return { ok: false, error: 'CITY_REQUIRED', message: 'Please enter your city.' };
  }

  const submittedAt = new Date();
  const timestamp = submittedAt.toISOString();

  // 1) Save the request first — this is the record that survives even if
  //    the notification email below fails or was never configured in
  //    Studio. Real gate on success: if this throws, nothing was saved
  //    anywhere, so the caller needs to know and let the visitor retry.
  let saved;
  try {
    saved = await wixData.insert(SUPPORT_REQUESTS_COLLECTION, {
      issue,
      email,
      city,
      submittedAt,
      site: 'US',
      status: 'New'
    }, { suppressAuth: true });
    console.log('[submitSupportRequest] saved to SupportRequests', saved._id);
  } catch (e) {
    console.error('[submitSupportRequest] failed to save to SupportRequests', e);
    return {
      ok: false,
      error: 'SAVE_FAILED',
      message: 'Something went wrong saving your request. Please try again or email us directly.'
    };
  }

  // 2) Notify the owner by email — best-effort. The request already exists
  //    in the CMS at this point, so a failure here is logged but doesn't
  //    fail the whole call; the owner can still find it in the Content
  //    Manager even if this particular notification never arrives.
  try {
    const ownerContact = await contacts.appendOrCreateContact({
      emails: [{ email: OWNER_EMAIL }]
    });

    await triggeredEmails.emailContact(SUPPORT_REQUEST_EMAIL_ID, ownerContact.contactId, {
      variables: {
        issue,
        email,
        city,
        timestamp,
        site: 'US'
      }
    });

    console.log('[submitSupportRequest] support request emailed to owner', { email, city });
  } catch (e) {
    console.error('[submitSupportRequest] saved to CMS but failed to email owner', saved._id, e);
  }

  return { ok: true };
});