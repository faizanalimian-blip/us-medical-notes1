/**
 * FILE: Get Started page code (US Medical Notes)
 * Wix Velo — multistate box with states s1 (contact + service) and s2 (details + payment)
 *
 * This is the US port of Canada's finished Get Started page. US started from
 * an earlier build stage than Canada's pre-port state — it already had the
 * §3 tiered day-count pricing (priceForSelection/daysBetweenInclusive/
 * tierPricing, kept below EXACTLY as-is) but none of Canada's §4/§7/§14
 * work, which is what this pass adds:
 *  1. Added the 4 new Step 2 fields: City, State (dropdown), ZIP, Gender +
 *     Date of Birth. UPDATED (§4): these, plus Org Name, are now
 *     hard-required on every product — previously only addressedTo/dateFrom/
 *     dateTo/feedback were checked at all.
 *  2. Added a 7-day cap on the requested date range (dateFrom -> dateTo) —
 *     previously completely unenforced client-side. Same threshold the
 *     backend enforces in saveStep2Details, so this is instant client-side
 *     feedback, not the real gate — see the try/catch around saveStep2Details
 *     in handleStep2() for the authoritative RANGE_TOO_LONG handling.
 *  3. Past dates are no longer selectable on either date picker (minDate =
 *     today, set on load and re-synced on resume/restore). dateToInput's
 *     minDate tracks dateFromInput's value live, so the end date can never
 *     be picked before the start date. As a defensive backstop (stale
 *     drafts, clock skew) getRangeStatus() also flags a reversed range
 *     (dateTo before dateFrom) as invalid.
 *  4. ADDED: single-date-only UI branching for the 3 non-leave-note products
 *     (return-to-work-clearance, custom-return-to-work, fit-to-fly) — see
 *     SINGLE_DATE_SLUGS/isSingleDateProduct()/applyProductUIBranching().
 *     work-school-leave-note and school-exam-deferral-note keep the full
 *     date-range picker (unchanged, ≤7 days, tiered pricing untouched).
 *  5. ADDED: Custom RTW-only restrictions fields (RESTRICTIONS_SLUGS),
 *     refund-policy acknowledgment checkbox (required on every product),
 *     and §8's on-page success screen (#orderConfirmedSection) — all
 *     ported unchanged in structure from Canada's build.
 *  6. ADDED (§14): live delivery-ETA line in #dateRangeErrorText once a
 *     valid date is selected, and the ETA shown on the success screen —
 *     both via the new backend/eta.web.js (getDeliveryEta), a straight
 *     copy of Canada's (same clinic, same clinician team — see that
 *     file's header for why).
 *  7. FIX (carried over from Canada — same root cause, fixed here from the
 *     start rather than reintroduced): DATE_IN_PAST and RANGE_REVERSED are
 *     included in the saveStep2Details error-display branch in
 *     handleStep2(), so a backend rejection always shows a visible message
 *     instead of only logging to the console with the Pay button silently
 *     re-enabling.
 *  8. UNCHANGED: the §3 tiered day-count pricing for work-school-leave-note /
 *     school-exam-deferral-note (priceForSelection, daysBetweenInclusive,
 *     tierPricing loaded via getTierPricing()) — preserved exactly as it
 *     was in the pre-port US code, just re-wired so it also fires on the
 *     date-range onChange handlers alongside the new §4 validation.
 *
 * CHANGED (split name): the single #fullNameInput is replaced by three inputs —
 *   #firstNameInput    text input, Step 1, REQUIRED
 *   #middleNameInput   text input, Step 1, optional
 *   #lastNameInput     text input, Step 1, REQUIRED
 * Old drafts / old unpaid intakes that only carry a fullName are split on
 * restore by setNameFields() (first word -> first, the rest -> last).
 *
 * ELEMENT IDS — new elements added by this version (same IDs as Canada's
 * build, per the client's note that the US form fields/IDs are an exact
 * duplicate):
 *   #cityInput             text input, Step 2
 *   #provinceInput         DROPDOWN of US states (element ID kept as
 *                          "province" to match the duplicated Canada
 *                          element/ID — it holds a state, not a province)
 *   #postalCodeInput       text input, Step 2 (holds a ZIP code)
 *   #genderDropdown        dropdown, Step 2 — required
 *   #dobInput               DATE PICKER, Step 2 — required. Bounds set in
 *                          onReady (no future dates, nothing older than
 *                          ~120 years — "sane range" per the DOB rules).
 *   #dateRangeErrorText    text element, Step 2, collapsed by default —
 *                          DUAL-PURPOSE (§14): shows the >7-day / reversed
 *                          / past-date error in red when the dates are
 *                          invalid, and the delivery ETA in brand teal once
 *                          they're valid. Only one message is ever shown at
 *                          a time — see checkDateRange()/updateEtaText().
 *   #restrictionsInput          text input, Step 2 — Custom RTW only.
 *                                Required/shown only when the selected
 *                                service's slug is 'custom-return-to-work';
 *                                hidden and not required for every other
 *                                product. See applyProductUIBranching()/
 *                                needsRestrictionsFields().
 *   #restrictionsDurationInput  text input, Step 2 — same conditional
 *                                treatment as #restrictionsInput.
 *   #acknowledgmentCheckbox     checkbox, Step 2, required on every product
 *                                — the refund-policy acknowledgment. Label
 *                                text is typed directly in the editor.
 *   #dateToInput is now collapsed entirely (not just left blank) for the 3
 *   single-date products — see SINGLE_DATE_SLUGS/isSingleDateProduct().
 *
 * ADDED (§8 success screen): two sections instead of a redirect to a
 * separate page.
 *   #getStartedFormSection    container around the existing multi-state box
 *                             (Steps 1 & 2). Visible by default.
 *   #orderConfirmedSection    the §8 confirmation block. Collapsed by
 *                             default in onReady. Most of its copy is
 *                             static text typed directly in the editor —
 *                             only 2 elements inside it are set from code:
 *   #confirmationGreetingText   text — "Thank you, [First Name]. Your
 *                                request is in review."
 *   #confirmationEtaText        text — the §14 ETA line.
 * See showOrderConfirmed(), called from handleStep2() on a successful
 * payment. Previously this was a TODO — payment success just logged and
 * skipped a redirect ("redirect skipped for testing") with nothing shown
 * to the customer at all.
 *
 * CHANGED (new service): added "Unfit to Fly / Travel Letter" (slug
 * 'unfit-to-fly') on the date-range form. NO logic change was needed for the
 * range UI: any slug that is NOT in SINGLE_DATE_SLUGS automatically gets the
 * start + end date pickers, the 7-day cap, the reversed-range check and the
 * past-date block. 'unfit-to-fly' is deliberately NOT in SINGLE_DATE_SLUGS
 * (the existing 'fit-to-fly' stays single-date) and NOT in the tiered
 * pricing list in catalog.web.js, so it is one flat CMS price whatever the
 * number of days. Only the over-7-days wording (RANGE_ERROR_TEXT) changed: it
 * now names leave and unfit-to-fly. Requires the matching intake.web.js and
 * aiChat.web.js (same wording / new slug) to be published at the same time.
 *
 * CHANGED (Dec 31, client request): 'gym-membership-cancellation' is now a SINGLE-DATE
 *   product. Gyms usually want a long period (often 6 months), so a start/end
 *   range capped at 7 days confused customers. They now pick one date (today or
 *   later) and the clinician decides the period. #dateFromInput's label reads
 *   "Date needed" for this product only, see applyProductUIBranching().
 *   Publish together with the matching aiChat.web.js.
 */

