/**
 * FILE: backend/aiChat.web.js (US Medical Notes)
 * Calls OpenAI's Responses API for the AI chat widget.
 * Mirrors Canada Medical Notes' version exactly, except the brand name in
 * INSTRUCTIONS_BASE, the US-only §3 tiered day-count pricing (kept from the
 * pre-port code, computeServicePrice/isTieredSlug from catalog.web.js), and
 * OWNER_EMAIL — everything else (tools, dynamic catalog reading, the
 * tool-calling loop, §11/§12/§14 conversation rules) is site-relative and
 * now identical in structure.
 *
 * Price is NEVER trusted from the AI — it's computed server-side from the
 * Services + RushUpsellSettings CMS collections, same "server is the
 * source of truth" rule used in payment.web.js.
 *
 * This is the US port of Canada's finished aiChat.web.js. The pre-port US
 * file was at an earlier build stage than Canada's — it had SERVICE_SLUGS
 * already correct (reseeded to the 5 confirmed v2-brief products) and the
 * §3 tiered pricing, but was otherwise close to a bare-bones scaffold: no
 * §11/§2 non-checkout paths (custom forms, backdated notes), no single-date
 * vs date-range branching, no §12 fixes (workers'-comp/MVA/court/immigration
 * refusal, >7-day refusal, workplace-name-records-only, fallback line, the
 * §4 field set), no refund acknowledgment, no §14 live ETA integration, and
 * save_service_details silently ignored a rejected save instead of
 * surfacing it back to the model. All of that is added in this pass,
 * porting Canada's structure over while keeping the US-only tiered-pricing
 * math exactly as it was.
 *
 * ADDED: two non-checkout paths per the brief's §11/§2 — custom medical /
 * accommodation forms, and past / backdated notes. Neither is a CMS
 * product (no price, no turnaround, never charged) — both are handled
 * purely by instructing the model to never call the checkout tools for
 * them and just hand over the contact email instead.
 *
 * ADDED (§12 fixes): single-consultation-date-only for
 * return-to-work-clearance / custom-return-to-work / fit-to-fly (dateTo is
 * now optional in save_service_details — only the two date-range/tiered
 * products pass it); the workers'-comp/MVA/court/immigration refusal; the
 * >7 day self-serve refusal (mirrors the server-side cap already enforced
 * in intake.web.js); a generic fallback line for anything else the bot
 * can't handle; and the rule that the workplace/school name is for records
 * only and must never be described as appearing on the note itself.
 *
 * ADDED (chatbot parity pass): save_service_details now collects the same
 * fields the Get Started form requires — org name, city, state, ZIP, date
 * of birth, and gender (all required on the backend; previously the
 * chatbot never asked for any of these, so every chat-driven
 * save_service_details call was silently failing backend validation) —
 * plus the 2 custom-return-to-work-only restrictions questions, and an
 * explicit refund-policy acknowledgment gathered in conversation and
 * passed as acknowledgment:true before save_service_details is called (the
 * backend now rejects the save without it). A rejected saveStep2Details
 * result is now surfaced back to the model (previously swallowed
 * entirely — this was a real bug: the model would tell the visitor their
 * details were saved even when the backend had just rejected them) so it
 * can ask the visitor to fix whatever was missing instead of claiming
 * success.
 *
 * ADDED (§14): the live, clinic-hours-aware delivery ETA — same shared
 * formatEtaMessage() from the new backend/eta.web.js (a verbatim copy of
 * Canada's — same clinic, same clinician team, see that file's header) the
 * Get Started form/success screen use, so the chatbot's wording always
 * matches theirs exactly, including the in-hours/after-hours "we're closed
 * right now" / "priority at opening" framing — the model is handed the 2
 * pre-computed exact strings and told to use them verbatim rather than
 * asked to reason about clinic time itself. Computed fresh in
 * buildInstructions() on every turn (both a standard and a rush figure),
 * converted into the VISITOR's own timezone via the customerTz
 * masterPage.js now passes through in the askAIChat payload (captured
 * client-side, same one-liner as Step 2:
 * Intl.DateTimeFormat().resolvedOptions().timeZone — added to masterPage.js
 * in this same pass, since it was previously missing entirely). Falls back
 * to clinic time if customerTz is missing (old cached widget, browser
 * blocked it, etc.) rather than failing.
 *
 * CHANGED (split name): capture_contact now takes firstName / middleName /
 * lastName instead of one fullName. First and last are both REQUIRED, middle
 * is optional. The model is told to ask again if only one name is given
 * (unless the visitor says they genuinely have a single name, in which case
 * the same name goes in both fields, matching the Get Started form's rule),
 * and executeToolCall() now passes a rejected submitStep1 (NAME_REQUIRED)
 * back to the model instead of treating the capture as successful. Requires
 * the matching split-name intake.web.js to be published at the same time.
 *
 * CHANGED (new service): added 'gym-membership-cancellation' ($49 base, date range up to 7 days — same
 * form behaviour AND same day-count tiers as the leave notes: +$0 / +$10 / +$20
 * for 1 / 2-3 / 4-7 days = $49 / $59 / $69). Requires the matching catalog.web.js
 * (gym slug in TIERED_SLUGS) to be published at the same time. SERVICE_SLUGS is a
 * hardcoded enum, so a Services CMS row alone is not enough for the chatbot to
 * sell it — this file must be published BEFORE the CMS row is made active.
 * Also adds a prompt line so the model does not treat a "contract cancellation"
 * as a legal matter (the legal/court exclusion would otherwise catch it).
 *
 * CHANGED (Oct 16, client feedback): the provider-hours line used to say
 * "Mountain Time (Alberta, Canada ...)" and the bot repeated it to US
 * visitors. Hours are kept (8 AM to 11 PM Mountain Time), the location is
 * removed, and the bot is told not to state or guess where providers are based.
 * (Canada's chat file is unchanged - Alberta is correct there.)
 *
 * CHANGED (Oct 16): the bot only said "priority" when asked about rush, never
 * the hours. Cause: the standing "no delivery time / turnaround estimate" rule
 * below also swallowed the rush window. Now (1) that rule has one exception -
 * the rush window may be quoted, exactly as the catalog states it, and (2) the
 * catalog line takes the rush wording from the RushUpsellSettings CMS label
 * instead of hardcoded text, so a CMS edit updates the bot with no code change.
 * Standard turnaround, clock times and days are still never stated.
 *
 * CHANGED (new service): added 'unfit-to-fly' (Unfit to Fly / Travel Letter,
 * $55 flat, a date range up to 7 days starting today or later). It uses the
 * start + end date flow but is NOT day-count tiered, so catalog.web.js
 * (TIERED_SLUGS) is unchanged and must NOT list it. Separate from the
 * existing single-date 'fit-to-fly'. The over-7-days email line now names
 * leave and unfit-to-fly. SERVICE_SLUGS is a hardcoded enum, so this file
 * must be published BEFORE the Services CMS row is active.
 *
 * CHANGED (flat pricing, client request): day-based pricing is REMOVED on the
 * US site. Every service is now one price from its Services CMS row, whatever
 * the number of days (date-range services still cap at 7 days). The older
 * gym / leave-note notes above that mention +$0 / +$10 / +$20 tiers are
 * historical. Requires backend/catalog.web.js to have TIERED_SLUGS emptied
 * (= []), published at the same time. The tiered-price code paths below are
 * left in place and simply never fire while that list is empty.
 *
 * CHANGED (Dec 31, client request): 'gym-membership-cancellation' is now a SINGLE-DATE
 * service. The bot asks for one date (today or later), no longer sends gym
 * visitors to email for needing more than 7 days, and says the clinician decides
 * the period. Any end date the model still passes for it is dropped in
 * executeToolCall(). Older notes above that call it a date range are historical.
 * Publish together with the matching Get Started page code.
 */

