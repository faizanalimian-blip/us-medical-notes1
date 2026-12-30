/**
 * FILE: backend/intake.web.js  (US Medical Notes)
 * Saves to Intakes CMS.
 *
 * REMOVED: the GHL webhook calls (sendStep1ToGHL, sendStep2ToGHL,
 * sendPaymentAttemptToGHL) that used to fire from submitStep1,
 * markIntakePaidAndNotifyGHL, and notifyPaymentAttempt, plus the now-unused
 * import from backend/ghlModule.web — per brief §10, the GHL migration's
 * end state is nothing on this site calling GHL any more. Wix Contacts +
 * Triggered Emails (appendOrCreateContact, the payment-confirmation email,
 * the owner notification) are now the sole automation path; ghlModule.web
 * itself is left in place (unused) in case it's still needed elsewhere,
 * rather than deleted as part of this pass. markIntakePaidAndNotifyGHL
 * keeps its name — only its GHL call was removed — since backend/events.js
 * imports it by that name.
 *
 * NOTE: unlike Canada, the US site had NO Triggered Email templates set up
 * at all before this pass (no automation existed beyond GHL). Two need to
 * be created in Studio before this ships — see PAYMENT_CONFIRMATION_EMAIL_ID
 * / OWNER_NOTIFICATION_EMAIL_ID below, and the two matching
 * *-email-template.html files delivered alongside this.
 *
 * CHANGED (split name): submitStep1 now takes firstName / middleName / lastName
 * (first + last required, middle optional) and stores them on the Intake as
 * firstName / middleName / lastName. fullName is still stored, but is now
 * BUILT HERE from the parts (never trusted from the client), so emails and
 * old CMS rows that only have fullName keep working. A legacy { fullName }
 * payload (the AI chatbot's capture_contact) is still accepted and split on
 * whitespace (first word -> first, rest -> last).
 *
 * ADDED: full §3/§4 parity with Canada's build —
 *   - city, state, zip (kept as `province`/`postalCode` field names to match
 *     the Editor element IDs, which were duplicated from Canada's site —
 *     `province` holds a US state, `postalCode` holds a ZIP code), and
 *     orgName, all required on every product.
 *   - Gender + Date of Birth (§4), validated (checkDob) and DOB normalized
 *     to ISO YYYY-MM-DD (toIsoDateOnly), displayed unambiguously downstream
 *     (formatDobForDisplay, e.g. "4 September 1998").
 *   - Restrictions + restrictions-duration (§3), required only for
 *     'custom-return-to-work' (RESTRICTIONS_SLUGS) — mirrors the frontend's
 *     own RESTRICTIONS_SLUGS in get-started-page-code.js.
 *   - Refund acknowledgment checkbox (§7), required on every product.
 *   - Timezone-safe date validation (checkDateRange/checkDob) using
 *     wallClockDayKey from eta.web.js — compares CALENDAR DAYS in the
 *     customer's own timezone rather than a fixed UTC-midnight cutoff,
 *     which would otherwise flag a customer's own "today" as "yesterday"
 *     for anyone in a timezone ahead of UTC. dateFrom is checked
 *     independently of dateTo so the past-date check also covers the three
 *     single-date products (RTW clearance / custom RTW / fit-to-fly), and
 *     a reversed range (dateTo before dateFrom) is caught explicitly rather
 *     than slipping through the day-cap check as a negative diffDays.
 *   - §14 delivery-ETA integration (formatEtaValueForEmail) for the paid
 *     confirmation email, computed at the real payment moment using the
 *     customer's own stored timezone.
 *
 * CHANGE: submitStep2 is split into two functions:
 *   - saveStep2Details() — saves the Step 2 form fields to the Intake record
 *     immediately when the user clicks "Pay & Get My Note", BEFORE payment
 *     is attempted. Does NOT mark the intake as paid.
 *   - markIntakePaidAndNotifyGHL() — called ONLY from backend/events.js
 *     (wixPay_onPaymentUpdate), after Wix confirms the payment actually
 *     succeeded server-side. This is what marks status "Paid – To Fulfill"
 *     and sends the payment-confirmation + owner-notification emails.
 * This matches Wix's own guidance: the frontend payment result is for
 * display only — real business logic must react to the backend payment
 * event, not the button click, since a closed tab or dropped connection
 * would otherwise silently lose the order.
 *
 * CHANGED (new service): added 'unfit-to-fly' (Unfit to Fly / Travel Letter),
 * a date-range product capped at 7 days like the leave notes but one flat
 * price. No validation logic changed (checkDateRange already applies to any
 * product that sends a dateTo). Only the RANGE_TOO_LONG message was reworded
 * to name leave and unfit-to-fly. Keep it identical to RANGE_ERROR_TEXT in
 * the Get Started page code.
 */

import { Permissions, webMethod } from 'wix-web-module';
import wixData from 'wix-data';
import { contacts, triggeredEmails } from 'wix-crm-backend';
import { wallClockDayKey } from 'backend/eta.web';
// formatEtaValueForEmail import TEMP removed — its only caller
// (markIntakePaidAndNotifyGHL's deliveryEtaText) is commented out below
// while delivery-time estimation is hidden from customer-facing surfaces.
// Restore this import (`import { formatEtaValueForEmail, wallClockDayKey } ...`)
// when re-enabling.