import wixLocation from 'wix-location';
import { session } from 'wix-storage';
import { submitStep1, saveStep2Details, getIntakeById, notifyPaymentAttempt, isTestModeEnabled, simulatePaymentSuccess } from 'backend/intake.web';
import { createOrderPayment } from 'backend/payment.web';
import { getServices, getAddressedToOptions, getRushUpsellSetting, getTierPricing } from 'backend/catalog.web';
import { getDeliveryEta } from 'backend/eta.web';
import wixPayFrontend from 'wix-pay-frontend';
import { scrollTo } from 'wix-window-frontend';

const DRAFT_KEY = 'usmn_intake_draft';
const MAX_RANGE_DAYS = 7;
const MAX_AGE_YEARS = 120; // §4 DOB "sane range" — rejects impossible ages, not a minimum-age rule
// Exact wording per brief §20 — includes the real inbox, not a placeholder.
const RANGE_ERROR_TEXT = `For leave, unfit-to-fly or other date ranges longer than ${MAX_RANGE_DAYS} days, please email providers@usmedicalnotes.com with your dates and details.`;
const REVERSED_RANGE_ERROR_TEXT = `The end date can't be before the start date.`;

// Products that only ever need a single date (#dateFromInput) — #dateToInput
// is collapsed entirely for these, not just left optional. Every other
// product keeps the date-range picker (the 2 leave-note products and
// 'unfit-to-fly', which is intentionally NOT listed
// here so it gets a start + end date but stays one flat price).
const SINGLE_DATE_SLUGS = ['return-to-work-clearance', 'custom-return-to-work', 'fit-to-fly', 'gym-membership-cancellation'];
// Only Custom RTW asks the 2 extra restrictions questions.
const RESTRICTIONS_SLUGS = ['custom-return-to-work'];

// Gym only: with no end date next to it, "Date needed from" reads oddly.
const GYM_SLUG = 'gym-membership-cancellation';
const GYM_DATE_LABEL = 'Date needed';
let defaultDateFromLabel = null; // the editor's own label, remembered so other products get it back

function isSingleDateProduct(slug) {
  return SINGLE_DATE_SLUGS.includes(slug);
}

// FIX — Date Picker's .value setter only accepts a Date object or null, never
// a string (Wix SDK throws "must be of type date,null" otherwise). Restoring
// a saved draft or a resume-from-link intake hands back dates as ISO strings
// (JSON.stringify serializes a Date to one, and wix-data may too), and the
// old code assigned those strings straight to .value — silently failing to
// restore dateFromInput/dateToInput/dobInput on every reload or resume link.
// Always route a stored date value through this before writing it to a
// Date Picker's .value.
function toDateOrNull(v) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

// Fills the three name inputs from either the new split fields or a legacy
// fullName (old session drafts, old unpaid intakes opened via ?id= links).
function setNameFields(src) {
  let first = src.firstName, middle = src.middleName, last = src.lastName;
  if (!first && !last && src.fullName) {
    const parts = String(src.fullName).trim().split(/\s+/);
    first = parts.shift() || '';
    last = parts.join(' ');
    middle = '';
  }
  $w('#firstNameInput').value = first || '';
  $w('#middleNameInput').value = middle || '';
  $w('#lastNameInput').value = last || '';
}

function needsRestrictionsFields(slug) {
  return RESTRICTIONS_SLUGS.includes(slug);
}
const ERROR_COLOR = '#D6483E';
const INFO_COLOR = '#0E8A6F'; // brand teal, matches the rest of the site
const LOG = (...args) => console.log('[GetStarted]', ...args);
const LOGERR = (...args) => console.error('[GetStarted]', ...args);

let services = [];
let selectedService = null;
let currentIntakeId = null;
let rushSetting = null;
let tierPricing = null; // { tieredSlugs: [...], increments: [{minDays,maxDays,increment}, ...] } — §3, unchanged from pre-port US code

// See the FIXED comment where this is used (onReady) for the full story —
// short version: build "today" from UTC midnight of the browser's own
// local calendar day (not local midnight) so it lines up with how the
// DatePicker element keys its day cells, then pull back one more day as a
// safety margin against any residual timezone edge case. Never let a real
// customer's own "today" get greyed out as unselectable again.
function computeMinSelectableDate() {
  const now = new Date();
  const floor = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  floor.setUTCDate(floor.getUTCDate() - 1);
  return floor;
}