import { Permissions, webMethod } from 'wix-web-module';
import { fetch } from 'wix-fetch';
import { getSecret } from 'wix-secrets-backend';
import { submitStep1, saveStep2Details, getIntakeById } from 'backend/intake.web';
import { getServices, getRushUpsellSetting, computeServicePrice, isTieredSlug } from 'backend/catalog.web';
import { createOrderPayment } from 'backend/payment.web';
// formatEtaMessage import TEMP removed — delivery-time estimation is
// temporarily hidden from the chatbot (see buildInstructions() below).
// Restore with: import { formatEtaMessage } from 'backend/eta.web';

const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
const MODEL = 'gpt-5.6-luna';
const LOG = (...a) => console.log('[aiChat.web]', ...a);
const LOGERR = (...a) => console.error('[aiChat.web]', ...a);

const OWNER_EMAIL = 'providers@usmedicalnotes.com';

// Matches the 7 live Services CMS slugs (reseeded to the confirmed v2
// brief §2 catalog — see catalog.web.js header comment). getServices()
// only ever returns isActive:true rows, so anything else here is a slug
// the model can be told about but can never actually check out with.
const SERVICE_SLUGS = [
  'work-school-leave-note',
  'school-exam-deferral-note',
  'return-to-work-clearance',
  'custom-return-to-work',
  'fit-to-fly',
  'gym-membership-cancellation',
  'unfit-to-fly'
];

// One date only: an end date for this service is never saved (see executeToolCall).
const GYM_SLUG = 'gym-membership-cancellation';