const INTAKES = 'Intakes';
const MAX_RANGE_DAYS = 7;
const MAX_AGE_YEARS = 120; // §4 DOB "sane range" — rejects impossible ages, not a minimum-age rule
// Only Custom RTW / Accommodation asks the 2 extra restrictions questions —
// mirrors the frontend's RESTRICTIONS_SLUGS in get-started-page-code.js.
const RESTRICTIONS_SLUGS = ['custom-return-to-work'];
const PAYMENT_CONFIRMATION_EMAIL_ID = 'paymentConfirmation'; // create in Studio > Triggered Emails — swap if Studio gives a different generated ID
const OWNER_NOTIFICATION_EMAIL_ID = 'ownerNotification'; // create in Studio > Triggered Emails — swap if Studio gives a different generated ID
const OWNER_EMAIL = 'providers@usmedicalnotes.com';

// Accepts firstName/middleName/lastName (the form) OR a legacy fullName (the
// chatbot). fromParts = true means the caller used the split fields, which
// is the only path where BOTH first and last are enforced.
function normalizeName(data) {
  let first = String((data && data.firstName) || '').trim();
  const middle = String((data && data.middleName) || '').trim();
  let last = String((data && data.lastName) || '').trim();
  const fromParts = !!(first || last);
  if (!fromParts && data && data.fullName) {
    const parts = String(data.fullName).trim().split(/\s+/);
    first = parts.shift() || '';
    last = parts.join(' ');
  }
  const fullName = [first, middle, last].filter(Boolean).join(' ');
  return { first, middle, last, fullName, fromParts };
}

// FIXED (root cause of "owner never got the email for fit-to-work/
// return-to-work orders" on both sites — confirmed live via the new
// ownerEmailError field: "Cannot email contact. variable dateRange value
// must be a string"). dateFrom/dateTo are stored as real Date objects in the
// Intakes collection (Wix Data Date field), not strings. For a two-date
// product this old code's `${dateFrom} to ${dateTo}` template literal
// silently coerced them to a (ugly, raw) string — so it never crashed. But
// every single-date product (return-to-work-clearance, custom-return-to-work,
// fit-to-fly) has dateTo === '' and only dateFrom set, hitting
// `return dateFrom || dateTo`, which returned the raw Date OBJECT itself.
// triggeredEmails.emailContact() requires every variable to be a string and
// throws instead of sending when it isn't — so the owner notification failed
// on 100% of single-date orders, every time, on both sites, while the
// customer's own confirmation email (which never includes dateRange as a
// variable) always went through fine. This now always returns a real
// string, and formats it nicely instead of dumping a raw Date's default
// toString().
function formatDateRange(dateFrom, dateTo) {
  const fmt = (d) => {
    if (!d) return '';
    const date = d instanceof Date ? d : new Date(d);
    if (isNaN(date.getTime())) return String(d);
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  };
  const from = fmt(dateFrom);
  const to = fmt(dateTo);
  if (!from && !to) return 'N/A';
  if (from && to) return `${from} to ${to}`;
  return from || to;
}

// item.province/item.postalCode hold a US state/ZIP (see file header re: the
// shared field names with Canada's build).
function formatLocation(city, province, postalCode) {
  const parts = [city, province, postalCode].filter(Boolean);
  return parts.length ? parts.join(', ') : 'N/A';
}

// §4 DOB rules — this is the authoritative check (the page's isValidDob()
// mirrors it for instant button-enable feedback, but never trust that
// alone). Rejects missing/unparsable/future/implausible dates; anything
// else is accepted — the brief sets no minimum age, only rules out
// impossible dates ("sane range").
// customerTz is optional (falls back to UTC) — see checkDateRange's comment
// below for why the FUTURE check specifically needs a timezone-safe compare;
// the 120-year sanity bound doesn't, so that half is untouched.
//
// FIXED (critical — silent validation bypass): wallClockDayKey lives in
// eta.web.js, a DIFFERENT .web.js file. Per Wix's own docs ("web module
// functions are always asynchronous"), every export of a .web.js file —
// even a plain function never wrapped in webMethod() — returns a Promise
// when imported into another .web.js file. This function used to call
// wallClockDayKey() without await and compare the two Promise objects with
// `>` — Promises have no meaningful value for `>` to compare, so that
// comparison silently evaluated to false on EVERY call, meaning the FUTURE
// check never actually fired, on either the form or the chatbot. Now async
// + awaited, so it's a real string-to-string compare again. Every caller of
// checkDob must now await it (see saveStep2Details below).
async function checkDob(dob, customerTz) {
  if (!dob) return { valid: false, reason: 'MISSING' };
  const d = new Date(dob);
  if (isNaN(d.getTime())) return { valid: false, reason: 'UNPARSEABLE' };

  const tz = customerTz || 'UTC';
  if ((await wallClockDayKey(d, tz)) > (await wallClockDayKey(new Date(), tz))) {
    return { valid: false, reason: 'FUTURE' };
  }

  const todayUtcMidnight = new Date();
  todayUtcMidnight.setUTCHours(0, 0, 0, 0);
  const minDate = new Date(todayUtcMidnight);
  minDate.setUTCFullYear(minDate.getUTCFullYear() - MAX_AGE_YEARS);
  if (d.getTime() < minDate.getTime()) return { valid: false, reason: 'IMPLAUSIBLE' };
  return { valid: true, reason: null };
}

// §4: "Store ISO (YYYY-MM-DD)". The date picker's value serializes over the
// webMethod boundary as a full ISO datetime — this truncates to date-only
// so what's stored matches the brief exactly, not just "close enough".
function toIsoDateOnly(value) {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  return d.toISOString().split('T')[0];
}