$w.onReady(async function () {
  LOG('onReady start');

  services = await getServices();
  tierPricing = await getTierPricing();
  LOG('services loaded', services.length, 'tierPricing loaded', tierPricing);
  $w('#serviceDropdown').options = services.map(s => ({ label: s.title, value: s.slug }));

  $w('#continueButton').disable();
  $w('#payButton').disable();
  $w('#dateRangeErrorText').collapse();
  $w('#orderConfirmedSection').collapse(); // shown only after a successful payment — see showOrderConfirmed()
  // Real visibility per product is set by applyProductUIBranching() once a
  // service is known (handleStep1 / restoreFromLink / restoreDraft) — this
  // is just a clean default before that.
  $w('#restrictionsInput').collapse();
  $w('#restrictionsDurationInput').collapse();

  // Past dates are never valid for either picker. dateToInput's floor gets
  // raised further (to dateFromInput's value) as soon as a start date is
  // picked — see bindStep2Validation().
  //
  // FIXED (Sep 2026) — a real customer on the Canada site reported the
  // picker wouldn't let her select today's date at all, treating it as
  // already past — she had to email the order instead. Same bug applies
  // here on the US site, so this fix is mirrored. Root cause: the old code
  // here (`new Date(); .setHours(0,0,0,0)`) computed "today" at LOCAL
  // midnight. For every negative-UTC timezone (i.e. all of Canada/US),
  // local midnight is several hours AFTER that same calendar day's UTC
  // midnight — and the DatePicker element keys its calendar-day cells off
  // UTC-normalized dates, so that local-midnight minDate landed just past
  // "today"'s own cell, greying it out as unselectable. This only bites
  // negative-UTC-offset visitors, which is exactly why testing from Asia
  // (positive UTC offset) never reproduced it.
  // Fix: build minDate from UTC midnight of the browser's own local
  // calendar day (matches how the picker keys its cells) instead of local
  // midnight, then pull it back one extra day as a safety margin — so a
  // customer's real "today" can never again get bounced by a residual
  // timezone edge case. Per the client: never block a real order over
  // this — delivery is handled manually on their end regardless of when
  // the order lands.
  const today = computeMinSelectableDate();
  $w('#dateFromInput').minDate = today;
  $w('#dateToInput').minDate = today;

  // DOB bounds — no future dates, nothing older than ~120 years (§4 "sane range").
  const minDob = new Date(today);
  minDob.setFullYear(minDob.getFullYear() - MAX_AGE_YEARS);
  $w('#dobInput').maxDate = today;
  $w('#dobInput').minDate = minDob;

  bindStep1Validation();

  $w('#continueButton').onClick(handleStep1);
  $w('#payButton').onClick(handleStep2);
  $w('#backButton').onClick(handleBack);
  $w('#rushCheckbox').onChange(() => { updateTotal(); saveDraft(); checkDateRange(); });

  const resumeId = wixLocation.query.id;
  const resumed = resumeId ? await restoreFromLink(resumeId) : false;
  if (!resumed) await restoreDraft();
  LOG('onReady complete');
});

// ---------- Tiered pricing (§3, US only — unchanged from the pre-port code) ----------

// Inclusive day count between two date values (1 day selected on both ends
// = 1 day, not 0). Defensive against unparsable/missing dates — falls back
// to 1 day rather than producing NaN pricing.
function daysBetweenInclusive(dateFrom, dateTo) {
  if (!dateFrom || !dateTo) return 1;
  const from = new Date(dateFrom);
  const to = new Date(dateTo);
  if (isNaN(from.getTime()) || isNaN(to.getTime())) return 1;
  const fromUTC = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const toUTC = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  const days = Math.round((toUTC - fromUTC) / 86400000) + 1;
  return days > 0 ? days : 1;
}

// The base price for whatever is currently selected. For the two leave-note
// products this is the service's own CMS price PLUS a day-count increment
// (1 day = +$0, 2-3 days = +$10, 4-7 days = +$20) — the same "flat add-on"
// mechanism as the rush fee, not a separate absolute price per tier.
// Everything else (including the 3 single-date products) stays flat CMS
// price, unaffected.
function priceForSelection() {
  if (!selectedService) return 0;
  if (tierPricing && tierPricing.tieredSlugs.includes(selectedService.slug)) {
    const days = daysBetweenInclusive($w('#dateFromInput').value, $w('#dateToInput').value);
    const band = tierPricing.increments.find(b => days >= b.minDays && days <= b.maxDays);
    const increment = band ? band.increment : tierPricing.increments[tierPricing.increments.length - 1].increment;
    const price = selectedService.price + increment;
    LOG('priceForSelection: tiered', { slug: selectedService.slug, days, increment, price });
    return price;
  }
  return selectedService.price;
}

// Resumes the form from an emailed recovery link (?id=<intakeId>).
// Pulls straight from the CMS rather than session storage, since the link
// may be opened on a different device/browser than the one they started on.
// Returns true if successfully restored, false if the ID was invalid/not
// found (caller should fall back to restoreDraft() in that case).
async function restoreFromLink(intakeId) {
  const intake = await getIntakeById(intakeId);
  if (!intake) {
    LOG('resume link: intake not found, falling back to session storage', intakeId);
    return false;
  }

  // FIXED (Oct 2026) — same class of bug as restoreDraft()'s fix below: an
  // old/reused recovery link pointing at an ALREADY-PAID intake must never
  // be resumed into Step 2, or a fresh visit through that link would
  // overwrite the already-fulfilled order's details via saveStep2Details().
  // Recovery links are only ever emailed for still-unpaid abandoned
  // intakes, so this shouldn't fire in normal use — defense in depth for a
  // saved/reused old email. Falls back exactly like "not found" so the
  // caller's restoreDraft() runs its own (also now-guarded) fallback.
  if (intake.status !== 'Intake – Not Paid') {
    LOG('resume link: intake already paid, falling back to session storage', intakeId, intake.status);
    return false;
  }

  currentIntakeId = intake._id;

  setNameFields(intake);
  $w('#emailInput').value = intake.email || '';
  $w('#phoneInput').value = intake.phone || '';
  if (intake.serviceSlug) $w('#serviceDropdown').value = intake.serviceSlug;
  $w('#consentCheckbox').checked = true; // already consented in Step 1
  validateStep1();

  selectedService = services.find(s => s.slug === intake.serviceSlug);
  if (!selectedService) {
    LOGERR('resume link: service not found for slug', intake.serviceSlug);
    $w('#multiStateBox1').changeState('s1');
    return true;
  }

  $w('#serviceLabel').text = selectedService.title;
  $w('#serviceLabel2').text = selectedService.title;

  rushSetting = await getRushUpsellSetting();
  $w('#rushCheckbox').label = rushSetting.enabled
    ? `${rushSetting.label} (+$${rushSetting.price.toFixed(2)})`
    : rushSetting.label;
  $w('#rushCheckbox').checked = !!intake.rushUpsell;

  const addressedToOptions = await getAddressedToOptions();
  $w('#addressedToDropdown').options = addressedToOptions.map(o => ({ label: o.label, value: o.value }));

  if (intake.addressedTo) $w('#addressedToDropdown').value = intake.addressedTo;
  $w('#dateFromInput').value = toDateOrNull(intake.dateFrom);
  $w('#dateToInput').value = toDateOrNull(intake.dateTo);
  if (intake.dateFrom) $w('#dateToInput').minDate = new Date(intake.dateFrom);
  $w('#feedbackTextarea').value = intake.feedback || '';
  $w('#orgNameInput').value = intake.orgName || '';
  $w('#cityInput').value = intake.city || '';
  $w('#provinceInput').value = intake.province || '';
  $w('#postalCodeInput').value = intake.postalCode || '';
  if (intake.gender) $w('#genderDropdown').value = intake.gender;
  $w('#dobInput').value = toDateOrNull(intake.dateOfBirth);
  $w('#restrictionsInput').value = intake.restrictions || '';
  $w('#restrictionsDurationInput').value = intake.restrictionsDuration || '';
  $w('#acknowledgmentCheckbox').checked = !!intake.acknowledgment;

  bindStep2Validation();
  applyProductUIBranching(selectedService.slug);
  updateTotal();
  validateStep2();

  $w('#multiStateBox1').changeState('s2');
  saveDraft(); // sync into session storage too, so a same-device refresh still works
  LOG('resumed from link', intakeId);
  return true;
}