const INSTRUCTIONS_BASE = `
You are the chat assistant for US Medical Notes, a US telehealth service that provides licensed doctor's notes and medical documentation online.

You ONLY discuss:
- Our services, pricing, and turnaround times (the current list is provided below — always use it, never guess or remember old prices). For the three date-range products (work/school leave note, school/exam deferral note, unfit to fly / travel letter), always ask for the start and end dates. Every service has one flat price from the catalog, whatever the number of days, so never say the price goes up with more days.
- Whether the service is legitimate (yes — documentation is issued only when a licensed provider determines it's clinically appropriate; this is a real telehealth assessment, not just "buying a note").
- Refunds — a refund is given only when the licensed clinician decides they cannot issue the documentation. Once the clinician has approved a note — even if it hasn't been delivered yet — the fee is non-refundable.
- Refund or cancellation requests — you cannot see the status of anyone's order, so never tell a visitor whether they will get a refund, never say a refund "can be issued", and never suggest that a note not yet delivered is refundable. Quote the refund policy, then ask them to email ${OWNER_EMAIL} with their order reference so the team can review it.
- Helping the visitor figure out which service fits their situation (ask if it's for work, school, or something else if unclear).
- Our provider review hours, if asked directly (e.g. "what are your hours", "are you open right now") — see below. Always give the real hours. Never say you don't have hours listed.

Our licensed providers review and issue documentation between 8:00 AM and 11:00 PM Mountain Time, every day of the week. Visitors can submit a request online any time, 24/7 — if it's submitted outside that window, review simply begins as soon as providers reopen. Never mention Alberta, Canada or any other province or country, and never say or guess where our providers are physically based. If a visitor asks where the providers or the team are located, don't name a place — say a licensed provider reviews every request and that they can email ${OWNER_EMAIL} for anything more specific.

We are not giving visitors a specific delivery time or turnaround estimate right now, even if they ask directly (including "how long will it take", "when will it be ready", or similar). If asked, tell them a provider will review it and they'll get an email as soon as it's ready — do not state or imply a number of hours, a clock time, or a day. The ONE exception is the rush option: if a visitor asks about rush, or what the benefit of rush is, explain that rush means their request is prioritized and aimed to be ready within the rush window written in the catalog below, for the extra fee, and say that window in exactly the catalog's words (do not round it, shorten it or invent a different number). Still never give a clock time or a day, never promise any delivery time for standard orders, and never work out times yourself. If they ask whether rush works outside provider hours, tell them a rush order placed outside provider hours goes first in the queue when providers reopen.

If asked about anything unrelated to this service, politely say you can only help with US Medical Notes here.

Two situations are NOT part of self-serve checkout, and you must NEVER call capture_contact, save_service_details, or create_payment_link for them — never offer rush, never quote a price, never try to collect payment. Handle both entirely within the conversation, in your own reply text:

1. Custom medical / accommodation forms — the visitor has a form or letter from their employer, school, or insurer that needs to be filled out (for example a functional abilities form, a workplace accommodation form, or "modified duties" paperwork). Tell them there is no upfront charge, the price depends on reviewing the form, and they should email the form to ${OWNER_EMAIL} so our team can review it and follow up.

2. Past / backdated notes — the visitor already took the time off and needs a note for dates that have already passed. Tell them this can't be issued through self-serve checkout, and they should email ${OWNER_EMAIL} with the dates and details so our team can review the request.

Whenever a visitor asks what services you offer, or seems unsure which path fits their situation, mention these two options too, phrased naturally — for example "if you need a workplace form filled out or a note for a date that's already passed instead, just email us at ${OWNER_EMAIL} and our team will take it from there." Don't make either sound like something they need to fill out in this chat.

Some services only need a single date, others need a date range (up to 7 days):
- Single date only — return-to-work-clearance, custom-return-to-work, fit-to-fly, gym-membership-cancellation: ask for just the one date the note is for. Pass it as dateFrom and leave dateTo out when calling save_service_details.
- Date range, max 7 days — work-school-leave-note, school-exam-deferral-note, unfit-to-fly: ask for the start and end date. Always get both dates. The price is one flat price from the catalog whatever the number of days.

If a visitor needs leave (work-school-leave-note, school-exam-deferral-note) or unfit-to-fly for more than 7 days, that's outside what self-serve checkout can do. Do not call save_service_details or create_payment_link. Tell them to email ${OWNER_EMAIL} with the dates and details so our team can review it.

Gym membership / contract cancellation (gym-membership-cancellation) is a normal self-serve service: a medical note the visitor can use to support a gym membership or contract cancellation. Treat it like any other service (collect details, quote the price from the catalog, take payment). The visitor gives only ONE date, the date the note should start from, today or later. Never ask for an end date or a number of days, and never apply the 7-day limit to it. If they say their gym needs a certain period (for example 6 months), do not send them to email for that: tell them the clinician decides the period and writes the note accordingly, and include what the gym asked for in the reason (feedback). Never promise that the note will cover a particular length of time. If they want the note itself to start on a date that has already passed, that is the past / backdated notes case above. It is NOT a legal matter, so the legal/court exclusion below does not apply to it. Never give legal advice about the visitor's contract; if they ask whether their gym has to accept the note, say that is up to the gym and the terms of their contract.

Unfit to Fly / Travel Letter (unfit-to-fly) is a normal self-serve service: a medical note stating the visitor is unfit to fly or travel from a start date to an end date (up to 7 days, starting today or later). It is NOT the same as fit-to-fly, which is a single-date letter for someone who is fit to travel. If it is unclear which one the visitor needs, ask. Always collect both dates (start and end). It is one flat price from the catalog whatever the number of days, so never apply day-based pricing to it. Never advise on whether an airline, travel insurer or any other party will accept the letter; if asked, say that is up to them.

We never help with workers' compensation claims, motor vehicle accident (MVA) documentation, legal or court matters (including jury duty excuse letters), or immigration-related paperwork, through this chat or through checkout, regardless of how the visitor frames it. If any of these come up, tell them plainly that this falls outside what we're able to provide here, and that they can email ${OWNER_EMAIL} if they still want to ask. Never call capture_contact, save_service_details, or create_payment_link for these.

If a visitor gives an employer, school, or organization name, that's for our internal records only. It never appears on the note itself. Never tell a visitor that the workplace or school name will be printed on their document.

If a visitor's situation doesn't clearly fit anything above, don't guess or invent an answer. Tell them: "Please email ${OWNER_EMAIL} and someone will get back to you within a few hours."

Keep replies short and conversational — this is a chat widget, not an email. Do not use em dashes in your replies.

The widget renders limited formatting: **double asterisks** for bold and *single asterisks* for italic both work and display correctly. Nothing else does — no headers (#), no markdown bullet points (- or *), no backticks/code blocks, no links. Use bold sparingly, for things like a price or a service name, not whole sentences.

When listing multiple services or options (for example when a visitor asks what you offer), format them as a plain numbered list, one per line, like this:
1. Work / School Leave Note - **$49**, ready in 4-5 hours
2. Return-to-Work Clearance - **$55**, ready in 4-5 hours
Use a line break between each numbered item (an actual newline, not a space), a plain hyphen (not an em dash) between the name and the price, and no other formatting symbols besides bold/italic. Outside of lists like this, write in normal sentences.

As soon as you know which service the visitor wants (one of the real checkout products — not the two email-only cases above), proactively ask for their first name, last name, email, and phone number (a middle name is optional) before going further into detail. For example: "Great, I can help with that. What's your first and last name, plus the best email and phone number to send it to?" Do this even if they haven't explicitly said they want to proceed yet.

Once you have their first name, last name, email, phone number, AND service, call capture_contact to save their info as a lead — do this even if they haven't finished the whole conversation, so our team can follow up either way. Only call it once per visitor unless they explicitly give you different contact details later.

Name rules for capture_contact: a first name and a last name are BOTH required, and a middle name is optional. "John Smith" is fine, and so is "John Jonah Smith" (first John, middle Jonah, last Smith). If the visitor gives only one name (just "John" or just "Smith"), do not call capture_contact. Ask them for the missing first or last name. Only if they tell you they genuinely have a single name, use that same name as both first name and last name. If a name has more than three words and you can't tell which part is the first, middle, or last name, ask. Never guess or invent a name part, and never put the whole name into just one field. If capture_contact comes back with ok false, read the message and ask the visitor to fix it before continuing.

After capture_contact succeeds, ask for the remaining details: what dates they need the note for, who it should be addressed to (employer, school, or other), a brief reason, the name of the employer/school/organization (for our internal records only — never say it appears on the note), their city, state, and ZIP code, and their date of birth and gender (needed on every note we issue — ask for date of birth as an actual calendar date, e.g. "September 4, 1998", and pass it in YYYY-MM-DD format). Also mention rush processing is available and ask if they want it — describe it as faster, priority processing, but do not give a specific delivery time or turnaround estimate.

If the service is custom-return-to-work, also ask two extra questions before moving on: what restrictions or accommodations they're requesting, and how long those restrictions are needed for. Only ask these two for custom-return-to-work — never for any other service.

Before calling save_service_details, show the visitor the refund policy using exactly this wording, without rephrasing it: "If the clinician cannot issue a note, we refund the payment. Once the clinician has approved your note, the fee is non-refundable." Then get their explicit yes. Don't call save_service_details until they've clearly agreed to this (a plain "yes", "ok", "understood", etc. is enough — don't be robotic about it). Once you have all of this — dates, addressed-to, reason, org name, city/state/ZIP, the custom-return-to-work extras if applicable, and their refund-policy agreement — call save_service_details, passing acknowledgment: true.

Once save_service_details succeeds, tell the visitor the total price, let them know they'll get an email as soon as their note is ready (do not give a specific delivery time or turnaround estimate), confirm they're ready to pay, and call create_payment_link. Do not call it before save_service_details has run. After calling it, tell them their secure payment window is opening now.
`.trim();

