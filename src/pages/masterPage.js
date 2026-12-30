/**
 * FILE: masterPage.js (US Medical Notes)
 * Wires the chat-widget-usmn custom element (placed in the site Header)
 * to the AI backend. Runs once per page load, applies on every page.
 *
 * PERSISTENCE: conversation state (responseId, intakeId) and the visible
 * message history are saved to session storage (wix-storage) — survives a
 * refresh, clears when the tab closes, same pattern as the Get Started
 * form's draft-saving. Message TEXT only is restored, not attached files
 * (re-showing old file thumbnails isn't worth the storage/complexity).
 *
 * NEW CHAT: the widget's own "New Chat" button clears its visual state
 * immediately and dispatches 'newChat' — this file listens for that to
 * clear its own tracked state and the stored session data.
 *
 * ADDED (this pass — port from Canada's finished build, §14): captures the
 * visitor's own IANA timezone once per page load (same one-liner Get
 * Started's Step 2 uses) and passes it through to askAIChat as
 * customerTz, so the chatbot's live delivery-ETA line is stated in the
 * visitor's own local time instead of clinic time. Falls back to undefined
 * if the browser blocks it — aiChat.web.js/eta.web.js already handle that
 * by falling back to clinic time. Previously missing entirely — the US
 * chatbot had no ETA integration at all before this pass.
 *
 * ADDED (this pass — port from Canada's §11.5): wires the
 * support-widget-usmn custom element (the floating Support button, also
 * placed in the site Header so it shows on every page) to the new
 * backend/support.web.js. Entirely independent of the chat widget above —
 * no shared state, no shared conversation — just listens for its
 * 'submitSupport' event, calls the backend, and reports success/error back
 * onto the element via a `result-state` attribute. Previously the US site
 * had no support widget or wiring at all.
 *
 * REMOVED: the stale "notify GHL" reference in the payment-result comment
 * below (matches the cleanup already done on Canada's build) — GHL is no
 * longer called anywhere in this codebase (see backend/intake.web.js).
 */

import wixPayFrontend from 'wix-pay-frontend';
import { session } from 'wix-storage';
import { askAIChat } from 'backend/aiChat.web';
import { notifyPaymentAttempt } from 'backend/intake.web';
import { submitSupportRequest } from 'backend/support.web';

const LOGERR = (...a) => console.error('[masterPage]', ...a);

const KEY_RESPONSE_ID = 'usmn_chat_responseId';
const KEY_INTAKE_ID = 'usmn_chat_intakeId';
const KEY_HISTORY = 'usmn_chat_history';
const MAX_HISTORY = 40; // cap so session storage doesn't grow unbounded

let lastResponseId = null;
let intakeId = null;

