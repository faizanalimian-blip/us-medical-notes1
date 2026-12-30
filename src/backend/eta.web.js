/**
 * FILE: backend/eta.web.js  (US Medical Notes)
 *
 * Single source of truth for the §14 delivery-ETA logic. Shared by every
 * surface the brief lists: Step 2 (pre-payment estimate), the success
 * screen, the confirmation email, and the chatbot — all four are supposed
 * to show the identical ETA, so the math lives here once instead of being
 * reimplemented per surface.
 *
 * IDENTICAL TO CANADA'S COPY OF THIS FILE — same clinic, same clinicians.
 * Per brief §14/§17, CLINIC_TZ/hours are one shared config confirmed by the
 * client (an Alberta-based team serving both sites), not a per-site value —
 * §13's "clinic-hours config differ" line refers to the OTHER things that
 * differ between sites (sender email, price list), not this. Only the
 * customer-facing email addresses named in intake.web.js differ (US:
 * providers@usmedicalnotes.com).
 *
 * CONFIG (client-confirmed Sept 18 — see brief §14/§17):
 *   Clinic hours: 08:00–23:00, America/Edmonton (Mountain time), 7 days.
 *   Standard turnaround: 5 hours. Rush turnaround: 2 to 3 hours (3 = promise).
 *   Business-hours-aware: if the order lands outside the window that would
 *   let it finish before close, the clock starts at the next clinic-open
 *   instead of literally "now" (so an 11:30pm order doesn't promise a
 *   3am note).
 *
 * USAGE
 *   Pre-payment (Step 2): getDeliveryEta({ rush, customerTz }) — orderTime
 *   defaults to "now", i.e. an estimate (payment hasn't happened yet).
 *   Post-payment (success screen / confirmation email / §18 rush timer):
 *   pass the real payment timestamp as orderTime so the estimate becomes
 *   the authoritative deadline — call computeEta() directly (exported
 *   below) from other backend files rather than round-tripping through
 *   the webMethod.
 *
 * TIMEZONE MATH
 *   No date library — Intl.DateTimeFormat with an IANA timeZone is used
 *   for all conversions (per the brief: "use IANA-zone conversion, never
 *   fixed offsets"), since the Mountain/Edmonton UTC offset itself changes
 *   twice a year with DST. zonedTimeToUtc() below is a standard
 *   single-iteration wall-clock -> real-instant conversion (the same
 *   technique date-fns-tz uses) — accurate except in the vanishingly rare
 *   case the target moment itself falls inside the ~1hr DST-transition
 *   window, which doesn't matter for a delivery estimate.
 *
 * NOTE ON DISPLAY WORDING: formatEtaForCustomer() below uses the
 * abbreviated zone name Intl gives (e.g. "MDT", "PDT") rather than the
 * brief's example prose ("Pacific — your local time"), since that reads
 * correctly for literally any IANA zone a visitor's browser reports, not
 * just the ones the brief's worked examples happened to name. Swap in a
 * friendly-name lookup table here if the client specifically wants the
 * word "Pacific" instead of "PDT".
 *
 * ADDED — §14's 4 exact copy variants (in-hours/after-hours × standard/
 * rush). Previously getDeliveryEta() only ever returned one of 2 generic
 * templates ("Estimated delivery: {day} by ~{time}." / "Rush: ready {day}
 * by ~{time}.") regardless of whether the order fell in-hours or
 * after-hours — so the "we're closed right now" / "priority at opening"
 * framing the brief specifically calls out for overnight orders never
 * appeared anywhere. The underlying time math (computeEta) was always
 * correct; this only affects the WORDING shown around that time.
 *
 * "In-hours" vs "after-hours" is decided by comparing the CLINIC-local
 * calendar day the order was placed on to the clinic-local calendar day
 * the resulting ETA falls on (see isInHours()) — same day = in-hours, next
 * day = after-hours. This also correctly handles an order placed just
 * before CLINIC_OPEN (e.g. 5am): computeEta() still resolves that to a
 * same-day ETA ("later today", per its own header comment), so it's
 * treated as in-hours too — saying "we're closed right now... tomorrow"
 * would be factually wrong there, since the note IS still coming today.
 *
 * formatEtaMessage() — the 4 exact strings, used by checkout (Step 2/4),
 * the success screen, and the chatbot (aiChat.web.js).
 * formatEtaValueForEmail() — same underlying state, but without the
 * "Estimated delivery:" / "Rush:" label prefix, because
 * payment-confirmation-template.html already prints a static "ESTIMATED
 * DELIVERY" heading above this value — repeating the label there would
 * read as a duplicate. Used by intake.web.js's markIntakePaidAndNotifyGHL.
 *
 * CHANGED (client request, Oct 16): rush turnaround is now "2 to 3 hours"
 * (was 2). RUSH_HOURS is the UPPER bound (3) and drives everything that is a
 * promise: the ready-by time shown to the customer, the stored deadline and
 * the last in-hours start time (close - 3h, so the rush cutoff moves from
 * 21:00 to 20:00 clinic time; later orders get the "priority at opening"
 * wording). RUSH_MIN_HOURS (2) is only used in the customer-facing wording.
 */