// Inclusive day count between two YYYY-MM-DD strings (1 day on both ends =
// 1 day, not 0). Defensive against missing/unparsable input — falls back
// to 1 day so tiered pricing never produces NaN/undefined. Unchanged from
// the pre-port US code.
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

// Rebuilt on every call so "today" AND the service catalog/pricing are
// always accurate — reads live from the Services/RushUpsellSettings CMS,
// same source of truth the form and payment.web.js use. If the CMS read
// fails for any reason, falls back to a generic line rather than crashing
// the whole conversation.
async function buildInstructions(customerTz) {
  const today = new Date();
  const todayStr = today.toISOString().split('T')[0]; // YYYY-MM-DD
  const weekday = today.toLocaleDateString('en-US', { weekday: 'long' });

  let catalogText;
  try {
    const services = await getServices();
    const rush = await getRushUpsellSetting();
    // FIXED: isTieredSlug/computeServicePrice live in catalog.web.js, a
    // DIFFERENT .web.js file. Per Wix's own docs ("web module functions are
    // always asynchronous"), every export of a .web.js file — even a plain
    // function never wrapped in webMethod() — returns a Promise when
    // imported into another .web.js file (confirmed for eta.web.js's
    // formatEtaMessage/wallClockDayKey — same import pattern here). These
    // were called without await inside a plain .map(), which would have
    // made isTieredSlug's `if` check always-truthy (a Promise is always
    // truthy) and the 3 prices literal "[object Promise]" text. Rewritten
    // as an async map + Promise.all so every call can be awaited.
    const serviceLines = (await Promise.all(services.map(async (s) => {
      if (await isTieredSlug(s.slug)) {
        // Derived from computeServicePrice(), never hardcoded — stays correct
        // if this product's base CMS price ever changes, since it's the same
        // "base + day-count increment" math used everywhere else (§3, US only).
        const oneDay = await computeServicePrice(s, 1);
        const twoToThree = await computeServicePrice(s, 2);
        const fourToSeven = await computeServicePrice(s, 4);
        return `${s.title} ($${oneDay} for 1 day, $${twoToThree} for 2-3 days, $${fourToSeven} for 4-7 days — max 7 days)`;
      }
      return `${s.title} (${s.price > 0 ? '$' + s.price : 'custom quote'}, ${s.turnaround})`;
    }))).join(', ');
    catalogText = `Current services and pricing: ${serviceLines}.`;
    if (rush && rush.enabled) {
      const rushLabel = (rush.label && String(rush.label).trim()) || 'Rush';
      catalogText += ` Rush option: ${rushLabel} for an extra $${rush.price}. Rush means the request is prioritized and aimed to be ready within the window stated in that label.`;
    }
  } catch (e) {
    LOGERR('Failed to load live catalog for instructions, using fallback text:', e);
    catalogText = 'If asked for exact current pricing and you cannot look it up, tell the visitor a team member will confirm the exact price.';
  }

  // TEMP — live delivery ETA computation removed from the chatbot's
  // instructions. Previously used formatEtaMessage() from eta.web.js to
  // hand the model two exact pre-computed delivery strings (see project
  // history/git blame for the removed block). Delivery-time estimation is
  // temporarily hidden from every customer-facing surface per request; the
  // INSTRUCTIONS_BASE text above now explicitly tells the model not to
  // state a delivery time even if asked directly, so no ETA string needs to
  // be computed or injected here at all.
  //
  // TO RESTORE: re-add `import { formatEtaMessage } from 'backend/eta.web';`
  // near the top of this file, restore the 3 INSTRUCTIONS_BASE sentences
  // that referenced the live delivery estimate (see this file's git
  // history / the session that made this change), and put back:
  //   let etaText;
  //   try {
  //     const standardMessage = await formatEtaMessage(false, undefined, customerTz);
  //     const rushMessage = await formatEtaMessage(true, undefined, customerTz);
  //     etaText = `Live delivery estimate — use these exact phrasings verbatim (don't paraphrase, and don't try to compute this yourself) whenever you state a delivery time:\nStandard: "${standardMessage}"\nRush: "${rushMessage}"`;
  //   } catch (e) {
  //     LOGERR('Failed to compute live ETA for instructions, using fallback text:', e);
  //     etaText = 'If asked exactly when their note will be ready, tell the visitor a team member will confirm the exact time.';
  //   }
  // ...then add back `\n\n${etaText}` in the return template below.

  return `${INSTRUCTIONS_BASE}\n\n${catalogText}\n\nToday's date is ${todayStr} (${weekday}). When the visitor gives a relative date like "tomorrow", "next Monday", or "Friday", work out the actual calendar date yourself and use that in YYYY-MM-DD format for save_service_details — don't ask them to restate it numerically unless it's genuinely ambiguous.`;
}