function loadHistory() {
  try {
    const raw = session.getItem(KEY_HISTORY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function saveMessage(role, text) {
  if (!text) return;
  const history = loadHistory();
  history.push({ role, text });
  while (history.length > MAX_HISTORY) history.shift();
  session.setItem(KEY_HISTORY, JSON.stringify(history));
}

function clearConversation() {
  session.removeItem(KEY_RESPONSE_ID);
  session.removeItem(KEY_INTAKE_ID);
  session.removeItem(KEY_HISTORY);
  lastResponseId = null;
  intakeId = null;
}

// Best-effort — undefined if the browser doesn't support it or blocks it.
// aiChat.web.js falls back to clinic time when this is missing.
function getCustomerTz() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch (e) {
    return undefined;
  }
}

$w.onReady(function () {
  const el = $w('#chatWidget');
  if (!el) {
    LOGERR('No element found with ID #chatWidget — check the element ID in the Editor Properties panel');
    return;
  }

  // Restore any prior conversation from this browser session.
  lastResponseId = session.getItem(KEY_RESPONSE_ID) || null;
  intakeId = session.getItem(KEY_INTAKE_ID) || null;
  const history = loadHistory();
  if (history.length > 0) {
    el.setAttribute('restore-messages', JSON.stringify(history));
  }

  el.on('newChat', () => {
    clearConversation();
  });

  el.on('sendMessage', async (event) => {
    el.setAttribute('bot-state', 'thinking');
    saveMessage('user', event.detail.text);

    let reply;
    try {
      reply = await askAIChat({
        text: event.detail.text,
        files: event.detail.files,
        previousResponseId: lastResponseId,
        intakeId: intakeId,
        customerTz: getCustomerTz()
      });
    } catch (e) {
      LOGERR('askAIChat call itself threw:', e);
      el.setAttribute('bot-state', 'error');
      return;
    }

    if (!reply || !reply.ok) {
      LOGERR('askAIChat returned a failure:', reply && reply.error);
      el.setAttribute('bot-state', 'error');
      return;
    }

    lastResponseId = reply.responseId;
    session.setItem(KEY_RESPONSE_ID, lastResponseId);

    if (reply.intakeId) {
      intakeId = reply.intakeId;
      session.setItem(KEY_INTAKE_ID, intakeId);
      console.log('[masterPage] lead captured, intakeId:', intakeId);
    }

    el.setAttribute('bot-reply', JSON.stringify({ text: reply.text }));
    saveMessage('bot', reply.text);

    // If create_payment_link fired this turn, open the real payment popup.
    if (reply.paymentAction && reply.paymentAction.paymentId) {
      console.log('[masterPage] opening payment popup, paymentId:', reply.paymentAction.paymentId);
      try {
        const result = await wixPayFrontend.startPayment(reply.paymentAction.paymentId);
        // This result is for immediate chat feedback only — it is NEVER the
        // source of truth for "did they actually pay." The real "mark paid"
        // step only happens server-side in backend/events.js
        // (wixPay_onPaymentUpdate), same as the Get Started form.
        let followUp;
        if (result.status === 'Successful') {
          followUp = "Payment received! You're all set — we'll be in touch with your documentation shortly.";
        } else if (result.status === 'Pending') {
          followUp = "Your payment is processing — you'll get a confirmation email shortly.";
        } else if (result.status === 'Cancelled') {
          followUp = "No problem, the payment was cancelled. Let me know whenever you're ready to try again.";
          notifyPaymentAttempt({ intakeId, status: 'cancelled', source: 'AI Chat Widget' }).catch((e) => LOGERR('notifyPaymentAttempt failed:', e));
        } else {
          followUp = "That payment didn't go through. Want to try again, or would you prefer a team member follow up instead?";
          notifyPaymentAttempt({ intakeId, status: 'failed', source: 'AI Chat Widget' }).catch((e) => LOGERR('notifyPaymentAttempt failed:', e));
        }
        el.setAttribute('bot-reply', JSON.stringify({ text: followUp }));
        saveMessage('bot', followUp);
      } catch (e) {
        LOGERR('startPayment threw:', e);
        const followUp = "Something went wrong opening the payment window. Please try again in a moment.";
        el.setAttribute('bot-reply', JSON.stringify({ text: followUp }));
        saveMessage('bot', followUp);
      }
    }
  });

  // §11.5 — floating Support button. Fully independent of #chatWidget
  // above: its own element, its own backend call, no shared state.
  const supportEl = $w('#supportWidget');
  if (!supportEl) {
    LOGERR('No element found with ID #supportWidget — check the element ID in the Editor Properties panel');
    return;
  }

  supportEl.on('submitSupport', async (event) => {
    const { issue, email, city } = event.detail || {};

    let result;
    try {
      result = await submitSupportRequest({ issue, email, city });
    } catch (e) {
      LOGERR('submitSupportRequest call itself threw:', e);
      supportEl.setAttribute('result-message', 'Something went wrong sending your request. Please try again or email us directly.');
      supportEl.setAttribute('result-state', 'error');
      return;
    }

    if (!result || !result.ok) {
      LOGERR('submitSupportRequest returned a failure:', result && result.error);
      supportEl.setAttribute('result-message', (result && result.message) || 'Something went wrong sending your request. Please try again or email us directly.');
      supportEl.setAttribute('result-state', 'error');
      return;
    }

    supportEl.setAttribute('result-state', 'success');
  });
});