// ---------- Explicit event bindings (no string-guessing which method an element supports) ----------

function bindStep1Validation() {
  ['#firstNameInput', '#middleNameInput', '#lastNameInput', '#emailInput', '#phoneInput'].forEach(id => {
    safeBind(id, 'onInput', () => { validateStep1(); saveDraft(); });
  });
  safeBind('#serviceDropdown', 'onChange', () => { validateStep1(); saveDraft(); });
  safeBind('#consentCheckbox', 'onChange', () => { validateStep1(); saveDraft(); });
}

function bindStep2Validation() {
  safeBind('#addressedToDropdown', 'onChange', () => { validateStep2(); saveDraft(); });
  safeBind('#dateFromInput', 'onChange', () => {
    // Raise the "to" picker's floor to match — the end date can never be
    // picked before the newly-chosen start date.
    const fromVal = $w('#dateFromInput').value;
    if (fromVal) $w('#dateToInput').minDate = new Date(fromVal);
    validateStep2();
    updateTotal(); // dates drive price for the two tiered leave-note products
    saveDraft();
  });
  safeBind('#dateToInput', 'onChange', () => { validateStep2(); updateTotal(); saveDraft(); });
  safeBind('#feedbackTextarea', 'onInput', () => { validateStep2(); saveDraft(); });
  // Required (§4) — must re-run validateStep2() so the Pay button
  // enables/disables live as these are filled in, not just on next blur.
  safeBind('#orgNameInput', 'onInput', () => { validateStep2(); saveDraft(); });
  safeBind('#cityInput', 'onInput', () => { validateStep2(); saveDraft(); });
  safeBind('#provinceInput', 'onChange', () => { validateStep2(); saveDraft(); }); // dropdown, not text — onChange not onInput
  safeBind('#postalCodeInput', 'onInput', () => { validateStep2(); saveDraft(); });
  safeBind('#genderDropdown', 'onChange', () => { validateStep2(); saveDraft(); });
  safeBind('#dobInput', 'onChange', () => { validateStep2(); saveDraft(); });

  // Custom RTW-only fields — required only when shown (see
  // applyProductUIBranching()/needsRestrictionsFields()).
  safeBind('#restrictionsInput', 'onInput', () => { validateStep2(); saveDraft(); });
  safeBind('#restrictionsDurationInput', 'onInput', () => { validateStep2(); saveDraft(); });

  // Refund acknowledgment — required on every product.
  safeBind('#acknowledgmentCheckbox', 'onChange', () => { validateStep2(); saveDraft(); });
}

// Shows/hides the Step 2 elements that only apply to some products, and
// keeps #dateToInput's presence in sync with the selected product. Called
// whenever Step 2 becomes visible for a given service — Step 1 -> Step 2
// handoff (handleStep1), a resumed recovery link (restoreFromLink), and a
// restored session draft (restoreDraft) — so Step 2 always reflects the
// product actually selected rather than whatever was visible last time.
function applyProductUIBranching(slug) {
  if (isSingleDateProduct(slug)) {
    $w('#dateToInput').collapse();
  } else {
    $w('#dateToInput').expand();
  }

  if (defaultDateFromLabel === null) defaultDateFromLabel = $w('#dateFromInput').label;
  $w('#dateFromInput').label = slug === GYM_SLUG ? GYM_DATE_LABEL : defaultDateFromLabel;

  if (needsRestrictionsFields(slug)) {
    $w('#restrictionsInput').expand();
    $w('#restrictionsDurationInput').expand();
  } else {
    $w('#restrictionsInput').collapse();
    $w('#restrictionsDurationInput').collapse();
  }

  LOG('applyProductUIBranching', {
    slug,
    singleDate: isSingleDateProduct(slug),
    restrictions: needsRestrictionsFields(slug)
  });
}