import { Permissions, webMethod } from 'wix-web-module';

const CLINIC_TZ = 'America/Edmonton';
const CLINIC_OPEN_HOUR = 8;   // 08:00
const CLINIC_CLOSE_HOUR = 23; // 23:00
const STANDARD_HOURS = 5;
const RUSH_MIN_HOURS = 2; // wording only ("within 2 to 3 hours")
const RUSH_HOURS = 3;     // upper bound: drives the ready-by time, deadline and cutoff

// Returns a Date whose UTC getters read as the wall-clock time in
// `timeZone` for the real instant `date`. (A "fake UTC" container — not a
// real instant, just a convenient way to do wall-clock field math with the
// built-in Date object.)
function wallClockIn(date, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false
  });
  const map = {};
  dtf.formatToParts(date).forEach(({ type, value }) => { map[type] = value; });
  const hour = map.hour === '24' ? '0' : map.hour; // some locales report midnight as "24"
  return new Date(Date.UTC(
    Number(map.year), Number(map.month) - 1, Number(map.day),
    Number(hour), Number(map.minute), Number(map.second)
  ));
}

// Converts a wall-clock time (y, mo, d, h, mi, s) in `timeZone` into the
// real UTC instant it represents. Single-iteration DST correction.
function zonedTimeToUtc(y, mo, d, h, mi, s, timeZone) {
  const guess = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  const zonedGuess = wallClockIn(guess, timeZone);
  const offsetMs = zonedGuess.getTime() - guess.getTime();
  return new Date(guess.getTime() - offsetMs);
}

// Core §14 algorithm:
//   hrs = rush ? RUSH_HOURS : STANDARD_HOURS
//   if orderTime (clinic-local) within [OPEN, CLOSE-hrs] -> orderTime + hrs   (today)
//   else -> next CLINIC_OPEN after orderTime, + hrs                          (tomorrow, or later today if before opening)
// Returns a real UTC Date (the promised-ready instant).
export function computeEta(rush, orderTime) {
  const now = orderTime instanceof Date ? orderTime : new Date();
  const hrs = rush ? RUSH_HOURS : STANDARD_HOURS;

  const wall = wallClockIn(now, CLINIC_TZ);
  const y = wall.getUTCFullYear();
  const mo = wall.getUTCMonth() + 1;
  const d = wall.getUTCDate();
  const minutesNow = wall.getUTCHours() * 60 + wall.getUTCMinutes();

  const openMin = CLINIC_OPEN_HOUR * 60;
  const closeMin = CLINIC_CLOSE_HOUR * 60;
  const latestStartMin = closeMin - hrs * 60; // last minute-of-day that still finishes before close

  if (minutesNow >= openMin && minutesNow <= latestStartMin) {
    // Enough clinic hours left today — ready `hrs` from now.
    return new Date(now.getTime() + hrs * 60 * 60 * 1000);
  }

  // Outside the window — clock starts at the next CLINIC_OPEN.
  // Before today's open -> today's open is still ahead (dayOffset 0).
  // At/after today's open already (just too late for `hrs` to fit before
  // close) -> the next occurrence of CLINIC_OPEN is necessarily tomorrow.
  const dayOffset = minutesNow < openMin ? 0 : 1;
  const nextOpenUtc = zonedTimeToUtc(y, mo, d + dayOffset, CLINIC_OPEN_HOUR, 0, 0, CLINIC_TZ);
  return new Date(nextOpenUtc.getTime() + hrs * 60 * 60 * 1000);
}