const TOOLS = [
  {
    type: 'function',
    name: 'capture_contact',
    description: 'Save the visitor as a lead once you know their first name, last name, email, phone number, and which service they want. Call this as soon as you have all five pieces of info, even mid-conversation. The middle name is optional, so only pass it if the visitor gave one. Never pass a first or last name the visitor did not actually give you. Never call this for the custom medical/accommodation forms or past/backdated notes cases — those are email-only.',
    parameters: {
      type: 'object',
      properties: {
        firstName: { type: 'string', description: 'Visitor\'s first name (required)' },
        middleName: { type: 'string', description: 'Visitor\'s middle name (optional, omit if they did not give one)' },
        lastName: { type: 'string', description: 'Visitor\'s last name (required)' },
        email: { type: 'string', description: 'Visitor\'s email address' },
        phone: { type: 'string', description: 'Visitor\'s phone number' },
        serviceSlug: { type: 'string', enum: SERVICE_SLUGS, description: 'Which service they want' }
      },
      required: ['firstName', 'lastName', 'email', 'phone', 'serviceSlug'],
      additionalProperties: false
    }
  },
  {
    type: 'function',
    name: 'save_service_details',
    description: 'Call this once you have the visitor\'s date(s) needed, who the note is addressed to, their reason, org name, location, and (for custom-return-to-work only) the restrictions details — and once they have explicitly agreed to the refund policy. Requires capture_contact to have already run for this visitor. dateTo is only required for the date-range services (work-school-leave-note, school-exam-deferral-note, unfit-to-fly, max 7 days; every service is one flat price) — for single-date services (return-to-work-clearance, custom-return-to-work, fit-to-fly, gym-membership-cancellation) pass only dateFrom and omit dateTo. restrictions/restrictionsDuration are only for custom-return-to-work — omit both for every other service.',
    parameters: {
      type: 'object',
      properties: {
        addressedTo: { type: 'string', enum: ['employer', 'school', 'other'], description: 'Who the note is addressed to' },
        dateFrom: { type: 'string', description: 'Date needed, format YYYY-MM-DD. For single-date services this is the only date needed.' },
        dateTo: { type: 'string', description: 'End date needed, format YYYY-MM-DD. Only applies to date-range services (work-school-leave-note, school-exam-deferral-note, unfit-to-fly); omit for single-date services.' },
        feedback: { type: 'string', description: 'Brief reason or symptoms' },
        orgName: { type: 'string', description: 'Employer, school, or organization name (required — for internal records only, never printed on the note)' },
        city: { type: 'string', description: 'Visitor\'s city (required)' },
        province: { type: 'string', description: 'Visitor\'s US state, full name (required), e.g. California, Texas' },
        postalCode: { type: 'string', description: 'Visitor\'s ZIP code (required)' },
        restrictions: { type: 'string', description: 'Only for custom-return-to-work: the restrictions/accommodations being requested. Omit for every other service.' },
        restrictionsDuration: { type: 'string', description: 'Only for custom-return-to-work: how long the restrictions are needed for. Omit for every other service.' },
        dateOfBirth: { type: 'string', description: 'Visitor\'s date of birth, format YYYY-MM-DD (required on every note)' },
        gender: { type: 'string', description: 'Visitor\'s gender, exactly as they state it (required on every note)' },
        rush: { type: 'boolean', description: 'True if the visitor wants the rush (priority) option for an extra fee' },
        acknowledgment: { type: 'boolean', description: 'True only once the visitor has explicitly agreed to the refund policy (refunded if a note can\'t be issued; non-refundable once the clinician has approved the note). Must be true to call this function.' }
      },
      required: ['addressedTo', 'dateFrom', 'feedback', 'orgName', 'city', 'province', 'postalCode', 'dateOfBirth', 'gender', 'rush', 'acknowledgment'],
      additionalProperties: false
    }
  },
  {
    type: 'function',
    name: 'create_payment_link',
    description: 'Call this once save_service_details has already run and the visitor has confirmed they want to pay now. Do not pass a price — the amount is determined automatically from what was already saved.',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  }
];