// §4: "display unambiguously everywhere ... e.g. '4 September 1998'" — the
// whole point of the calendar picker is killing DD/MM vs MM/DD ambiguity,
// so nowhere downstream (owner notification, any future email) should ever
// show a bare numeric date for this field.
function formatDobForDisplay(isoDate) {
  if (!isoDate) return 'N/A';
  const d = new Date(isoDate + 'T00:00:00Z');
  if (isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// Owner-notification label for who the note is addressed to. The Get Started
// dropdown and the chatbot both store a lowercase value ('employer' /
// 'school' / 'other'); the email shows it capitalised so the clinician can see
// at a glance who the note is for, without opening the CMS. An unexpected
// value is still shown (just capitalised) rather than dropped.
function formatAddressedTo(value) {
  const v = String(value || '').trim();
  if (!v) return 'N/A';
  return v.charAt(0).toUpperCase() + v.slice(1);
}

// Customer-facing email variables must be strings (Triggered Emails rejects
// non-strings); missing values show as 'N/A' rather than a blank line.
function asText(value) {
  if (value === null || value === undefined || value === '') return 'N/A';
  return String(value);
}

// Notifies the site owner of a newly paid order — best-effort, never throws
// past this function. The Triggered Emails API has no owner-specific send
// method (confirmed against Wix's docs), so the owner is resolved to a Wix
// Contact the same way a customer would be, then emailContact() is used
// exactly as for the customer-facing emails.
//
// ADDED — return value: this used to be fire-and-forget (console.log/
// console.error only). A real incident ("client paid, we never got the
// owner notification for that order") turned out to be undiagnosable after
// the fact — Site Monitoring's console logs aren't attached to the order and
// aren't kept/searchable per-record, and the Intakes CMS had no field at all
// recording whether either email was ever attempted, sent, or to which
// address, let alone what error (if any) it failed with. Now returns
// {sent, sentTo, error} so the caller can persist it onto the Intake record
// itself — see markIntakePaidAndNotifyGHL below.
// toEmail is optional and ONLY used by sendOwnerNotificationTest below; every real
// caller passes just `item`, so real orders still go to OWNER_EMAIL exactly as before.
async function notifyOwnerOfPayment(item, toEmail) {
  const recipient = toEmail || OWNER_EMAIL;
  try {
    const ownerContact = await contacts.appendOrCreateContact({ emails: [{ email: recipient }] });

    await triggeredEmails.emailContact(OWNER_NOTIFICATION_EMAIL_ID, ownerContact.contactId, {
      variables: {
        customerName: item.fullName || 'N/A',
        customerEmail: item.email || 'N/A',
        customerPhone: item.phone || 'N/A',
        serviceTitle: item.serviceTitle || 'N/A',
        dateRange: formatDateRange(item.dateFrom, item.dateTo),
        feedback: item.feedback || 'N/A',
        addressedTo: formatAddressedTo(item.addressedTo), // Employer / School / Other — shown above Organization in the owner email
        orgName: item.orgName || 'N/A',
        location: formatLocation(item.city, item.province, item.postalCode),
        gender: item.gender || 'N/A',
        dateOfBirth: item.dateOfBirth ? formatDobForDisplay(item.dateOfBirth) : 'N/A',
        rushLabel: item.rushUpsell ? 'Yes' : 'No',
        restrictions: item.restrictions || 'N/A',
        restrictionsDuration: item.restrictionsDuration || 'N/A',
        acknowledgment: item.acknowledgment ? 'Yes' : 'No',
        amountPaid: item.amountPaid != null ? String(item.amountPaid) : 'N/A',
        orderRef: item.paymentRef || 'N/A',
        paidAt: new Date().toISOString(),
        site: 'US',
        customerTz: item.customerTz || 'N/A' // §9 requires the customer's timezone in the owner notification
      }
    });
    console.log('[notifyOwnerOfPayment] owner notification sent for intake', item._id);
    return { sent: true, sentTo: recipient, error: '' };
  } catch (e) {
    console.error('[notifyOwnerOfPayment] failed for intake', item._id, e);
    return { sent: false, sentTo: recipient, error: String(e) };
  }
}

// Checks a requested date (or date range) against: not in the past, not
// reversed (dateTo before dateFrom), and within the day cap. dateFrom/
// dateTo arrive as date strings (YYYY-MM-DD) — from the date pickers on the
// form, or straight from the model's tool-call args in the chatbot, which
// has no date picker at all and so needs this backend check to do 100% of
// the enforcement (nothing client-side rules anything out there).
//
// dateTo is legitimately absent for the three single-date products
// (return-to-work-clearance / custom-return-to-work / fit-to-fly) — those
// still need dateFrom checked against being in the past, they just skip
// the range/reversed/cap checks entirely. dateFrom is checked FIRST and
// independently of whether dateTo exists, specifically so the past-date
// check still runs for those products.
//
// Timezone-safe: compares CALENDAR DAYS in the customer's own timezone
// (wallClockDayKey, from eta.web.js) rather than a fixed UTC-midnight
// cutoff — a fixed-offset comparison flags a customer's own "today" as
// "yesterday" for anyone in a timezone ahead of UTC. Falls back to UTC only
// if no customerTz was supplied at all.
//
// FIXED (critical — silent validation bypass): same bug class as checkDob
// above. wallClockDayKey lives in eta.web.js, a DIFFERENT .web.js file, so
// per Wix's own docs every one of its exports (even a plain function, not
// just webMethod()-wrapped ones) returns a Promise when imported into
// another .web.js file. This used to call it without await and compare two
// Promise objects with `<` — always false — so the past-date check never
// actually fired, on either the form or the chatbot, on either site. Now
// async + awaited. Every caller of checkDateRange must now await it (see
// saveStep2Details below).
async function checkDateRange(dateFrom, dateTo, maxDays, customerTz) {
  const noIssue = { valid: true, reversed: false, pastDate: false };
  if (!dateFrom) return noIssue; // let normal required-field checks catch a missing dateFrom

  const fromDate = new Date(dateFrom);
  if (isNaN(fromDate.getTime())) return noIssue; // don't fail closed on a parse issue — not this function's job

  const tz = customerTz || 'UTC';
  const fromKey = await wallClockDayKey(fromDate, tz);
  const todayKey = await wallClockDayKey(new Date(), tz);
  // FIXED (Sep 2026) — a live Canada-site customer (Winnipeg, MB) had her
  // own "today" bounced by checkout; the same class of bug applies here on
  // the US site too, so this fix is mirrored. Traced to two independent
  // timezone edge cases stacked on top of each other: (1) the DatePicker's
  // own minDate floor on the frontend was computed from LOCAL midnight,
  // which — for every negative-UTC timezone (all of Canada/US) — lands
  // several hours AFTER that same calendar day's UTC midnight and disagreed
  // with the picker's own UTC-keyed day cells, greying "today" out before
  // she could even click it (fixed in get-started-page-code.js). (2) if
  // customerTz ever fails to reach this call and silently falls back to
  // 'UTC' just above, a western-hemisphere customer late in her local day
  // has already rolled into "tomorrow" in UTC terms — which would make her
  // real "today" compare as before "today" here too. Rather than require
  // pixel-perfect timezone data for something this consequential — an order
  // silently getting rejected — this now tolerates a full day of slack in
  // the customer's favor. Still catches a genuinely stale date (2+ days
  // old); never a customer's actual today. Per the client: never block a
  // real order over this — delivery timing is handled manually on their end
  // regardless of when the order lands.
  const dayDiff = Math.round((Date.parse(fromKey) - Date.parse(todayKey)) / (1000 * 60 * 60 * 24));
  if (dayDiff < -1) {
    return { valid: false, reversed: false, pastDate: true };
  }

  if (!dateTo) return noIssue; // single-date product — nothing further to check

  const toTime = new Date(dateTo).getTime();
  if (isNaN(toTime)) return noIssue;
  const diffDays = Math.round((toTime - fromDate.getTime()) / (1000 * 60 * 60 * 24));
  const reversed = diffDays < 0;
  return { valid: !reversed && diffDays <= maxDays, reversed, pastDate: false };
}

// Called when user clicks "Continue →" on Step 1
export const submitStep1 = webMethod(Permissions.Anyone, async (data) => {
  const name = normalizeName(data);
  // Form path: first AND last required. Legacy fullName path (chatbot): first only.
  if (!name.first || (name.fromParts && !name.last)) {
    return { ok: false, error: 'NAME_REQUIRED', message: 'First and last name are required.' };
  }

  const consentTimestamp = new Date();

  const record = {
    firstName: name.first,
    middleName: name.middle,
    lastName: name.last,
    fullName: name.fullName,
    email: data.email,
    phone: data.phone,
    serviceSlug: data.serviceSlug,
    serviceTitle: data.serviceTitle,
    consentAccepted: true,
    consentTimestamp,
    status: 'Intake – Not Paid',
    source: data.source || ''
  };

  // If this email already has an unpaid intake in progress (e.g. they abandoned
  // and are refilling instead of resuming via the recovery link), update that
  // record instead of creating a duplicate one in the CMS.
  const existing = await wixData.query(INTAKES)
    .eq('email', data.email)
    .eq('status', 'Intake – Not Paid')
    .descending('_createdDate')
    .limit(1)
    .find({ suppressAuth: true });

  let saved;
  if (existing.items.length) {
    saved = await wixData.update(INTAKES, { ...existing.items[0], ...record }, { suppressAuth: true });
  } else {
    saved = await wixData.insert(INTAKES, record, { suppressAuth: true });
  }

  // Create/append the Wix Contact for this lead — this is what the
  // paid-confirmation Triggered Email will send to later. A contact-creation
  // hiccup should never block the lead from being saved, so this is
  // best-effort: log and move on without a contactId if it fails.
  try {
    const contactInfo = {
      name: { first: name.first, last: name.last }, // Wix Contacts has no middle name — it lives on the Intake only
      emails: [{ email: data.email }],
      phones: data.phone ? [{ tag: 'MOBILE', countryCode: 'US', phone: data.phone, primary: true }] : []
    };
    const resolvedContact = await contacts.appendOrCreateContact(contactInfo);
    saved.contactId = resolvedContact.contactId;
    saved = await wixData.update(INTAKES, saved, { suppressAuth: true });
    console.log('appendOrCreateContact ok for intake', saved._id, resolvedContact.contactId);
  } catch (e) {
    console.error('appendOrCreateContact failed for intake', saved._id, e);
  }

  return { ok: true, intakeId: saved._id };
});

// Called when user clicks "Pay & Get My Note" — BEFORE payment starts.
// Saves the Step 2 fields so they're not lost even if payment fails/is abandoned.
// Does NOT mark the intake paid — that only happens once the payment is
// actually confirmed (see markIntakePaidAndNotifyGHL below).
export const saveStep2Details = webMethod(Permissions.Anyone, async (data) => {
  // Authoritative date-range check — page code should also block the button
  // client-side for instant feedback, but this is what actually stops it.
  // checkDateRange is now async (see its own comment above) — must await.
  const rangeCheck = await checkDateRange(data.dateFrom, data.dateTo, MAX_RANGE_DAYS, data.customerTz);
  if (rangeCheck.pastDate) {
    return {
      ok: false,
      error: 'DATE_IN_PAST',
      message: `The date can't be in the past. Please choose today or a future date.`
    };
  }
  if (rangeCheck.reversed) {
    return {
      ok: false,
      error: 'RANGE_REVERSED',
      message: `The end date can't be before the start date.`
    };
  }
  if (!rangeCheck.valid) {
    return {
      ok: false,
      error: 'RANGE_TOO_LONG',
      // Exact wording per brief §6 — includes the real inbox, not a placeholder.
      message: `For leave, unfit-to-fly or other date ranges longer than ${MAX_RANGE_DAYS} days, please email providers@usmedicalnotes.com with your dates and details.`
    };
  }

  // §4 — authoritative DOB + gender check. The page's isValidDob() gives
  // instant feedback and keeps the button disabled, but this is what
  // actually blocks the save (same "never trust the browser alone" rule
  // as the date-range cap above).
  // checkDob is now async (see its own comment above) — must await.
  const dobCheck = await checkDob(data.dateOfBirth, data.customerTz);
  if (!dobCheck.valid) {
    return {
      ok: false,
      error: 'DOB_INVALID',
      message: dobCheck.reason === 'FUTURE'
        ? `Date of birth can't be in the future.`
        : `Please enter a valid date of birth.`
    };
  }
  if (!data.gender) {
    return { ok: false, error: 'GENDER_REQUIRED', message: `Please select a gender.` };
  }

  // §4 — city, state, zip, and org/workplace/school name are required on
  // every product. Never trust the browser alone for the real gate.
  if (!data.city || !String(data.city).trim()) {
    return { ok: false, error: 'CITY_REQUIRED', message: `Please enter your city.` };
  }
  if (!data.province) {
    return { ok: false, error: 'PROVINCE_REQUIRED', message: `Please select your state.` };
  }
  if (!data.postalCode || !String(data.postalCode).trim()) {
    return { ok: false, error: 'POSTAL_CODE_REQUIRED', message: `Please enter your ZIP code.` };
  }
  if (!data.orgName || !String(data.orgName).trim()) {
    return { ok: false, error: 'ORG_NAME_REQUIRED', message: `Please enter the organization/workplace/school name.` };
  }

  // Refund acknowledgment — required on every product, whatever surface
  // (form or chatbot) is calling this.
  if (!data.acknowledgment) {
    return {
      ok: false,
      error: 'ACKNOWLEDGMENT_REQUIRED',
      message: `Please confirm you understand the refund policy before continuing.`
    };
  }

  const item = await wixData.get(INTAKES, data.intakeId, { suppressAuth: true });
  if (!item) throw new Error('Intake not found');

  // FIXED (Oct 2026) — never let this function overwrite an intake that's
  // already been paid. Real incident on the Canada site (same bug applies
  // here, so mirrored): a stale/resumed browser draft (see
  // get-started-page-code.js's restoreDraft() fix — the actual front line
  // of defense) pointed at an already-paid, already-emailed order; this
  // function blindly overwrote that record's fields with a brand-new
  // order's details, permanently erasing the fulfilled order's real
  // details from the CMS and silently merging two separate orders into
  // one record — the owner never got notified of the second order at all.
  // This is the backstop in case any other caller (direct API call, a
  // future surface, a race between payment confirming and this call)
  // ever reaches this function with a stale/already-paid ID.
  if (item.status && item.status !== 'Intake – Not Paid') {
    return {
      ok: false,
      error: 'INTAKE_ALREADY_PAID',
      message: `This order has already been submitted and paid. Please refresh the page and start a new order.`
    };
  }

  // Custom RTW-only — required only for that product. Checked against the
  // intake's OWN stored serviceSlug (set in submitStep1), never trusting a
  // slug the caller might pass in, so this can't be bypassed by omitting it
  // from the request.
  if (RESTRICTIONS_SLUGS.includes(item.serviceSlug)) {
    if (!data.restrictions || !String(data.restrictions).trim()) {
      return { ok: false, error: 'RESTRICTIONS_REQUIRED', message: `Please describe the restrictions requested.` };
    }
    if (!data.restrictionsDuration || !String(data.restrictionsDuration).trim()) {
      return { ok: false, error: 'RESTRICTIONS_DURATION_REQUIRED', message: `Please enter how long the restrictions are needed for.` };
    }
  }

  item.addressedTo = data.addressedTo;
  item.dateFrom = data.dateFrom;
  item.dateTo = data.dateTo;
  item.feedback = data.feedback; // "Symptoms / Reason for Request" — same field, relabeled in the UI
  item.orgName = data.orgName || '';
  item.city = data.city || '';
  item.province = data.province || ''; // holds a US state
  item.postalCode = data.postalCode || ''; // holds a ZIP code
  item.gender = data.gender;
  item.dateOfBirth = toIsoDateOnly(data.dateOfBirth); // §4 — stored ISO (YYYY-MM-DD)
  item.restrictions = data.restrictions || '';
  item.restrictionsDuration = data.restrictionsDuration || '';
  item.acknowledgment = !!data.acknowledgment;
  item.acknowledgmentTimestamp = new Date();
  item.rushUpsell = !!data.rush;
  item.amountPaid = data.amount; // pending amount (tiered/day-count pricing already computed by the caller) — confirmed once payment succeeds
  // §14 — stored here (not read at payment time) because markIntakePaidAndNotifyGHL
  // runs server-side with no browser to detect a timezone from. Captured
  // client-side by whichever surface calls this (get-started-page-code.js's
  // Intl.DateTimeFormat().resolvedOptions().timeZone, or the chatbot's
  // customerTz passed through from masterPage.js). Left blank if neither
  // supplies one — formatEtaValueForEmail() falls back to clinic time.
  item.customerTz = data.customerTz || '';

  const saved = await wixData.update(INTAKES, item, { suppressAuth: true });
  return { ok: true, intakeId: saved._id };
});

// Called from the resume link in recovery emails (?id=<intakeId>).
// Public by necessity (the visitor isn't logged in), but Wix Data IDs are
// unguessable UUIDs — same security model as a password-reset link.
export const getIntakeById = webMethod(Permissions.Anyone, async (intakeId) => {
  try {
    const item = await wixData.get(INTAKES, intakeId, { suppressAuth: true });
    return item || null;
  } catch (e) {
    return null; // invalid or nonexistent ID — page code falls back to session storage
  }
});

// Called by masterPage.js / get-started-page-code.js when a payment is
// cancelled or fails — records this high-intent signal without marking the
// intake as paid or touching its pipeline stage.
export const notifyPaymentAttempt = webMethod(Permissions.Anyone, async (data) => {
  const item = await wixData.get(INTAKES, data.intakeId, { suppressAuth: true });
  if (!item) return { ok: false, error: 'Intake not found for payment attempt notification: ' + data.intakeId };

  // GHL notification removed per §10 (see file header). No Wix-side
  // replacement was in scope for this pass, so this is now just a logged,
  // best-effort record of the attempt rather than a dead call to nowhere —
  // still exported and still called from get-started-page-code.js /
  // masterPage.js on a cancelled/failed payment, so that signal isn't lost
  // outright even though nothing currently acts on it.
  console.log('[notifyPaymentAttempt]', {
    intakeId: item._id,
    email: item.email,
    status: data.status || 'cancelled',
    source: data.source || 'Wix'
  });

  return { ok: true };
});

// Called ONLY by backend/events.js after Wix confirms the payment succeeded.
// This is the authoritative "mark paid" step — safe to call even if the
// visitor already closed their browser tab.
export async function markIntakePaidAndNotifyGHL(intakeId, paymentRef) {
  const item = await wixData.get(INTAKES, intakeId, { suppressAuth: true });
  if (!item) throw new Error('Intake not found for payment confirmation: ' + intakeId);

  item.status = 'Paid – To Fulfill';
  item.paymentRef = paymentRef;

  await wixData.update(INTAKES, item, { suppressAuth: true });

  // TEMP — delivery-time estimation is temporarily hidden from every
  // customer-facing surface (payment-confirmation email + AI chat), per
  // request. The "Estimated Delivery" row was removed from
  // payment-confirmation-email-template.html, so deliveryEta is no longer
  // computed/passed here either (an unused merge field would just render
  // blank, but no reason to keep computing it).
  //
  // TO RESTORE: un-comment the block below, add the deliveryEta key back
  // into the variables object, and restore the "Estimated Delivery" row in
  // payment-confirmation-email-template.html (see the HTML comment left in
  // that file for the exact markup to paste back).
  //
  // let deliveryEtaText;
  // try {
  //   deliveryEtaText = await formatEtaValueForEmail(!!item.rushUpsell, undefined, item.customerTz);
  // } catch (e) {
  //   console.error('[markIntakePaidAndNotifyGHL] ETA computation failed for intake', item._id, e);
  //   deliveryEtaText = 'we\'ll confirm the exact time by email';
  // }

  // Send the Wix payment-confirmation email — best-effort, must never block
  // the owner notification below or throw past this function. Skips
  // silently if this intake has no resolved contactId (i.e.
  // appendOrCreateContact failed back in submitStep1).
  //
  // ADDED — delivery-status tracking: both email attempts (this one and the
  // owner notification below) used to be console-log-only, which is exactly
  // why a real "the owner never got notified for this order" report couldn't
  // be diagnosed after the fact — see notifyOwnerOfPayment's comment above.
  // Both results are now captured and written onto the Intake record itself
  // right below, so anyone can open that record in the CMS and see, per
  // order: was each email attempted, sent, to which address, and with what
  // error if it failed — not just whether Site Monitoring happened to still
  // have that log line.
  let customerEmailResult;
  let confirmationOptions = null; // reused for the owner's copy below
  if (item.contactId) {
    try {
      confirmationOptions = {
        variables: {
          fullName: item.fullName || 'there',
          serviceTitle: item.serviceTitle || 'your document',
          orderRef: item.paymentRef || '',
          // deliveryEta: deliveryEtaText — TEMP removed, see comment above
          //
          // ADDED (client request, Nov 21): echo back every detail the customer
          // submitted so they can catch mistakes — wrong DOB is the common one —
          // BEFORE the clinician writes the note. The template shows these under
          // a "please check your details" block plus the correction disclaimer
          // (correctionEmail). Every value must be a string; the template must
          // define these variables, so update the template BEFORE publishing.
          dateOfBirth: item.dateOfBirth ? formatDobForDisplay(item.dateOfBirth) : 'N/A',
          gender: asText(item.gender),
          customerEmail: asText(item.email),
          customerPhone: asText(item.phone),
          location: formatLocation(item.city, item.province, item.postalCode),
          addressedTo: formatAddressedTo(item.addressedTo),
          orgName: asText(item.orgName),
          dateRange: formatDateRange(item.dateFrom, item.dateTo),
          symptoms: asText(item.feedback),
          restrictions: asText(item.restrictions),
          restrictionsDuration: asText(item.restrictionsDuration),
          rushLabel: item.rushUpsell ? 'Yes' : 'No',
          amountPaid: item.amountPaid != null ? String(item.amountPaid) : 'N/A',
          correctionEmail: OWNER_EMAIL
        }
      };
      await triggeredEmails.emailContact(PAYMENT_CONFIRMATION_EMAIL_ID, item.contactId, confirmationOptions);
      console.log('[markIntakePaidAndNotifyGHL] payment confirmation email sent for intake', item._id);
      customerEmailResult = { sent: true, sentTo: item.email || '', error: '' };
    } catch (e) {
      console.error('[markIntakePaidAndNotifyGHL] payment confirmation email failed for intake', item._id, e);
      customerEmailResult = { sent: false, sentTo: item.email || '', error: String(e) };
    }
  } else {
    console.warn('[markIntakePaidAndNotifyGHL] no contactId on intake, skipping confirmation email', item._id);
    customerEmailResult = {
      sent: false,
      sentTo: item.email || '',
      error: 'NO_CONTACT_ID — appendOrCreateContact failed (or never ran) during submitStep1, so there is no Wix Contact to email'
    };
  }

  // ADDED (client request, Dec 8 2026): the owner also receives a copy of
  // every customer confirmation email: the exact template and details the
  // customer got, sent to OWNER_EMAIL. This is in addition to the owner
  // notification below. Best-effort: a failure here never affects the order.
  // Skipped when the customer email itself couldn't be built (no contactId).
  if (confirmationOptions) {
    try {
      const ownerCopyContact = await contacts.appendOrCreateContact({ emails: [{ email: OWNER_EMAIL }] });
      await triggeredEmails.emailContact(PAYMENT_CONFIRMATION_EMAIL_ID, ownerCopyContact.contactId, confirmationOptions);
      console.log('[markIntakePaidAndNotifyGHL] owner copy of confirmation email sent for intake', item._id);
    } catch (e) {
      console.error('[markIntakePaidAndNotifyGHL] owner copy of confirmation email failed for intake', item._id, e);
    }
  }

  // Owner notification — separate best-effort call, per §9 of the build
  // brief: owner is notified on every paid order with all captured fields.
  const ownerEmailResult = await notifyOwnerOfPayment(item);

  // GHL notification removed per §10 (see file header) — notifyOwnerOfPayment
  // above and the payment-confirmation email are now the complete "order
  // paid" notification path.

  // Persist both delivery results onto the Intake record — best-effort, and
  // deliberately never allowed to turn a successful payment into a thrown
  // error just because this bookkeeping write failed.
  try {
    item.customerEmailSent = customerEmailResult.sent;
    item.customerEmailSentTo = customerEmailResult.sentTo;
    item.customerEmailError = customerEmailResult.error;
    item.ownerEmailSent = ownerEmailResult.sent;
    item.ownerEmailSentTo = ownerEmailResult.sentTo;
    item.ownerEmailError = ownerEmailResult.error;
    item.emailStatusCheckedAt = new Date();
    await wixData.update(INTAKES, item, { suppressAuth: true });
  } catch (e) {
    console.error('[markIntakePaidAndNotifyGHL] failed to persist email delivery status for intake', item._id, e);
  }

  return { ok: true, customerEmailSent: customerEmailResult.sent, ownerEmailSent: ownerEmailResult.sent };
}

// ADMIN UTILITY — resend ONLY the owner notification email for an order
// that was already paid, using the data already stored on that Intake
// record. Deliberately does NOT touch paymentRef/status and does NOT
// re-send the customer's confirmation email — unlike testMarkIntakePaid /
// simulatePaymentSuccess below, both of which re-run the FULL "payment just
// succeeded" flow (including overwriting paymentRef with a fake TEST- value
// and re-emailing the customer), which is exactly what you don't want when
// re-sending a notification for a REAL order a customer already paid for.
//
// HOW TO RUN — Wix Editor > Dev Mode (Velo) > backend/intake.web.js > find
// resendOwnerNotification in the file > click the "Run" (play) icon that
// appears next to the export in the code panel's left gutter > when it asks
// for parameters, enter:
//   { "intakeId": "<the Intakes record's _id from CMS>" }
// Check the result, then re-open that record in CMS > Intakes — ownerEmailSent
// / ownerEmailError will show whether it actually went out this time.
export const resendOwnerNotification = webMethod(Permissions.Admin, async (data) => {
  const item = await wixData.get(INTAKES, data.intakeId, { suppressAuth: true });
  if (!item) return { ok: false, error: 'Intake not found: ' + data.intakeId };

  const ownerEmailResult = await notifyOwnerOfPayment(item);

  try {
    item.ownerEmailSent = ownerEmailResult.sent;
    item.ownerEmailSentTo = ownerEmailResult.sentTo;
    item.ownerEmailError = ownerEmailResult.error;
    item.emailStatusCheckedAt = new Date();
    await wixData.update(INTAKES, item, { suppressAuth: true });
  } catch (e) {
    console.error('[resendOwnerNotification] failed to persist email delivery status for intake', item._id, e);
  }

  return ownerEmailResult;
});

// ADMIN UTILITY — send the OWNER notification email to ANY address you
// choose, so a change to the email template / its variables can be checked in
// your own inbox without touching the real owner address, a real order, or
// the Intakes CMS. Writes nothing to the CMS (no status, paymentRef or
// delivery-status fields are changed) and never emails the customer.
//
// HOW TO RUN — Wix Editor > Dev Mode (Velo) > backend/intake.web.js > find
// sendOwnerNotificationTest > click the "Run" (play) icon next to the export
// > when it asks for parameters, enter ONE of:
//
//   Sample order (no CMS row needed; change addressedTo to test each value):
//   { "to": "you@example.com", "addressedTo": "employer" }
//
//   An existing Intakes row (uses that row's real stored data):
//   { "to": "you@example.com", "intakeId": "<_id from CMS > Intakes>" }
//
// The result shows { sent, sentTo, error }. Note: the first run creates a Wix
// Contact for the address you pass (Triggered Emails can only email a
// Contact) — delete it from Contacts afterwards if you don't want it kept.
export const sendOwnerNotificationTest = webMethod(Permissions.Admin, async (data) => {
  const to = String((data && data.to) || '').trim();
  if (!to) return { ok: false, error: 'Pass { "to": "you@example.com" } — the address to send the test to.' };

  let item;
  if (data.intakeId) {
    item = await wixData.get(INTAKES, data.intakeId, { suppressAuth: true });
    if (!item) return { ok: false, error: 'Intake not found: ' + data.intakeId };
  } else {
    const today = new Date();
    item = {
      _id: 'TEST-SAMPLE',
      fullName: 'TEST Customer',
      email: 'test.customer@example.com',
      phone: '5555550100',
      serviceTitle: 'Work / School Leave Note',
      dateFrom: today,
      dateTo: today,
      feedback: 'Sample symptoms text for the owner email test.',
      addressedTo: data.addressedTo || 'employer',
      orgName: 'Sample Organization',
      city: 'Sample City',
      province: 'Sample State',
      postalCode: '00000',
      gender: 'Female',
      dateOfBirth: '1990-05-17',
      rushUpsell: false,
      restrictions: '',
      restrictionsDuration: '',
      acknowledgment: true,
      amountPaid: 29,
      paymentRef: 'TEST-SAMPLE-REF',
      customerTz: 'America/New_York'
    };
  }

  return await notifyOwnerOfPayment(item, to);
});

// TEST-ONLY helper — lets you run markIntakePaidAndNotifyGHL from the Velo
// test panel without a real Wix Payments transaction, so the payment
// confirmation email can be verified before wiring/testing the actual
// backend/events.js webhook path. Permissions.Admin only, not reachable
// from the site frontend. Safe to delete once the real webhook is tested.
export const testMarkIntakePaid = webMethod(Permissions.Admin, async (data) => {
  return await markIntakePaidAndNotifyGHL(data.intakeId, data.paymentRef || `TEST-${Date.now()}`);
});

// ============================================================================
// LIVE-SITE TEST MODE
// ----------------------------------------------------------------------------
// Lets you test the full Step 2 → "payment" → email flow on the real,
// published site without a real Wix Payments transaction — useful for
// reproducing the "customer paid, owner/customer never got the email" reports
// end-to-end instead of guessing.
//
// HOW TO USE:
//   1. Flip TEST_MODE_ENABLED below to true and publish.
//   2. Go through the Get Started form on the live site like a real customer
//      (pick the SAME service that has been failing, e.g. a return-to-work /
//      fit-to-work product) up to the Pay button.
//   3. get-started-page-code.js detects test mode and, on Pay, skips Wix Pay
//      entirely and calls simulatePaymentSuccess() below instead — which runs
//      the exact same markIntakePaidAndNotifyGHL() code a real successful
//      payment triggers (via backend/events.js) in production.
//   4. Open that Intake record in CMS → Intakes right after: customerEmailSent,
//      customerEmailError, ownerEmailSent, ownerEmailError will show exactly
//      what happened and why, no digging through Site Monitoring logs needed.
//   5. Flip TEST_MODE_ENABLED back to false and publish again before real
//      customers use the site.
//
// IMPORTANT — this bypasses backend/events.js (the real Wix Pay webhook
// handler) on purpose, to isolate whether the bug is in the email-sending
// logic itself. If a test order here sends both emails fine, but a real paid
// order still doesn't, that points at events.js (or Wix Pay) instead — not at
// this function — and events.js is the next file to check.
//
// SAFETY: simulatePaymentSuccess is Permissions.Anyone (the live Pay button
// calls it with no login), but it no-ops unless TEST_MODE_ENABLED is true, so
// leaving this file published with the flag off is exactly as safe as before.
// Leaving the flag ON in production is NOT safe — anyone who knows (or grabs
// from network tools) an intakeId could mark it paid and trigger both emails
// without paying. Do not leave it on longer than the test session.
// ============================================================================
const TEST_MODE_ENABLED = false; // <-- flip to true to test, then back to false before real customers use the site

export const isTestModeEnabled = webMethod(Permissions.Anyone, async () => {
  return { enabled: TEST_MODE_ENABLED };
});

export const simulatePaymentSuccess = webMethod(Permissions.Anyone, async (intakeId) => {
  if (!TEST_MODE_ENABLED) {
    return { ok: false, error: 'TEST_MODE_DISABLED' };
  }
  console.log('[simulatePaymentSuccess] TEST MODE — simulating a successful payment for intake', intakeId);
  try {
    const result = await markIntakePaidAndNotifyGHL(intakeId, `TEST-${Date.now()}`);
    return { ok: true, ...result };
  } catch (e) {
    console.error('[simulatePaymentSuccess] TEST MODE — markIntakePaidAndNotifyGHL threw', intakeId, e);
    return { ok: false, error: String(e) };
  }
});