// Rejects a missing/unparsable/future/implausible DOB — mirrors the backend
// check in intake.web.js so the Pay button gives instant feedback, but the
// backend's own check is what actually gates the save (never trust a
// browser-only check for this).
function isValidDob(value) {
  if (!value) return false;
  const d = new Date(value);
  if (isNaN(d.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (d.getTime() > today.getTime()) return false; // no future dates
  const minDate = new Date(today);
  minDate.setFullYear(minDate.getFullYear() - MAX_AGE_YEARS);
  if (d.getTime() < minDate.getTime()) return false; // implausibly old
  return true;
}

// Binds an event handler defensively — logs instead of crashing the whole page
// if an element ID is wrong or doesn't support the given event method.
function safeBind(id, eventName, handler) {
  try {
    const el = $w(id);
    if (typeof el[eventName] !== 'function') {
      LOGERR(`Element ${id} has no ${eventName}() method — check element type/ID in the editor`);
      return;
    }
    el[eventName](handler);
  } catch (e) {
    LOGERR(`Failed to bind ${eventName} on ${id}:`, e);
  }
}

function isEmailValid(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

// Best-effort — undefined if the browser doesn't support it or blocks it.
// getDeliveryEta() falls back to clinic time when this is missing. Shared
// by updateEtaText() (live Step 2 estimate) and handleStep2() (saved onto
// the order so the post-payment email/owner notification can use it
// server-side, where there's no browser to ask).
function getCustomerTz() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch (e) {
    return undefined;
  }
}

// §8 success screen. Called once payment actually succeeds. Fills the 2
// dynamic elements in #orderConfirmedSection (everything else in that
// section is static copy typed in the editor) and swaps the two sections'
// visibility. rush/name are already known client-side at this point, so no
// extra backend round-trip is needed for those — only the ETA needs a call,
// same getDeliveryEta() Step 2 already uses. Previously payment success just
// logged "redirect skipped for testing" with nothing shown to the customer.
async function showOrderConfirmed(rush) {
  const firstName = $w('#firstNameInput').value.trim() || 'there';
  $w('#confirmationGreetingText').text = `Thank you, ${firstName}. Your request is in review.`;

  const customerTz = getCustomerTz();

  try {
    const result = await getDeliveryEta({ rush, customerTz });
   // $w('#confirmationEtaText').text = (result && result.ok) ? result.message : '';
  } catch (e) {
    LOGERR('getDeliveryEta failed for the confirmation section:', e);
  //  $w('#confirmationEtaText').text = '';
  }

  $w('#getStartedFormSection').collapse();
  $w('#orderConfirmedSection').expand();
  LOG('showOrderConfirmed done', { firstName, rush });
}

function validateStep1() {
  const firstName = $w('#firstNameInput').value.trim();
  const lastName = $w('#lastNameInput').value.trim();
  const email = $w('#emailInput').value.trim();
  const phone = $w('#phoneInput').value.trim();
  const serviceSlug = $w('#serviceDropdown').value;
  const consent = $w('#consentCheckbox').checked;

  const valid = !!firstName && !!lastName && isEmailValid(email) && !!phone && !!serviceSlug && consent;
  LOG('validateStep1', { firstName: !!firstName, lastName: !!lastName, emailValid: isEmailValid(email), phone: !!phone, serviceSlug, consent, valid });
  valid ? $w('#continueButton').enable() : $w('#continueButton').disable();
  return valid;
}

// Returns { withinCap, diffDays, reversed } — diffDays is null if either
// date is missing/unparseable. reversed = dateTo falls before dateFrom,
// which the minDate wiring above should prevent from ever happening via the
// picker, but is still checked here defensively (stale drafts, clock skew,
// a restored resume link) — a negative diffDays used to slip past the
// "<= 7 days" check below and get wrongly treated as within-cap.
function getRangeStatus(dateFrom, dateTo) {
  if (!dateFrom || !dateTo) return { withinCap: true, diffDays: null, reversed: false };
  const fromTime = new Date(dateFrom).getTime();
  const toTime = new Date(dateTo).getTime();
  if (isNaN(fromTime) || isNaN(toTime)) return { withinCap: true, diffDays: null, reversed: false };
  const diffDays = Math.round((toTime - fromTime) / (1000 * 60 * 60 * 24));
  const reversed = diffDays < 0;
  return { withinCap: !reversed && diffDays <= MAX_RANGE_DAYS, diffDays, reversed };
}

// Shows/hides the dual-purpose #dateRangeErrorText element and returns
// whether the range is OK. Only judges the range itself — doesn't touch
// other fields' validity.
//   - reversed / over-cap  -> red error text, ETA fetch skipped
//   - a complete, valid range -> kicks off updateEtaText() (async — that
//     function does its own show/collapse once the ETA call resolves)
//   - incomplete (one or both dates still empty) -> collapsed, nothing to
//     show yet
function checkDateRange() {
  const singleDate = isSingleDateProduct(selectedService?.slug);
  const dateFrom = $w('#dateFromInput').value;
  // Single-date products have no #dateToInput in play at all — treat it as
  // absent regardless of any stale value left over from a prior product.
  const dateTo = singleDate ? '' : $w('#dateToInput').value;
  const { withinCap, diffDays, reversed } = getRangeStatus(dateFrom, dateTo);

  if (reversed) {
    showDateRangeMessage(REVERSED_RANGE_ERROR_TEXT, ERROR_COLOR);
  } else if (!withinCap) {
    showDateRangeMessage(RANGE_ERROR_TEXT, ERROR_COLOR);
  } else {
    // TEMP — the (dateFrom && (singleDate || dateTo)) -> updateEtaText()
    // branch that used to live here is removed while delivery-time
    // estimation is hidden from customer-facing surfaces. #dateRangeErrorText
    // is dual-purpose (see file header) — this way it's ONLY ever used for
    // real validation errors (the two branches above) and stays collapsed
    // the rest of the time, instead of also popping open with the ETA.
    // TO RESTORE: put back
    //   } else if (dateFrom && (singleDate || dateTo)) {
    //     updateEtaText();
    // as its own branch above this `else`.
    $w('#dateRangeErrorText').collapse();
  }

  LOG('checkDateRange', { singleDate, dateFrom, dateTo, diffDays, reversed, withinCap });
  return withinCap && !reversed;
}

function showDateRangeMessage(text, color) {
  $w('#dateRangeErrorText').text = text;
  $w('#dateRangeErrorText').style.color = color;
  $w('#dateRangeErrorText').expand();
}

// Guards against a stale response landing after a newer date/rush change —
// only the most recent call is allowed to update the UI.
let etaRequestToken = 0;

// TEMP — no longer called from checkDateRange() while delivery-time
// estimation is hidden from customer-facing surfaces (see the comment in
// checkDateRange() above). Left defined, unused, so restoring is a one-line
// change rather than rewriting this function from scratch.
//
// Fetches the §14 delivery ETA for the current dates/rush choice and shows
// it in #dateRangeErrorText (teal/info state). Safe to call repeatedly —
// callers don't need to worry about overlapping calls.
async function updateEtaText() {
  const rush = $w('#rushCheckbox').checked;
  const token = ++etaRequestToken;

  const customerTz = getCustomerTz();

  try {
    const result = await getDeliveryEta({ rush, customerTz });
    if (token !== etaRequestToken) return; // a newer call already superseded this one
    if (result && result.ok) {
      showDateRangeMessage(result.message, INFO_COLOR);
    } else {
      $w('#dateRangeErrorText').collapse();
    }
  } catch (e) {
    if (token !== etaRequestToken) return;
    LOGERR('updateEtaText failed:', e);
    $w('#dateRangeErrorText').collapse(); // fail quiet — this is an info line, not a blocking validation
  }
}

function validateStep2() {
  const singleDate = isSingleDateProduct(selectedService?.slug);
  const addressedTo = $w('#addressedToDropdown').value;
  const dateFrom = $w('#dateFromInput').value;
  const dateTo = singleDate ? '' : $w('#dateToInput').value;
  const dateToOk = singleDate || !!dateTo; // #dateToInput isn't required at all for single-date products
  const feedback = $w('#feedbackTextarea').value.trim();
  const gender = $w('#genderDropdown').value;
  const dob = $w('#dobInput').value;
  const dobOk = isValidDob(dob);
  const rangeOk = checkDateRange();

  // §4 — required on every product.
  const orgName = $w('#orgNameInput').value.trim();
  const city = $w('#cityInput').value.trim();
  const province = $w('#provinceInput').value;
  const postalCode = $w('#postalCodeInput').value.trim();

  // Custom RTW-only — required only when shown.
  const needsRestrictions = needsRestrictionsFields(selectedService?.slug);
  const restrictions = needsRestrictions ? $w('#restrictionsInput').value.trim() : '';
  const restrictionsDuration = needsRestrictions ? $w('#restrictionsDurationInput').value.trim() : '';
  const restrictionsOk = !needsRestrictions || (!!restrictions && !!restrictionsDuration);

  // Refund acknowledgment checkbox — required on every product.
  const acknowledged = $w('#acknowledgmentCheckbox').checked;

  const valid = !!addressedTo && !!dateFrom && dateToOk && !!feedback && !!gender && dobOk && rangeOk
    && !!orgName && !!city && !!province && !!postalCode && restrictionsOk && acknowledged;
  LOG('validateStep2', {
    singleDate, addressedTo, dateFrom, dateTo, dateToOk, feedbackLength: feedback.length, gender, dobOk, rangeOk,
    orgName: !!orgName, city: !!city, province: !!province, postalCode: !!postalCode,
    needsRestrictions, restrictionsOk, acknowledged, valid
  });
  valid ? $w('#payButton').enable() : $w('#payButton').disable();
  return valid;
}

// ---------- Draft persistence (session storage: survives refresh, clears on tab close) ----------

function saveDraft() {
  const draft = {
    state: $w('#multiStateBox1').currentState.id,
    currentIntakeId,
    selectedService,
    rushSetting,
    fields: {
      firstName: $w('#firstNameInput').value,
      middleName: $w('#middleNameInput').value,
      lastName: $w('#lastNameInput').value,
      email: $w('#emailInput').value,
      phone: $w('#phoneInput').value,
      serviceSlug: $w('#serviceDropdown').value,
      consent: $w('#consentCheckbox').checked,
      addressedTo: currentIntakeId ? $w('#addressedToDropdown').value : '',
      dateFrom: currentIntakeId ? $w('#dateFromInput').value : '',
      dateTo: currentIntakeId ? $w('#dateToInput').value : '',
      feedback: currentIntakeId ? $w('#feedbackTextarea').value : '',
      orgName: currentIntakeId ? $w('#orgNameInput').value : '',
      city: currentIntakeId ? $w('#cityInput').value : '',
      province: currentIntakeId ? $w('#provinceInput').value : '',
      postalCode: currentIntakeId ? $w('#postalCodeInput').value : '',
      gender: currentIntakeId ? $w('#genderDropdown').value : '',
      dob: currentIntakeId ? $w('#dobInput').value : '',
      restrictions: currentIntakeId ? $w('#restrictionsInput').value : '',
      restrictionsDuration: currentIntakeId ? $w('#restrictionsDurationInput').value : '',
      acknowledgment: currentIntakeId ? $w('#acknowledgmentCheckbox').checked : false,
      rushChecked: currentIntakeId ? $w('#rushCheckbox').checked : false
    }
  };
  session.setItem(DRAFT_KEY, JSON.stringify(draft));
  LOG('draft saved', draft.state);
}

function clearDraft() {
  session.removeItem(DRAFT_KEY);
  LOG('draft cleared');
}

async function restoreDraft() {
  const raw = session.getItem(DRAFT_KEY);
  if (!raw) {
    LOG('no draft found, starting fresh on s1');
    $w('#multiStateBox1').changeState('s1');
    return;
  }

  let draft;
  try {
    draft = JSON.parse(raw);
    LOG('draft found, restoring', draft.state);
  } catch (e) {
    LOGERR('draft JSON parse failed, starting fresh', e);
    $w('#multiStateBox1').changeState('s1');
    return;
  }

  // Restore Step 1 fields
  setNameFields(draft.fields);
  $w('#emailInput').value = draft.fields.email || '';
  $w('#phoneInput').value = draft.fields.phone || '';
  if (draft.fields.serviceSlug) $w('#serviceDropdown').value = draft.fields.serviceSlug;
  $w('#consentCheckbox').checked = !!draft.fields.consent;
  validateStep1();

  if (draft.state === 's2' && draft.currentIntakeId && draft.selectedService) {
    // FIXED (Oct 2026) — verify the restored intake hasn't already been
    // paid before resuming it. Real incident on the Canada site (same bug
    // applies here, so mirrored): a repeat customer's session storage kept
    // pointing at an intake from the day before that had ALREADY been paid
    // and emailed (Wix Pay's startPayment() can resolve "Pending" rather
    // than "Successful" on the frontend even though the order settles and
    // gets marked paid server-side moments later — clearDraft() only runs
    // on the "Successful" branch in handleStep2, so that stale pointer
    // survived). Resuming it meant her NEW order's saveStep2Details() call
    // overwrote that already-fulfilled record's fields in place — the old
    // (already-emailed) details vanished from CMS, replaced by the new
    // order's details, and the owner never got a notification for the new
    // order at all, since no new record was ever created for it. Checked
    // here instead of trusted blindly — if the restored intake is missing
    // or no longer "Intake – Not Paid", treat it exactly like there's no
    // step-2 draft to resume: the Step 1 fields (name/email/phone/service)
    // just restored above are kept so the customer doesn't have to retype
    // them, but we fall through to Step 1 so handleStep1() calls
    // submitStep1() fresh — which creates a genuinely NEW intake record
    // (submitStep1 only reuses an existing record when ITS OWN status is
    // still "Intake – Not Paid", so an already-paid record can never be
    // touched again).
    let restoredIntake = null;
    try {
      restoredIntake = await getIntakeById(draft.currentIntakeId);
    } catch (e) {
      LOGERR('restoreDraft: getIntakeById check failed, treating draft as stale', e);
    }

    if (!restoredIntake || restoredIntake.status !== 'Intake – Not Paid') {
      LOG('restoreDraft: stale/already-paid intake, discarding step 2 draft and starting fresh', draft.currentIntakeId, restoredIntake?.status);
      currentIntakeId = null;
      clearDraft(); // drop the stale pointer — a fresh submitStep1 call (via handleStep1) will save a new draft once Step 1 is submitted again
      $w('#multiStateBox1').changeState('s1');
      return;
    }

    // Restore Step 2 context WITHOUT re-calling submitStep1 — avoids a duplicate
    // lead being created in the Intakes collection on every refresh.
    currentIntakeId = draft.currentIntakeId;
    selectedService = draft.selectedService;
    rushSetting = draft.rushSetting;
    LOG('restoring step 2 for existing intakeId', currentIntakeId);

    $w('#serviceLabel').text = selectedService.title;
    $w('#serviceLabel2').text = selectedService.title;

    if (rushSetting) {
      $w('#rushCheckbox').label = rushSetting.enabled
        ? `${rushSetting.label} (+$${rushSetting.price.toFixed(2)})`
        : rushSetting.label;
    }

    const addressedToOptions = await getAddressedToOptions();
    $w('#addressedToDropdown').options = addressedToOptions.map(o => ({ label: o.label, value: o.value }));

    if (draft.fields.addressedTo) $w('#addressedToDropdown').value = draft.fields.addressedTo;
    $w('#dateFromInput').value = toDateOrNull(draft.fields.dateFrom);
    $w('#dateToInput').value = toDateOrNull(draft.fields.dateTo);
    if (draft.fields.dateFrom) $w('#dateToInput').minDate = new Date(draft.fields.dateFrom);
    $w('#feedbackTextarea').value = draft.fields.feedback || '';
    $w('#orgNameInput').value = draft.fields.orgName || '';
    $w('#cityInput').value = draft.fields.city || '';
    $w('#provinceInput').value = draft.fields.province || '';
    $w('#postalCodeInput').value = draft.fields.postalCode || '';
    if (draft.fields.gender) $w('#genderDropdown').value = draft.fields.gender;
    $w('#dobInput').value = toDateOrNull(draft.fields.dob);
    $w('#restrictionsInput').value = draft.fields.restrictions || '';
    $w('#restrictionsDurationInput').value = draft.fields.restrictionsDuration || '';
    $w('#acknowledgmentCheckbox').checked = !!draft.fields.acknowledgment;
    $w('#rushCheckbox').checked = !!draft.fields.rushChecked;

    bindStep2Validation();
    applyProductUIBranching(selectedService.slug);

    updateTotal();
    validateStep2();
    $w('#multiStateBox1').changeState('s2');
  } else {
    LOG('draft was step 1 only, staying on s1');
    $w('#multiStateBox1').changeState('s1');
  }
}

// ---------- Navigation ----------

function handleBack() {
  LOG('back button clicked');
  $w('#multiStateBox1').changeState('s1');
  validateStep1(); // re-check fields so Continue re-enables if already valid
  saveDraft();
  scrollTo(0, 500); // x=0 (no horizontal scroll), y=500px down the page
}

async function handleStep1() {
  if (!validateStep1()) {
    LOG('handleStep1 blocked — validation failed');
    return;
  }

  LOG('handleStep1 submitting');
  $w('#continueButton').disable();

  selectedService = services.find(s => s.slug === $w('#serviceDropdown').value);

  try {
    const result = await submitStep1({
      firstName: $w('#firstNameInput').value.trim(),
      middleName: $w('#middleNameInput').value.trim(),
      lastName: $w('#lastNameInput').value.trim(),
      email: $w('#emailInput').value.trim(),
      phone: $w('#phoneInput').value.trim(),
      serviceSlug: selectedService.slug,
      serviceTitle: selectedService.title,
      source: wixLocation.url
    });
    if (!result || result.ok === false) throw new Error((result && result.error) || 'submitStep1 rejected');
    currentIntakeId = result.intakeId;
    LOG('submitStep1 success, intakeId:', currentIntakeId);
  } catch (e) {
    LOGERR('submitStep1 failed', e);
    $w('#continueButton').enable();
    return;
  }

  $w('#serviceLabel').text = selectedService.title;
  $w('#serviceLabel2').text = selectedService.title;

  rushSetting = await getRushUpsellSetting();
  $w('#rushCheckbox').label = rushSetting.enabled
    ? `${rushSetting.label} (+$${rushSetting.price.toFixed(2)})`
    : rushSetting.label;
  $w('#rushCheckbox').checked = false;

  const addressedToOptions = await getAddressedToOptions();
  $w('#addressedToDropdown').options = addressedToOptions.map(o => ({ label: o.label, value: o.value }));

  bindStep2Validation();
  applyProductUIBranching(selectedService.slug);

  $w('#dateRangeErrorText').collapse();
  updateTotal();
  $w('#payButton').disable();
  $w('#multiStateBox1').changeState('s2');
  saveDraft();
  scrollTo(0, 500); // x=0 (no horizontal scroll), y=500px down the page
  LOG('moved to step 2');
}

function updateTotal() {
  const rushOn = rushSetting?.enabled && $w('#rushCheckbox').checked;
  const basePrice = priceForSelection(); // §3 — tiered for the 2 leave-note products, flat CMS price otherwise
  const total = basePrice + (rushOn ? rushSetting.price : 0);
  $w('#priceLabel').text = `$${basePrice.toFixed(2)}`;
  $w('#totalLabel').text = `$${total.toFixed(2)}`;
  LOG('total updated', { rushOn, basePrice, total });
}

async function handleStep2() {
  if (!validateStep2()) {
    LOG('handleStep2 blocked — validation failed');
    return;
  }

  const rushOn = rushSetting?.enabled && $w('#rushCheckbox').checked;
  const basePrice = priceForSelection();
  const total = basePrice + (rushOn ? rushSetting.price : 0);

  LOG('handleStep2 submitting', { rushOn, basePrice, total });
  $w('#payButton').disable();

  // 1) Save Step 2 field data first — this survives even if payment fails
  //    or the visitor abandons the popup. The backend re-checks the 7-day
  //    cap itself (RANGE_TOO_LONG) — that's the real gate, this client-side
  //    check is just for instant feedback.
  const singleDate = isSingleDateProduct(selectedService?.slug);
  const needsRestrictions = needsRestrictionsFields(selectedService?.slug);

  try {
    const saveResult = await saveStep2Details({
      intakeId: currentIntakeId,
      addressedTo: $w('#addressedToDropdown').value,
      dateFrom: $w('#dateFromInput').value,
      dateTo: singleDate ? '' : $w('#dateToInput').value,
      feedback: $w('#feedbackTextarea').value.trim(),
      orgName: $w('#orgNameInput').value.trim(),
      city: $w('#cityInput').value.trim(),
      province: $w('#provinceInput').value,
      postalCode: $w('#postalCodeInput').value.trim(),
      gender: $w('#genderDropdown').value,
      dateOfBirth: $w('#dobInput').value,
      restrictions: needsRestrictions ? $w('#restrictionsInput').value.trim() : '',
      restrictionsDuration: needsRestrictions ? $w('#restrictionsDurationInput').value.trim() : '',
      acknowledgment: $w('#acknowledgmentCheckbox').checked,
      rush: rushOn,
      amount: total,
      customerTz: getCustomerTz() // §14 — stored on the order so the post-payment email/owner notification can compute the ETA server-side
    });

    if (saveResult && saveResult.ok === false) {
      LOGERR('saveStep2Details rejected', saveResult.error);
      if (saveResult.error === 'RANGE_TOO_LONG') {
        $w('#dateRangeErrorText').text = saveResult.message || RANGE_ERROR_TEXT;
        $w('#dateRangeErrorText').expand();
      } else if (
        saveResult.error === 'DOB_INVALID' || saveResult.error === 'GENDER_REQUIRED' ||
        saveResult.error === 'CITY_REQUIRED' || saveResult.error === 'PROVINCE_REQUIRED' ||
        saveResult.error === 'POSTAL_CODE_REQUIRED' || saveResult.error === 'ORG_NAME_REQUIRED' ||
        saveResult.error === 'ACKNOWLEDGMENT_REQUIRED' || saveResult.error === 'RESTRICTIONS_REQUIRED' ||
        saveResult.error === 'RESTRICTIONS_DURATION_REQUIRED' ||
        saveResult.error === 'DATE_IN_PAST' || saveResult.error === 'RANGE_REVERSED' ||
        saveResult.error === 'INTAKE_ALREADY_PAID'
      ) {
        // Built in correctly from the start here — the equivalent bug on
        // Canada's build (DATE_IN_PAST/RANGE_REVERSED falling through with
        // no matching branch, leaving the rejection visible only in the
        // console log) is not reintroduced. Client-side validateStep2()/
        // checkDateRange() should already catch most of these and keep the
        // Pay button disabled — this is the defensive backstop for whatever
        // gets through anyway (stale draft, direct API call, clock skew).
        $w('#dateRangeErrorText').text = saveResult.message;
        $w('#dateRangeErrorText').style.color = ERROR_COLOR;
        $w('#dateRangeErrorText').expand();
      }
      $w('#payButton').enable();
      return;
    }
    LOG('saveStep2Details success');
  } catch (e) {
    LOGERR('saveStep2Details failed', e);
    $w('#payButton').enable();
    return;
  }

  // TEST MODE — see backend/intake.web.js's TEST_MODE_ENABLED flag. When it's
  // flipped on there, skip Wix Pay entirely and run the exact same
  // "payment succeeded" code path (markIntakePaidAndNotifyGHL) that a real
  // payment triggers via backend/events.js — lets the full form → email flow
  // be tested end-to-end on the live site with no real transaction. No-ops
  // (falls through to the real payment flow below) whenever the flag is off,
  // so this is safe to leave in permanently.
  let testModeOn = false;
  try {
    const tm = await isTestModeEnabled();
    testModeOn = !!tm.enabled;
  } catch (e) {
    LOGERR('isTestModeEnabled check failed', e);
  }

  if (testModeOn) {
    LOG('TEST MODE ON — skipping real payment for intake', currentIntakeId);
    try {
      const simResult = await simulatePaymentSuccess(currentIntakeId);
      LOG('simulatePaymentSuccess result', simResult);
      if (simResult.ok) {
        clearDraft();
        await showOrderConfirmed(rushOn);
        console.log('[TEST MODE] customerEmailSent:', simResult.customerEmailSent, '| ownerEmailSent:', simResult.ownerEmailSent, '— open this intake in CMS > Intakes for the full detail (customerEmailError / ownerEmailError etc).');
      } else {
        LOGERR('simulatePaymentSuccess returned not-ok', simResult.error);
        $w('#payButton').enable();
      }
    } catch (e) {
      LOGERR('simulatePaymentSuccess failed', e);
      $w('#payButton').enable();
    }
    return;
  }

  // 2) Create the Wix payment (amount is re-read from the saved intake on
  //    the backend, never trusted from this client call).
  let paymentId;
  try {
    const result = await createOrderPayment(currentIntakeId);
    paymentId = result.paymentId;
    LOG('createOrderPayment success', paymentId);
  } catch (e) {
    LOGERR('createOrderPayment failed', e);
    $w('#payButton').enable();
    return;
  }

  // 3) Open the Wix Payments popup — card, Apple Pay, Google Pay, and Stripe
  //    (if connected as a provider) all appear here based on site payment settings.
  //    NOTE: this result is for UI feedback only. The actual "mark paid + notify"
  //    step happens server-side in backend/events.js (wixPay_onPaymentUpdate),
  //    per Wix's own guidance — never trust this client-side result for business logic.
  try {
    const result = await wixPayFrontend.startPayment(paymentId);
    LOG('startPayment result', result.status);

    if (result.status === 'Successful') {
      clearDraft();
      await showOrderConfirmed(rushOn);
      LOG('payment successful — confirmation section shown');
    } else if (result.status === 'Pending') {
      LOG('payment pending — confirmation email/owner notification will fire once confirmed');
    } else if (result.status === 'Cancelled') {
      LOG('payment cancelled by user');
      $w('#payButton').enable();
      notifyPaymentAttempt({ intakeId: currentIntakeId, status: 'cancelled', source: 'Wix Get Started Form' }).catch((e) => LOGERR('notifyPaymentAttempt failed', e));
    } else {
      LOGERR('payment failed', result.status);
      $w('#payButton').enable();
      notifyPaymentAttempt({ intakeId: currentIntakeId, status: 'failed', source: 'Wix Get Started Form' }).catch((e) => LOGERR('notifyPaymentAttempt failed', e));
    }
  } catch (e) {
    LOGERR('startPayment threw', e);
    $w('#payButton').enable();
  }
}