// Formats a UTC instant for display in the CUSTOMER's own timezone —
// "today by ~1:00pm (MDT)" / "tomorrow by ~10:00am (PDT)". Always carries a
// zone label; per the brief, never a bare time.
export function formatEtaForCustomer(etaUtc, customerTz, referenceNow) {
  const now = referenceNow instanceof Date ? referenceNow : new Date();
  const tz = customerTz || CLINIC_TZ;

  const timeStr = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true
  }).format(etaUtc);

  // Inlined (not a shared variable) so the object literal is typed
  // contextually against DateTimeFormatOptions — pulling it out into a
  // plain variable widens 'numeric'/'2-digit' to `string` and the Wix
  // editor's TS checker rejects it.
  const etaDay = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(etaUtc);
  const nowDay = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const dayWord = etaDay === nowDay ? 'today' : 'tomorrow';

  let zoneLabel = tz;
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' })
      .formatToParts(etaUtc)
      .find((p) => p.type === 'timeZoneName');
    if (part) zoneLabel = part.value;
  } catch (e) { /* fall back to the raw IANA id if the browser-supplied tz is somehow invalid */ }

  return `${dayWord} by ~${timeStr} (${zoneLabel})`;
}

function formatClockTime(date, timeZone) {
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(date);
}

// "Fri, Sep 26" in the given timezone — used by formatEtaMessage/
// formatEtaValueForEmail below to replace the old bare "today"/"tomorrow"
// wording (see their FIXED comments for why).
function formatClockDate(date, timeZone) {
  return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(date);
}