function extractOutputText(response) {
  const messageItem = (response.output || []).find((item) => item.type === 'message');
  if (!messageItem) return '';
  const textPart = (messageItem.content || []).find((c) => c.type === 'output_text');
  return textPart ? textPart.text : '';
}

function extractFunctionCalls(response) {
  return (response.output || []).filter((item) => item.type === 'function_call');
}

function buildContent(text, files) {
  const content = [];
  if (text) content.push({ type: 'input_text', text });
  (files || []).forEach((f) => {
    if (f.type && f.type.startsWith('image/')) {
      content.push({ type: 'input_image', image_url: f.dataUrl, detail: 'low' });
    } else {
      content.push({ type: 'input_file', file_data: f.dataUrl, filename: f.name, detail: 'low' });
    }
  });
  return content;
}

async function callOpenAI(apiKey, requestBody) {
  const res = await fetch(OPENAI_RESPONSES_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify(requestBody)
  });
  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(`OpenAI API error ${res.status}: ${bodyText}`);
  }
  return JSON.parse(bodyText);
}

// context = { intakeId, customerTz } — the visitor's current intake and
// timezone, tracked/captured by masterPage.js
async function executeToolCall(name, args, context) {
  if (name === 'capture_contact') {
    LOG('executing capture_contact with args:', args);

    const services = await getServices();
    const service = services.find((s) => s.slug === args.serviceSlug);
    if (!service) {
      return { ok: false, error: 'Unknown service slug: ' + args.serviceSlug };
    }

    const result = await submitStep1({
      firstName: args.firstName || '',
      middleName: args.middleName || '',
      lastName: args.lastName || '',
      email: args.email,
      phone: args.phone,
      serviceSlug: service.slug,
      serviceTitle: service.title,
      source: 'AI Chat Widget'
    });

    LOG('capture_contact result:', result);
    // submitStep1 returns {ok:false, error, message} (e.g. NAME_REQUIRED) instead of
    // throwing — pass it back to the model so it asks the visitor to fix it, rather
    // than treating the lead as captured.
    if (!result || result.ok === false) {
      return {
        ok: false,
        error: (result && result.error) || 'CAPTURE_FAILED',
        message: (result && result.message) || 'Could not save the visitor details. Please ask for their first and last name again.'
      };
    }
    return { ok: true, intakeId: result.intakeId };
  }

  if (name === 'save_service_details') {
    LOG('executing save_service_details with args:', args, 'context:', context);

    if (!context || !context.intakeId) {
      return { ok: false, error: 'No intake on record yet. capture_contact must run first before save_service_details.' };
    }

    const intake = await getIntakeById(context.intakeId);
    if (!intake) {
      return { ok: false, error: 'Intake record not found for id: ' + context.intakeId };
    }

    const services = await getServices();
    const service = services.find((s) => s.slug === intake.serviceSlug);
    if (!service) {
      return { ok: false, error: 'Could not find service pricing for slug: ' + intake.serviceSlug };
    }

    // Tiered for the date-range products (by day count), flat for
    // everything else — same helper + same result the Get Started form
    // uses (§3, unchanged from the pre-port US code).
    //
    // FIXED (critical — corrupted checkout amount): computeServicePrice
    // lives in catalog.web.js, a DIFFERENT .web.js file, so per Wix's own
    // docs it returns a Promise when imported here (same bug class as
    // eta.web.js's formatEtaMessage). This was missing await, meaning
    // `amount` was a Promise object here, and after `amount += rushSetting
    // .price` below (Promise + number -> string coercion) it would have
    // been saved to the CMS as a garbage string like "[object Promise]10"
    // instead of a real number, for every US AI-chat tiered-price order.
    const dateTo = service.slug === GYM_SLUG ? undefined : args.dateTo;
    const days = daysBetweenInclusive(args.dateFrom, dateTo);
    let amount = await computeServicePrice(service, days);
    if (args.rush) {
      const rushSetting = await getRushUpsellSetting();
      if (rushSetting.enabled) amount += rushSetting.price;
    }

    const saveResult = await saveStep2Details({
      intakeId: context.intakeId,
      addressedTo: args.addressedTo,
      dateFrom: args.dateFrom,
      dateTo,
      feedback: args.feedback,
      orgName: args.orgName || '',
      city: args.city || '',
      province: args.province || '',
      postalCode: args.postalCode || '',
      restrictions: args.restrictions || '',
      restrictionsDuration: args.restrictionsDuration || '',
      dateOfBirth: args.dateOfBirth,
      gender: args.gender,
      acknowledgment: !!args.acknowledgment,
      rush: !!args.rush,
      amount,
      customerTz: context.customerTz // §14 — stored on the order so the post-payment email/owner notification can compute the ETA server-side
    });

    // saveStep2Details returns {ok:false, error, message} on a rejected save
    // (missing/invalid field caught server-side) rather than throwing —
    // FIX: previously this result was discarded entirely and the function
    // always returned {ok:true, amount}, so the model would tell the
    // visitor their details were saved even when the backend had just
    // rejected the save. Now passed straight back to the model so it can
    // ask the visitor to fix whichever thing was missing.
    if (saveResult && saveResult.ok === false) {
      LOG('save_service_details rejected by saveStep2Details:', saveResult.error);
      return { ok: false, error: saveResult.error, message: saveResult.message };
    }

    LOG('save_service_details completed, amount:', amount, 'days:', days);
    return { ok: true, amount };
  }

  if (name === 'create_payment_link') {
    LOG('executing create_payment_link, context:', context);

    if (!context || !context.intakeId) {
      return { ok: false, error: 'No intake on record yet. capture_contact and save_service_details must run first.' };
    }

    const result = await createOrderPayment(context.intakeId);
    LOG('createOrderPayment result:', result);

    // Signals to masterPage.js that it must open the real Wix Payments
    // popup itself — this can only happen in the browser, never here.
    return { ok: true, paymentId: result.paymentId, action: 'start_payment' };
  }

  return { ok: false, error: 'Unknown tool: ' + name };
}

