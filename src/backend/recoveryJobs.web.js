/**
 * FILE: backend/recoveryJobs.web.js  (US Medical Notes)
 *
 * Runs on a schedule (see backend/jobs.config — every hour, on the hour,
 * UTC). Replaces GHL's wait/condition/email chain with a Wix Scheduled Job
 * + Triggered Email. Ported from Canada Medical Notes' identical job —
 * structure/logic are site-agnostic and unchanged; only RESUME_URL_BASE
 * points at this site's own domain.
 *
 * MULTI-TOUCH SEQUENCE: sends the SAME recoveryReminder Triggered Email at
 * increasing delays after consentTimestamp — 15min, 1h, 2h, 12h, 24h, 48h,
 * 3d, 4d (8 touches total). No new templates needed; only the timing/stage
 * logic lives here, per the existing decision to reuse one template for
 * every touch.
 *
 * The job itself only runs once an hour (see jobs.config), so short stages
 * (15min, 1h) won't fire at the exact minute — a 15-minute-old intake could
 * wait up to the next hourly tick before its first email goes out. Accepted
 * as-is per the client (no interest in a sub-hourly cron for this).
 *
 * lastReminderStage is a counter, not a flag: 0 (or unset) = no touches
 * sent yet, 1 = the 15min email went out, 2 = the 1h email went out, etc.,
 * up to 8 = all touches sent (excluded from future runs). Each run sends
 * AT MOST ONE stage per intake — the next one that's due — even if the
 * job missed a run and multiple thresholds have technically passed. That
 * keeps behavior predictable (no burst of emails at once after downtime)
 * at the cost of that intake's later stages landing later than nominal;
 * fine for this use case.
 *
 * WHAT IT DOES
 * Finds intakes that are still "Intake – Not Paid" and have a contactId
 * (set by submitStep1 in intake.web.js via appendOrCreateContact). For
 * each, works out how many touches have gone out (lastReminderStage) and
 * whether enough time has passed since consentTimestamp for the next one.
 * If so, sends it and increments the counter.
 *
 * PERMISSIONS: Permissions.Admin — never meant to be callable from the
 * frontend, only invoked internally by the Wix job scheduler per
 * backend/jobs.config.
 *
 * REQUIRED MANUAL SETUP (Studio side, still needed):
 *   1. Marketing & SEO > Automations > Triggered Emails > create one with
 *      ID "recoveryReminder" (Custom code / "send via code" type), paste in
 *      the template from recovery-email-template.html, and map these
 *      variables in the template editor: {{fullName}}, {{serviceTitle}},
 *      {{resumeUrl}}. This is a NEW template — unlike Canada's, it wasn't
 *      already confirmed working, since US never had this job before.
 *   2. backend/jobs.config (delivered alongside this file) needs to be
 *      present in this site's Backend folder for the schedule to take
 *      effect — see that file's own contents for the exact entry.
 *
 * NOTE: the client's original requirements doc mentioned "5 recovery
 * touches"; the cadence confirmed for Canada's build (and mirrored here)
 * is 8 (15min/1h/2h/12h/24h/48h/3d/4d).
 */

import { Permissions, webMethod } from 'wix-web-module';
import wixData from 'wix-data';
import { triggeredEmails } from 'wix-crm-backend';

const INTAKES = 'Intakes';
const RECOVERY_EMAIL_ID = 'recoveryReminder';
const RESUME_URL_BASE = 'https://www.usmedicalnotes.com/get-started';

// Stage N (1-indexed) fires this many minutes after consentTimestamp.
// Array index 0 = stage 1's delay, index 7 = stage 8's delay.
const STAGE_DELAYS_MINUTES = [
  15,    // stage 1: 15 minutes
  60,    // stage 2: 1 hour
  120,   // stage 3: 2 hours
  720,   // stage 4: 12 hours
  1440,  // stage 5: 24 hours
  2880,  // stage 6: 48 hours
  4320,  // stage 7: 3 days
  5760   // stage 8: 4 days
];

export const checkAbandonedIntakes = webMethod(Permissions.Admin, async () => {
  const now = Date.now();

  const results = await wixData.query(INTAKES)
    .eq('status', 'Intake – Not Paid')
    .isNotEmpty('contactId')
    .limit(100)
    .find({ suppressAuth: true });

  let dueCount = 0;
  let sentCount = 0;

  for (const item of results.items) {
    const stage = item.lastReminderStage || 0; // touches already sent

    if (stage >= STAGE_DELAYS_MINUTES.length) continue; // full sequence already sent

    const consentTime = new Date(item.consentTimestamp).getTime();
    if (isNaN(consentTime)) continue; // shouldn't happen, but don't crash the batch on one bad row

    const elapsedMinutes = (now - consentTime) / (1000 * 60);
    const nextStageDelay = STAGE_DELAYS_MINUTES[stage]; // delay for the NEXT stage to send

    if (elapsedMinutes < nextStageDelay) continue; // not due yet

    dueCount++;

    const variables = {
      fullName: item.fullName || 'there',
      serviceTitle: item.serviceTitle || 'your document',
      resumeUrl: `${RESUME_URL_BASE}?id=${item._id}`
    };

    try {
      await triggeredEmails.emailContact(RECOVERY_EMAIL_ID, item.contactId, { variables });

      item.lastReminderStage = stage + 1;
      await wixData.update(INTAKES, item, { suppressAuth: true });
      sentCount++;
      console.log(`[checkAbandonedIntakes] stage ${stage + 1} recovery email sent for intake`, item._id);
    } catch (e) {
      // Don't let one bad row (unsubscribed contact, etc.) stop the rest of the batch.
      console.error('[checkAbandonedIntakes] failed for intake', item._id, e);
    }
  }

  console.log(`[checkAbandonedIntakes] ${dueCount} intake(s) due this run (of ${results.items.length} unpaid with contact)`);

  return { ok: true, checked: results.items.length, due: dueCount, sent: sentCount };
});