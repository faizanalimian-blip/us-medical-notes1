/**
 * FILE: support-widget-usmn.js  (US Medical Notes)
 * Custom Element — the §11.5 "Floating Support button."
 *
 * Ported from Canada Medical Notes' identical element (structure/behavior
 * are site-agnostic and unchanged) with one deliberate difference: colors
 * are US's own blue brand (#2B5AE0 / #1E3FA8, matching chat-widget-usmn.js's
 * --blue/--blue-dark) instead of Canada's teal (#0e8a6f) — the two sites
 * use different primary colors, so this couldn't be copied byte-for-byte.
 *
 * Same architectural pattern as chat-widget-usmn.js: this element owns its
 * own open/closed UI state entirely internally (a Custom Element can't
 * import Velo backend modules directly), and talks to the hosting page
 * (masterPage.js) only through:
 *   - a dispatched 'submitSupport' event, {detail: {issue, email, city}},
 *     fired once the visitor submits the form and it passes basic
 *     client-side validation. This is NOT the real gate — never trust it
 *     alone — backend/support.web.js re-validates everything server-side.
 *   - a `result-state` attribute masterPage.js sets back on this element
 *     once the backend call resolves: "success" or "error" (with the
 *     error text, if any, in `result-message`).
 *
 * EMAIL-ONLY, NO LIVE CHAT (§11.5): unlike chat-widget-usmn.js this has no
 * conversation, no history, no AI — one form, one submit, one confirmation.
 *
 * PLACEMENT: add a Custom Element component to the site Header (same as
 * #chatWidget) so it appears on every page. Set its tag name to
 * support-widget-usmn (registered below) and its Velo ID to whatever you
 * like — masterPage.js's wiring below uses #supportWidget.
 *
 * STYLING: uses a Shadow DOM so the site's own CSS can't bleed in/out.
 * Colors match the site's own blue brand (#2B5AE0) used across
 * chat-widget-usmn.js and the site's email templates. The button is
 * positioned via `position: fixed` inside
 * its own shadow root — bottom-LEFT by default, specifically so it doesn't
 * overlap #chatWidget (which the brief implies sits bottom-right, the
 * usual chat-bubble spot) — change BUTTON_POSITION_CSS below to reposition.
 */

const BUTTON_POSITION_CSS = 'left: 20px; bottom: 20px;'; // e.g. 'right: 20px; bottom: 96px;' to sit above/beside the chat bubble instead