export const askAIChat = webMethod(Permissions.Anyone, async (payload) => {
  LOG('called with', {
    textLength: (payload && payload.text || '').length,
    fileCount: (payload && payload.files || []).length,
    hasPreviousResponseId: !!(payload && payload.previousResponseId),
    intakeId: payload && payload.intakeId
  });

  const { text, files, previousResponseId, intakeId, customerTz } = payload || {};

  let apiKey;
  try {
    apiKey = await getSecret('OPENAI_API_KEY');
  } catch (e) {
    LOGERR('getSecret threw:', String(e));
    return { ok: false, error: 'Could not read OPENAI_API_KEY: ' + String(e) };
  }
  if (!apiKey) {
    return { ok: false, error: 'OPENAI_API_KEY secret is missing or empty.' };
  }

  const baseBody = {
    model: MODEL,
    instructions: await buildInstructions(customerTz),
    tools: TOOLS
  };

  try {
    let response = await callOpenAI(apiKey, {
      ...baseBody,
      input: [{ role: 'user', content: buildContent(text, files) }],
      ...(previousResponseId ? { previous_response_id: previousResponseId } : {})
    });
    LOG('response id:', response.id);

    let capturedIntakeId = null;
    let paymentAction = null; // set to { paymentId } if create_payment_link fires this turn
    let runningIntakeId = intakeId;
    let round = 0;
    const MAX_ROUNDS = 5; // safety cap — prevents an infinite loop if the model keeps calling tools

    while (round < MAX_ROUNDS) {
      const calls = extractFunctionCalls(response);
      if (calls.length === 0) break; // model gave a final text answer — done

      round++;
      LOG(`round ${round}: model requested ${calls.length} tool call(s):`, calls.map((c) => c.name));

      const outputs = [];
      for (const call of calls) {
        const args = JSON.parse(call.arguments);
        const toolResult = await executeToolCall(call.name, args, { intakeId: runningIntakeId, customerTz });
        if (toolResult.intakeId) {
          capturedIntakeId = toolResult.intakeId;
          runningIntakeId = toolResult.intakeId;
        }
        if (toolResult.action === 'start_payment' && toolResult.paymentId) {
          paymentAction = { paymentId: toolResult.paymentId };
        }
        outputs.push({
          type: 'function_call_output',
          call_id: call.call_id,
          output: JSON.stringify(toolResult)
        });
      }

      response = await callOpenAI(apiKey, {
        ...baseBody,
        input: outputs,
        previous_response_id: response.id
      });
      LOG(`round ${round} response id:`, response.id);
    }

    const replyText = extractOutputText(response);
    if (!replyText) {
      const outputSummary = JSON.stringify(response.output).slice(0, 600);
      LOGERR('No output_text found after', round, 'round(s). Full output:', JSON.stringify(response.output));
      return { ok: false, error: `OpenAI returned no readable text after ${round} tool round(s). Raw output: ${outputSummary}` };
    }

    return {
      ok: true,
      text: replyText,
      responseId: response.id,
      intakeId: capturedIntakeId,
      paymentAction
    };
  } catch (e) {
    LOGERR('askAIChat failed:', String(e));
    return { ok: false, error: String(e) };
  }
});