// Exported — intake.web.js's DATE_IN_PAST check reuses this so "is this date
// in the past" is judged by the same timezone-safe rule as everything else
// in §14, instead of a second, fixed-offset comparison drifting out of sync.
export function wallClockDayKey(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

// True if the order and its resulting ETA fall on the SAME clinic-local
// calendar day — see the header comment above for why this (not "was the
// clinic literally open at the instant they clicked") is the right test.
function isInHours(orderTime, etaUtc) {
  return wallClockDayKey(orderTime, CLINIC_TZ) === wallClockDayKey(etaUtc, CLINIC_TZ);
}

// Shared groundwork for both copy renderers below — the eta instant, the
// in/after-hours state, and every time string the 4 variants might need.
function computeEtaDetails(rush, orderTime, customerTz) {
  const now = orderTime instanceof Date ? orderTime : new Date();
  const etaUtc = computeEta(rush, now);
  const inHours = isInHours(now, etaUtc);
  const tz = customerTz || CLINIC_TZ;
  const timeStr = formatClockTime(etaUtc, tz);
  const dateStr = formatClockDate(etaUtc, tz);

  // Only the after-hours-rush variant needs this ("first in queue at
  // [OPEN]"). computeEta's rush branch is always nextOpenUtc + RUSH_HOURS,
  // so working backwards from etaUtc recovers nextOpenUtc without having to
  // duplicate computeEta's own open-time calculation here.
  let openTimeStr = null;
  if (!inHours && rush) {
    const openUtc = new Date(etaUtc.getTime() - RUSH_HOURS * 60 * 60 * 1000);
    openTimeStr = formatClockTime(openUtc, tz);
  }

  return { etaUtc, inHours, timeStr, openTimeStr, dateStr };
}

// §14's 4 exact customer-facing strings. Used by checkout (Step 2 live
// estimate + the success screen, via getDeliveryEta below) and the chatbot
// (aiChat.web.js's buildInstructions).
//
// FIXED (confirmed live on Canada's site, customer in Pakistan/UTC+5 —
// same shared logic applies here): these used to say a bare "today"/
// "tomorrow" — but inHours/!inHours is decided by comparing CLINIC-local
// calendar days (isInHours, above), while timeStr is already formatted in
// the CUSTOMER's own timezone. For a customer far enough ahead of clinic
// time, that mismatch is real: an order placed ~11am Edmonton time got a
// same-clinic-day ("today") 5-hour turnaround that landed at ~3am the
// customer's next calendar day — "Estimated delivery: today by ~3:09 AM"
// read as wrong/confusing from Pakistan, even though the elapsed-time math
// itself was correct. Swapped the ambiguous day-word for the actual
// customer-local calendar date (dateStr, e.g. "Fri, Sep 26") so the
// sentence is unambiguous everywhere in the world, regardless of which side
// of midnight clinic-local vs customer-local time falls on.
export function formatEtaMessage(rush, orderTime, customerTz) {
  const { inHours, timeStr, openTimeStr, dateStr } = computeEtaDetails(rush, orderTime, customerTz);

  if (inHours && !rush) return `Estimated delivery: by ~${timeStr} on ${dateStr} (your local time).`;
  if (inHours && rush) return `Rush: ready within ${RUSH_MIN_HOURS} to ${RUSH_HOURS} hours — by ~${timeStr} on ${dateStr} (your local time).`;
  if (!inHours && !rush) return `We're closed right now. Your note will be ready by ~${timeStr} on ${dateStr} (your local time).`;
  return `Rush (priority at opening): first in queue at ${openTimeStr} — ready by ~${timeStr} on ${dateStr} (your local time).`;
}

// Same 4 states, worded as a bare value (no "Estimated delivery:"/"Rush:"
// label) for the payment-confirmation email, which already has that label
// as a static heading in the template — see the header comment above.
// Same "today"/"tomorrow" -> explicit customer-local date fix as
// formatEtaMessage above.
export function formatEtaValueForEmail(rush, orderTime, customerTz) {
  const { inHours, timeStr, openTimeStr, dateStr } = computeEtaDetails(rush, orderTime, customerTz);

  if (inHours) return `by ~${timeStr} on ${dateStr} (your local time).`;
  if (!rush) return `We're closed right now — ready by ~${timeStr} on ${dateStr} (your local time).`;
  return `Rush — first in queue at ${openTimeStr}, ready by ~${timeStr} on ${dateStr} (your local time).`;
}

// getDeliveryEta({ rush, customerTz, orderTime? }) — called from Step 2 for
// the live pre-payment estimate (orderTime omitted -> "now"). Also usable
// post-payment by passing the real payment timestamp as orderTime, though
// success-screen/email code that already runs backend-side should prefer
// calling formatEtaMessage()/formatEtaValueForEmail() directly (see
// intake.web.js) rather than round-tripping through this webMethod.
export const getDeliveryEta = webMethod(Permissions.Anyone, async (data) => {
  const rush = !!(data && data.rush);
  const customerTz = data && data.customerTz;
  const orderTime = data && data.orderTime ? new Date(data.orderTime) : undefined;

  const etaUtc = computeEta(rush, orderTime);
  const message = formatEtaMessage(rush, orderTime, customerTz);

  return {
    ok: true,
    etaUtc: etaUtc.toISOString(),
    rush,
    message
  };
});