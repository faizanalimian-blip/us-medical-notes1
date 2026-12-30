/**
 * FILE: backend/payment.web.js
 * Creates a Wix Pay payment for a given intake, using wix-pay-backend.
 * The frontend calls createOrderPayment(intakeId) to get a paymentId,
 * then opens the Wix Payments popup with wix-pay-frontend's startPayment().
 *
 * IMPORTANT: the amount must be read from the Intake record saved on the
 * backend (via saveStep2Details), never trusted from the client directly —
 * this prevents a malicious visitor from tampering with the price.
 *
 * ADDED — numeric guard on item.amountPaid: found while tracking down the
 * "[object Promise]" bug in aiChat.web.js/intake.web.js/eta.web.js (missing
 * await on cross-.web.js-file calls — see those files' own FIXED comments).
 * computeServicePrice() in catalog.web.js was one of the affected calls,
 * meaning `amount` in aiChat.web.js's executeToolCall could, before that
 * fix, have been a Promise object (or, after `+= rushSetting.price`, a
 * garbage string like "[object Promise]10") — and THIS function's only
 * existing check, `if (!item.amountPaid)`, does NOT catch either case: both
 * are truthy. That value would have been handed straight to
 * wixPayBackend.createPayment() as the actual charge amount. Whether that
 * ever completed a real bad charge depends on whether the Intakes
 * collection's amountPaid field is strictly Number-typed (in which case the
 * earlier wixData.update in saveStep2Details most likely threw instead of
 * saving it) — not something visible from this file alone, so rather than
 * assume it was harmless, this adds an explicit numeric check here too, as
 * a second line of defense that doesn't depend on the CMS field's exact
 * type config or on every upstream caller staying bug-free forever.
 *
 * CHANGED (split name): userInfo now uses the Intake's firstName / lastName
 * (middle name is not sent — Wix Pay only has first/last). Falls back to
 * splitting fullName for older intakes created before the name fields were split.
 */

import { Permissions, webMethod } from 'wix-web-module';
import wixData from 'wix-data';
import wixPayBackend from 'wix-pay-backend';

const INTAKES = 'Intakes';

export const createOrderPayment = webMethod(Permissions.Anyone, async (intakeId) => {
    const item = await wixData.get(INTAKES, intakeId, { suppressAuth: true });
    if (!item) throw new Error('Intake not found for payment: ' + intakeId);

    // Numeric guard — see ADDED note above. typeof/isFinite catches a Promise
    // object, a garbage string, NaN, 0, and negative values, none of which
    // `if (!item.amountPaid)` alone would have caught.
    if (typeof item.amountPaid !== 'number' || !isFinite(item.amountPaid) || item.amountPaid <= 0) {
        throw new Error(
            'Intake has no valid amount set (got ' + JSON.stringify(item.amountPaid) + ') — call saveStep2Details first'
        );
    }

    const itemName = item.rushUpsell ?
        `${item.serviceTitle} (Rush)` :
        item.serviceTitle;

    const legacyParts = (item.fullName || '').trim().split(/\s+/);

    const payment = await wixPayBackend.createPayment({
        items: [{
            name: itemName,
            price: item.amountPaid
        }],
        amount: item.amountPaid,
        currency: 'USD',
        userInfo: {
            firstName: item.firstName || legacyParts[0] || 'Customer',
            lastName: item.lastName || legacyParts.slice(1).join(' '),
            phone: item.phone,
            email: item.email
            //countryCode: 'US'
        }
    });

    // Link this Wix payment back to the intake record so the backend event
    // handler (events.js) can find the right record once payment completes.
    item.wixPaymentId = payment.id;
    await wixData.update(INTAKES, item, { suppressAuth: true });

    return { paymentId: payment.id };
});