const TEMPLATE = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; font-family: 'wix madefor text', Arial, sans-serif; }

  .fab {
    position: fixed;
    ${BUTTON_POSITION_CSS}
    z-index: 999998;
    width: 52px;
    height: 52px;
    border-radius: 50%;
    background: #2B5AE0;
    color: #ffffff;
    border: none;
    box-shadow: 0 4px 16px rgba(43,90,224,0.35);
    cursor: pointer;
    font-size: 20px;
    font-weight: 800;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.15s ease;
  }
  .fab:hover { transform: scale(1.06); }
  .fab:active { transform: scale(0.96); }

  .panel {
    position: fixed;
    ${BUTTON_POSITION_CSS}
    margin-bottom: 68px;
    z-index: 999999;
    width: 300px;
    max-width: calc(100vw - 40px);
    background: #ffffff;
    border-radius: 14px;
    border: 0.5px solid #DEE6F5;
    box-shadow: 0 8px 28px rgba(43,90,224,0.22);
    overflow: hidden;
    display: none;
  }
  .panel.open { display: block; }

  .panel-header {
    background: #2B5AE0;
    color: #ffffff;
    padding: 14px 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .panel-header .title { font-weight: 800; font-size: 14px; letter-spacing: 0.01em; }
  .panel-header .close-btn {
    background: none; border: none; color: #ffffff; font-size: 18px;
    cursor: pointer; line-height: 1; padding: 2px 4px;
  }

  .panel-body { padding: 16px; }

  label {
    display: block; font-size: 11px; font-weight: 700; letter-spacing: 0.04em;
    text-transform: uppercase; color: #2B5AE0; margin: 10px 0 4px;
  }
  label:first-child { margin-top: 0; }

  textarea, input {
    width: 100%; border: 1px solid #DEE6F5; border-radius: 8px; padding: 8px 10px;
    font-size: 13.5px; color: #151A2E; resize: vertical; outline: none;
    font-family: inherit;
  }
  textarea:focus, input:focus { border-color: #2B5AE0; }
  textarea { min-height: 64px; }

  .error-text { color: #d6483e; font-size: 12px; margin-top: 8px; display: none; }
  .error-text.show { display: block; }

  .submit-btn {
    width: 100%; margin-top: 14px; background: #2B5AE0; color: #ffffff;
    border: none; border-radius: 8px; padding: 10px; font-size: 13.5px;
    font-weight: 700; cursor: pointer;
  }
  .submit-btn:disabled { opacity: 0.6; cursor: default; }

  .result-view { padding: 24px 16px; text-align: center; display: none; }
  .result-view.show { display: block; }
  .result-view .icon { font-size: 28px; margin-bottom: 8px; }
  .result-view .msg { font-size: 13.5px; color: #151A2E; line-height: 1.5; }
  .result-view .again-btn {
    margin-top: 14px; background: none; border: 1px solid #2B5AE0; color: #2B5AE0;
    border-radius: 8px; padding: 8px 14px; font-size: 12.5px; font-weight: 700;
    cursor: pointer; display: none;
  }
</style>

<button class="fab" title="Need help?">?</button>
<div class="panel">
  <div class="panel-header">
    <span class="title">Need help?</span>
    <button class="close-btn" title="Close">&times;</button>
  </div>
  <div class="panel-body">
    <div class="form-view">
      <label>What do you need help with?</label>
      <textarea class="issue-input" placeholder="Tell us what's going on..."></textarea>
      <label>Email</label>
      <input class="email-input" type="email" placeholder="you@example.com" />
      <label>City</label>
      <input class="city-input" type="text" placeholder="Your city" />
      <div class="error-text"></div>
      <button class="submit-btn">Send</button>
    </div>
    <div class="result-view">
      <div class="icon"></div>
      <div class="msg"></div>
      <button class="again-btn">Send another</button>
    </div>
  </div>
</div>
`;

class SupportWidget extends HTMLElement {
  static get observedAttributes() {
    return ['result-state'];
  }

  constructor() {
    super();
    this._shadow = this.attachShadow({ mode: 'open' });
    this._shadow.innerHTML = TEMPLATE;
    this._submitting = false;
  }

  connectedCallback() {
    this._fab = this._shadow.querySelector('.fab');
    this._panel = this._shadow.querySelector('.panel');
    this._closeBtn = this._shadow.querySelector('.close-btn');
    this._issueInput = this._shadow.querySelector('.issue-input');
    this._emailInput = this._shadow.querySelector('.email-input');
    this._cityInput = this._shadow.querySelector('.city-input');
    this._errorText = this._shadow.querySelector('.error-text');
    this._submitBtn = this._shadow.querySelector('.submit-btn');
    this._formView = this._shadow.querySelector('.form-view');
    this._resultView = this._shadow.querySelector('.result-view');
    this._resultMsg = this._shadow.querySelector('.msg');
    this._resultIcon = this._shadow.querySelector('.icon');
    this._againBtn = this._shadow.querySelector('.again-btn');

    this._fab.addEventListener('click', () => this._togglePanel());
    this._closeBtn.addEventListener('click', () => this._closePanel());
    this._submitBtn.addEventListener('click', () => this._handleSubmit());
    this._againBtn.addEventListener('click', () => this._resetForm());
  }

  // masterPage.js sets `result-state` ("success"/"error") once the backend
  // call resolves. _handleSubmit() below clears this attribute right before
  // every new submit specifically so that TWO FAILURES IN A ROW (same
  // "error" string both times) still fire this callback the second time —
  // setAttribute() to an unchanged value is a no-op otherwise, which would
  // leave the button stuck on "Sending…" forever after a repeat failure.
  attributeChangedCallback(name, oldVal, newVal) {
    if (name !== 'result-state' || !newVal) return;
    if (newVal === 'success') this._showSuccess();
    else if (newVal === 'error') this._showError(this.getAttribute('result-message') || 'Something went wrong. Please try again.');
  }

  _togglePanel() {
    this._panel.classList.contains('open') ? this._closePanel() : this._openPanel();
  }

  _openPanel() {
    this._panel.classList.add('open');
  }

  _closePanel() {
    this._panel.classList.remove('open');
    // Always leave the widget ready for a fresh request next time it's opened.
    if (this._resultView.classList.contains('show')) this._resetForm();
  }

  _isEmailValid(v) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  }

  // Client-side check only, for instant feedback — the real validation is
  // backend/support.web.js's job (never trust the browser alone).
  _handleSubmit() {
    if (this._submitting) return;

    const issue = this._issueInput.value.trim();
    const email = this._emailInput.value.trim();
    const city = this._cityInput.value.trim();

    if (!issue || !this._isEmailValid(email) || !city) {
      this._errorText.textContent = 'Please fill in all 3 fields with a valid email.';
      this._errorText.classList.add('show');
      return;
    }
    this._errorText.classList.remove('show');

    this._submitting = true;
    this._submitBtn.disabled = true;
    this._submitBtn.textContent = 'Sending…';

    // See attributeChangedCallback's comment above for why this clear matters.
    this.removeAttribute('result-state');
    this.removeAttribute('result-message');

    this.dispatchEvent(new CustomEvent('submitSupport', {
      detail: { issue, email, city },
      bubbles: true,
      composed: true
    }));
  }

  _showSuccess() {
    this._submitting = false;
    this._formView.style.display = 'none';
    this._resultView.classList.add('show');
    this._resultIcon.textContent = '✅';
    this._resultMsg.textContent = "Thanks — we've got your message and will follow up by email shortly.";
    this._againBtn.style.display = 'inline-block';
  }

  _showError(message) {
    this._submitting = false;
    this._submitBtn.disabled = false;
    this._submitBtn.textContent = 'Send';
    this._errorText.textContent = message;
    this._errorText.classList.add('show');
  }

  _resetForm() {
    this._issueInput.value = '';
    this._emailInput.value = '';
    this._cityInput.value = '';
    this._errorText.classList.remove('show');
    this._submitBtn.disabled = false;
    this._submitBtn.textContent = 'Send';
    this._resultView.classList.remove('show');
    this._formView.style.display = 'block';
    this.removeAttribute('result-state');
    this.removeAttribute('result-message');
  }
}

customElements.define('support-widget-usmn', SupportWidget);