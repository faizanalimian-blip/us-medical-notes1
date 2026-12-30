/**
 * FILE: backend/catalog.web.js
 * Read-only lookups for the intake form dropdowns + rush upsell setting.
 * All permissions are read: ANYONE on these collections, so no suppressAuth needed here.
 *
 * ADDED: tiered day-count pricing (brief §3, US only). For the date-range
 * products — work-school-leave-note, school-exam-deferral-note and
 * gym-membership-cancellation — the number of days selected drives the price
 * tier: 1 day / 2–3 days / 4–7 days. Every other product (RTW clearance,
 * custom RTW, fit-to-fly) is a single consultation date and stays flat-priced
 * from its Services CMS row, exactly like Canada.
 *
 * CHANGED: gym-membership-cancellation added to TIERED_SLUGS (client wanted
 * the same per-day increase as the leave notes). On the $49 CMS base that is
 * $49 / $59 / $69. Nothing else needs to change: the aiChat price helper and
 * the Get Started page both read the tier list from this file.
 *
 * The Services CMS collection was reseeded (via MCP, 2026-09-22) to the 5
 * confirmed v2-brief products — the old 6-item draft catalog
 * (sick-note/medical-certificate/return-to-work-note/school-absence-note/
 * medical-forms/custom-documentation) is now isActive:false, kept for
 * history, not deleted. getServices() below needs no changes — it already
 * filters isActive:true — so it picks up the new 5 rows automatically:
 *   work-school-leave-note, school-exam-deferral-note,
 *   return-to-work-clearance, custom-return-to-work, fit-to-fly
 *
 * getTierPricing() is a webMethod so frontend page code (which can't import
 * plain functions from a .web.js backend file) can compute the same price
 * for display. computeServicePrice() is the plain version other backend
 * modules (aiChat.web.js) call directly.
 *
 * CHANGED (Oct 29, client request): day-based pricing REMOVED on the US site.
 * TIERED_SLUGS is now an empty list, so every service (leave notes, school
 * deferral, gym, unfit-to-fly and the single-date ones) charges exactly its
 * Services CMS price whatever the number of days, the same as Canada. Prices
 * themselves are set in the CMS. The tier code below (TIER_INCREMENTS,
 * incrementForDays, getTierPricing) is left in place and simply never fires
 * while the list is empty; to bring tiers back, put the slugs back in
 * TIERED_SLUGS. No change is needed in the Get Started page code (it reads
 * the empty list from getTierPricing()) or in payment.web.js (it charges the
 * amount already saved on the Intake). Publish together with the matching
 * flat-pricing aiChat.web.js.
 */

import { Permissions, webMethod } from 'wix-web-module';
import wixData from 'wix-data';

export const getServices = webMethod(Permissions.Anyone, async () => {
  const res = await wixData.query('Services')
    .eq('isActive', true)
    .ascending('sortOrder')
    .find();
  return res.items;
});

export const getAddressedToOptions = webMethod(Permissions.Anyone, async () => {
  const res = await wixData.query('AddressedToOptions')
    .eq('isActive', true)
    .ascending('sortOrder')
    .find();
  return res.items;
});

export const getRushUpsellSetting = webMethod(Permissions.Anyone, async () => {
  const item = await wixData.get('RushUpsellSettings', 'rush-upsell');
  return item; // { label, price, enabled }
});

// ---------- US-only tiered day-count pricing (brief §3) ----------

// The date-range products whose price depends on how many days are selected
// (§3: the number of days selected drives the price tier): the two leave
// notes plus gym membership / contract cancellation. Everything else is a
// single consultation date and ignores this entirely.
// Empty = no day-based pricing anywhere (see CHANGED Oct 29 in the header).
// Previously: ['work-school-leave-note', 'school-exam-deferral-note', 'gym-membership-cancellation']
export const TIERED_SLUGS = [];

// Client's model (confirmed): this is an INCREMENT on top of the service's
// own CMS price — same mechanism as the rush fee (a flat add-on), not a
// separate absolute price per tier. 1 day = no increase, 2–3 days = +$10,
// 4–7 days = +$20. On the $29 leave-note base that lands on $29 / $39 / $49
// (client's Sept 17 "FINAL" US pricing, brief §3); on the $49 gym base it
// lands on $49 / $59 / $69. Expressed as an increment so it stays correct if
// any tiered product's base price in the CMS ever changes.
const TIER_INCREMENTS = [
  { minDays: 1, maxDays: 1, increment: 0 },
  { minDays: 2, maxDays: 3, increment: 10 },
  { minDays: 4, maxDays: 7, increment: 20 }
];

export function isTieredSlug(slug) {
  return TIERED_SLUGS.includes(slug);
}

// `days` is expected to already respect the >7-day hard cap (brief §6 —
// not built yet, tracked separately). If an out-of-range value slips
// through anyway, this falls back to the top increment rather than
// returning an undefined price.
function incrementForDays(days) {
  const d = Math.max(1, Math.round(days) || 1);
  const band = TIER_INCREMENTS.find((b) => d >= b.minDays && d <= b.maxDays);
  return band ? band.increment : TIER_INCREMENTS[TIER_INCREMENTS.length - 1].increment;
}

// Plain function — for other backend modules (aiChat.web.js) to call
// directly, no webMethod network round-trip needed server-to-server.
export function computeServicePrice(service, days) {
  if (!service) return 0;
  if (isTieredSlug(service.slug)) return service.price + incrementForDays(days);
  return service.price;
}

// webMethod — frontend page code calls this once (like getServices) and
// adds the increment to the selected service's own price client-side, the
// same way it already adds the rush fee today. Keeps the same trust model
// the rest of this checkout already uses (base price + rush are both
// client-computed for display; the amount actually saved/charged always
// comes from this same shared logic, computed identically wherever it's
// called from).
export const getTierPricing = webMethod(Permissions.Anyone, async () => {
  return { tieredSlugs: TIERED_SLUGS, increments: TIER_INCREMENTS };
});