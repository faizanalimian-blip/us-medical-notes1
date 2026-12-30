/**
 * US MEDICAL NOTES — AI Chat Widget Custom Element
 * FILE: chat-widget-usmn.js (upload to Wix Custom Elements hosting)
 * Tag name: <chat-widget-usmn></chat-widget-usmn>
 *
 * ══════════════════════════════════════════════════════════════════════
 * VELO <-> ELEMENT BRIDGE (same pattern as quote-form-hod.js)
 * ══════════════════════════════════════════════════════════════════════
 *
 * VELO -> ELEMENT (el.setAttribute):
 *   'config'      JSON string, e.g. {"greeting":"Hi! ..."} — optional overrides
 *   'bot-reply'   JSON string, e.g. {"text":"...", "quickReplies":["Work","School"]}
 *                 Pushed in after Velo calls backend/aiChat.web.js and gets a reply.
 *   'bot-state'   "thinking" | "idle" | "error" — controls the typing indicator
 *                 and lets Velo signal a failed backend call.
 *
 * ELEMENT -> VELO (el.on in Velo page code):
 *   'sendMessage' detail: { text: string, files: [{name, type, size, dataUrl}] }
 *                 Fired when the visitor sends a message or taps a quick-reply
 *                 chip. Velo should call the backend, then push the reply back
 *                 via setAttribute('bot-reply', ...) and setAttribute('bot-state','idle').
 *   'chatOpened'  detail: {} — fired when the panel opens (first open only)
 *
 * Example Velo page code:
 *   const el = $w('#chatWidget');
 *   el.on('sendMessage', async (event) => {
 *     el.setAttribute('bot-state', 'thinking');
 *     try {
 *       const reply = await askAIChat(event.detail); // backend/aiChat.web.js
 *       el.setAttribute('bot-reply', JSON.stringify(reply));
 *     } catch (e) {
 *       el.setAttribute('bot-state', 'error');
 *     }
 *   });
 *
 * ══════════════════════════════════════════════════════════════════════
 * RESPONSIVE STRATEGY
 * ══════════════════════════════════════════════════════════════════════
 *   Desktop/laptop (>1024px): floating panel, bottom-right, 380x600.
 *   Tablet (641-1024px):      floating panel, slightly larger (420x640).
 *   Mobile (<=640px):         full-screen bottom-sheet takeover — floating
 *                             panels don't work on small screens.
 *
 *   Mobile-specific handling (in JS, not just CSS):
 *   - Body scroll is locked while the full-screen panel is open, restored on close.
 *   - window.visualViewport is used to keep the input row above the on-screen
 *     keyboard (a fixed-position panel does not resize with the keyboard by
 *     default on iOS/Android).
 *   - Input font-size is forced to 16px on mobile — anything smaller makes
 *     iOS Safari auto-zoom the page on focus, which is a well-known and
 *     easily-missed mobile bug.
 *   - Touch targets (attach/send/close buttons) are enlarged to 44x44px on
 *     mobile per standard accessibility/touch-target guidance.
 */
(function () {
  'use strict';

  const LOG = (...a) => console.log('[chat-widget-usmn]', ...a);
  const LOGERR = (...a) => console.error('[chat-widget-usmn]', ...a);

  // FIX — ported from Canada's widget, which had this and US's didn't: without
  // it, bot replies were dropped in via textContent, so the model's markdown
  // (**bold**, numbered lines with real newlines) showed up as literal
  // asterisks and ran together on one line instead of rendering as bold text
  // and separate list lines.
  // Minimal, safe markdown -> HTML for bot replies. Escapes everything first
  // (so the model's raw text can never inject markup), then re-introduces
  // ONLY <strong> for **bold** and <em> for *italic*. Nothing else is
  // supported on purpose — no links, no headers, no lists — since the model
  // is instructed to use plain numbered lines for lists, and .bubble already
  // has white-space:pre-wrap so real newlines render as line breaks without
  // any <br> conversion needed here.
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function formatBotText(text) {
    let out = escapeHtml(text);
    out = out.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>'); // **bold** first
    out = out.replace(/\*([^*]+?)\*/g, '<em>$1</em>');             // then remaining *italic*
    return out;
  }

  const TPL = document.createElement('template');
  TPL.innerHTML = /* html */ `
<style>
  @import url('https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap');

  * { box-sizing: border-box; margin: 0; padding: 0; }

  :host {
    all: initial;
    font-family: 'Poppins', sans-serif;
    --ink: #151A2E;
    --ink-soft: #5B6076;
    --paper: #F6F7F9;
    --paper-white: #FFFFFF;
    --border: #DEE6F5;
    --blue: #2B5AE0;
    --blue-dark: #1E3FA8;
    --blue-tint: #E9F0FF;
    --amber: #FBB325;
    --amber-dark: #B67C00;
    --radius-panel: 22px 22px 6px 22px;
  }

  .wrapper * { box-sizing: border-box; font-family: 'Poppins', sans-serif; }

  /* ---------- Launcher ---------- */
  .launcher {
    position: fixed;
    bottom: 28px;
    right: 28px;
    display: flex;
    align-items: center;
    gap: 10px;
    background: var(--blue);
    color: #fff;
    border: none;
    border-radius: 999px;
    padding: 14px 20px 14px 16px;
    cursor: pointer;
    box-shadow: 0 8px 24px rgba(43,90,224,0.32);
    font-size: 14.5px;
    font-weight: 500;
    transition: transform 0.18s ease, box-shadow 0.18s ease;
    z-index: 2147483000;
    touch-action: manipulation;
  }
  .launcher:hover { transform: translateY(-2px); box-shadow: 0 12px 28px rgba(43,90,224,0.4); }
  .launcher .dot {
    width: 8px; height: 8px; border-radius: 50%;
    background: var(--amber);
    flex-shrink: 0;
    box-shadow: 0 0 0 0 rgba(251,179,37,0.55);
    animation: usmn-pulse 2.2s infinite;
  }
  @keyframes usmn-pulse {
    0%   { box-shadow: 0 0 0 0 rgba(251,179,37,0.55); }
    70%  { box-shadow: 0 0 0 7px rgba(251,179,37,0); }
    100% { box-shadow: 0 0 0 0 rgba(251,179,37,0); }
  }
  .launcher.hidden { display: none; }
  .launcher .launcher-icon { display: none; width: 22px; height: 22px; }

  /* ---------- Panel ---------- */
  .panel {
    position: fixed;
    bottom: 24px;
    right: 24px;
    width: 380px;
    max-width: calc(100vw - 32px);
    height: 600px;
    max-height: calc(100vh - 48px);
    background: var(--paper-white);
    border-radius: var(--radius-panel);
    box-shadow: 0 24px 60px rgba(21,26,46,0.28);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    transform: scale(0.92) translateY(12px);
    opacity: 0;
    pointer-events: none;
    transition: transform 0.22s cubic-bezier(.2,.9,.3,1.2), opacity 0.18s ease;
    z-index: 2147483001;
  }
  .panel.open {
    transform: scale(1) translateY(0);
    opacity: 1;
    pointer-events: auto;
  }

  /* Tablet: a bit more room */
  @media (min-width: 641px) and (max-width: 1024px) {
    .panel { width: 420px; height: 640px; }
  }

  /* ---------- Header ---------- */
  .panel-header { background: var(--blue); color: #fff; padding: 20px 20px 16px; flex-shrink: 0; }
  .panel-header-top { display: flex; align-items: flex-start; justify-content: space-between; }
  .header-actions { display: flex; gap: 8px; flex-shrink: 0; }
  .panel-header h1 { font-weight: 600; font-size: 18px; line-height: 1.3; letter-spacing: -0.01em; }
  .panel-header p { font-size: 12.5px; color: rgba(255,255,255,0.82); margin-top: 4px; }
  .close-btn {
    background: rgba(255,255,255,0.16); border: none; color: #fff;
    width: 28px; height: 28px; border-radius: 50%; cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    flex-shrink: 0; transition: background 0.15s; touch-action: manipulation;
  }
  .close-btn:hover { background: rgba(255,255,255,0.28); }
  .close-btn svg { width: 14px; height: 14px; }

  .trust-row { display: flex; gap: 14px; margin-top: 12px; font-size: 11.5px; color: rgba(255,255,255,0.85); flex-wrap: wrap; }
  .trust-row span { display: flex; align-items: center; gap: 4px; }
  .trust-row svg { width: 12px; height: 12px; flex-shrink: 0; }

  /* ---------- Messages ---------- */
  .messages { flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 18px 16px; display: flex; flex-direction: column; gap: 12px; background: var(--paper); }
  .msg-row { display: flex; }
  .msg-row.bot { justify-content: flex-start; }
  .msg-row.user { justify-content: flex-end; }
  .msg-row.err .bubble { background: #FFF3E0; border-color: var(--amber); color: #7A5200; }

  .bubble { max-width: 82%; padding: 10px 14px; font-size: 14px; line-height: 1.5; white-space: pre-wrap; }
  .msg-row.bot .bubble { background: var(--paper-white); border: 1px solid var(--border); color: var(--ink); border-radius: 4px 16px 16px 16px; }
  .msg-row.user .bubble { background: var(--ink); color: #fff; border-radius: 16px 4px 16px 16px; }

  .file-chip { display: inline-flex; align-items: center; gap: 6px; background: rgba(255,255,255,0.15); border: 1px solid transparent; color: #fff; border-radius: 10px; padding: 6px 10px; font-size: 12.5px; margin-top: 6px; }
  .file-chip svg { width: 13px; height: 13px; flex-shrink: 0; }

  .chip-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; padding-left: 2px; }
  .chip {
    background: var(--paper-white); border: 1.5px solid var(--blue); color: var(--blue-dark);
    border-radius: 999px; padding: 7px 14px; font-size: 13px; font-weight: 500; cursor: pointer;
    font-family: inherit; transition: background 0.15s, color 0.15s; touch-action: manipulation;
  }
  .chip:hover { background: var(--blue); color: #fff; }

  .typing-row { display: flex; }
  .typing-bubble { background: var(--paper-white); border: 1px solid var(--border); border-radius: 4px 16px 16px 16px; padding: 12px 16px; display: flex; gap: 4px; }
  .typing-bubble span { width: 6px; height: 6px; border-radius: 50%; background: var(--ink-soft); opacity: 0.5; animation: usmn-bounce 1.2s infinite; }
  .typing-bubble span:nth-child(2) { animation-delay: 0.15s; }
  .typing-bubble span:nth-child(3) { animation-delay: 0.3s; }
  @keyframes usmn-bounce { 0%, 60%, 100% { transform: translateY(0); opacity: 0.5; } 30% { transform: translateY(-4px); opacity: 1; } }

  /* ---------- Attachment strip ---------- */
  .attach-strip { display: none; gap: 8px; padding: 10px 16px 0; background: var(--paper-white); border-top: 1px solid var(--border); overflow-x: auto; -webkit-overflow-scrolling: touch; }
  .attach-strip.show { display: flex; }
  .attach-thumb { position: relative; flex-shrink: 0; width: 52px; height: 52px; border-radius: 10px; background: var(--blue-tint); border: 1px solid #C7D9F7; display: flex; align-items: center; justify-content: center; color: var(--blue-dark); overflow: hidden; }
  .attach-thumb svg { width: 20px; height: 20px; }
  .attach-thumb img { width: 100%; height: 100%; object-fit: cover; }
  .attach-thumb .remove { position: absolute; top: -6px; right: -6px; width: 18px; height: 18px; background: var(--ink); color: #fff; border-radius: 50%; display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 11px; border: 2px solid var(--paper-white); touch-action: manipulation; }

  /* ---------- Input row ---------- */
  .input-area { padding: 12px 14px 14px; padding-bottom: calc(14px + env(safe-area-inset-bottom)); background: var(--paper-white); border-top: 1px solid var(--border); flex-shrink: 0; }
  .input-row { display: flex; align-items: flex-end; gap: 8px; background: var(--paper); border: 1.5px solid var(--border); border-radius: 22px; padding: 6px 6px 6px 14px; transition: border-color 0.15s; }
  .input-row:focus-within { border-color: var(--blue); }

  .attach-btn, .send-btn { flex-shrink: 0; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; border-radius: 50%; width: 34px; height: 34px; touch-action: manipulation; }
  .attach-btn { background: transparent; color: var(--ink-soft); }
  .attach-btn:hover { background: var(--border); }
  .attach-btn svg { width: 18px; height: 18px; }

  .input-row textarea { flex: 1; border: none; background: transparent; resize: none; font-family: inherit; font-size: 14px; color: var(--ink); padding: 6px 0; max-height: 90px; line-height: 1.4; }
  .input-row textarea:focus { outline: none; }
  .input-row textarea::placeholder { color: #9AA2AC; }

  .send-btn { background: var(--amber); color: #fff; }
  .send-btn:hover { background: var(--amber-dark); }
  .send-btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .send-btn svg { width: 15px; height: 15px; }

  .disclaimer { text-align: center; font-size: 10.5px; color: #9AA2AC; margin-top: 8px; }

  .messages::-webkit-scrollbar, .attach-strip::-webkit-scrollbar { width: 6px; height: 6px; }
  .messages::-webkit-scrollbar-thumb, .attach-strip::-webkit-scrollbar-thumb { background: #D5D9DD; border-radius: 3px; }

  /* ══════════════════════════════════════════════
     MOBILE: full-screen bottom-sheet takeover
     ══════════════════════════════════════════════ */
  @media (max-width: 640px) {
    .launcher {
      bottom: calc(20px + env(safe-area-inset-bottom));
      right: 20px;
      padding: 0;
      width: 56px;
      height: 56px;
      border-radius: 50%;
      justify-content: center;
    }
    .launcher .launcher-text { display: none; }
    .launcher .launcher-icon { display: block; }
    .launcher .dot { position: absolute; top: 10px; right: 10px; }

    .panel {
      /* dvh handles the mobile browser chrome/keyboard better than vh where supported */
      width: 100%;
      max-width: 100%;
      height: 100vh;
      height: 100dvh;
      max-height: 100vh;
      max-height: 100dvh;
      bottom: 0;
      right: 0;
      left: 0;
      border-radius: 0;
      transform: translateY(100%);
    }
    .panel.open { transform: translateY(0); }

    .panel-header { padding-top: calc(20px + env(safe-area-inset-top)); }

    /* Prevent iOS auto-zoom-on-focus: inputs must be >=16px */
    .input-row textarea { font-size: 16px; }

    /* Larger touch targets on mobile */
    .attach-btn, .send-btn { width: 44px; height: 44px; }
    .attach-btn svg { width: 20px; height: 20px; }
    .close-btn { width: 36px; height: 36px; }
    .close-btn svg { width: 16px; height: 16px; }
    .chip { padding: 9px 16px; font-size: 14px; }
  }
</style>

<div class="wrapper">
  <button class="launcher" id="launcher" aria-label="Open chat">
    <span class="dot"></span>
    <svg class="launcher-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
    <span class="launcher-text">Talk to us · same-day notes</span>
  </button>

  <div class="panel" id="panel">
    <div class="panel-header">
      <div class="panel-header-top">
        <div>
          <h1 id="greetingTitle">Hi, need a note today?</h1>
          <p>Licensed providers · Usually replies in under a minute</p>
        </div>
        <div class="header-actions">
          <button class="close-btn" id="newChatBtn" aria-label="Start new chat" title="Start new chat">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 1 2.64 6.36"/><path d="M3 21v-5h5"/></svg>
          </button>
          <button class="close-btn" id="closeBtn" aria-label="Close chat">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>
      <div class="trust-row">
        <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2 4 5v6c0 5 3.4 8.7 8 10 4.6-1.3 8-5 8-10V5l-8-3z"/></svg>Licensed</span>
        <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>Same-day</span>
        <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6 9 17l-5-5"/></svg>Refund policy</span>
      </div>
    </div>

    <div class="messages" id="messages"></div>

    <div class="attach-strip" id="attachStrip"></div>

    <div class="input-area">
      <div class="input-row">
        <!-- Attachments temporarily disabled — uncomment this block plus the
             matching _bindUI() lines below to re-enable.
        <button class="attach-btn" id="attachBtn" aria-label="Attach a file" type="button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
        </button>
        <input type="file" id="fileInput" accept="image/*,.pdf" multiple style="display:none;">
        -->
        <textarea id="textInput" placeholder="Type a message…" rows="1"></textarea>
        <button class="send-btn" id="sendBtn" aria-label="Send message" type="button">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M2 21l21-9L2 3v7l15 2-15 2v7z"/></svg>
        </button>
      </div>
      <div class="disclaimer">Notes issued only when clinically appropriate.</div>
    </div>
  </div>
</div>
  `;

  class ChatWidgetUsmn extends HTMLElement {
    constructor() {
      super();
      this._root = this.attachShadow({ mode: 'open' });
      this._root.appendChild(TPL.content.cloneNode(true));
      this._connected = false;
      this._opened = false;
      this._pendingFiles = [];
      this._mobileQuery = window.matchMedia('(max-width: 640px)');
      this._greeting = 'Hi! I can get you a licensed doctor\u2019s note today. What\u2019s this for: work, school, or something else?';
      this._quickReplies = ['Work', 'School', 'Something else'];
    }

    static get observedAttributes() {
      return ['config', 'bot-reply', 'bot-state', 'restore-messages'];
    }

    connectedCallback() {
      try {
        this._bindUI();
      } catch (e) {
        LOGERR('_bindUI threw an error — buttons will not work:', e);
      }
      this._connected = true;
      this._renderGreeting();

      // Sanity check: log actual computed position so we can tell from the
      // console whether something (like a transformed ancestor) is trapping
      // the fixed-position launcher instead of it floating over the viewport.
      requestAnimationFrame(() => {
        const launcher = this._root.querySelector('#launcher');
        const rect = launcher.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) {
          LOGERR('Launcher has zero size — it is not rendering visibly. Check for CSS conflicts or a transformed ancestor.');
        }
      });
    }

    attributeChangedCallback(name, oldVal, newVal) {
      if (!this._connected || newVal === oldVal || !newVal) return;

      if (name === 'config') {
        try {
          const cfg = JSON.parse(newVal);
          if (cfg.greeting) {
            this._greeting = cfg.greeting;
            this._renderGreeting();
          }
          if (cfg.greetingTitle) {
            this._root.querySelector('#greetingTitle').textContent = cfg.greetingTitle;
          }
        } catch (e) { /* malformed config JSON — ignore */ }
      }

      if (name === 'bot-reply') {
        try {
          const reply = JSON.parse(newVal);
          this._hideTyping();
          this._addBotMessage(reply.text, reply.quickReplies);
        } catch (e) {
          this._hideTyping();
        }
      }

      if (name === 'bot-state') {
        if (newVal === 'thinking') this._showTyping();
        else if (newVal === 'idle') this._hideTyping();
        else if (newVal === 'error') {
          this._hideTyping();
          this._addErrorMessage('Something went wrong on our end. Please try again, or refresh the page.');
        }
      }

      if (name === 'restore-messages') {
        try {
          const history = JSON.parse(newVal);
          const container = this._root.querySelector('#messages');
          container.innerHTML = '';
          history.forEach((m) => {
            if (m.role === 'user') this._addUserMessage(m.text, []);
            else this._addBotMessage(m.text);
          });
        } catch (e) { /* malformed restore data — leave the default greeting in place */ }
      }
    }

    _renderGreeting() {
      const messages = this._root.querySelector('#messages');
      messages.innerHTML = '';
      this._addBotMessage(this._greeting, this._quickReplies);
    }

    _bindUI() {
      const $ = (s) => this._root.querySelector(s);

      const launcherEl = $('#launcher');
      const closeBtnEl = $('#closeBtn');
      const newChatBtnEl = $('#newChatBtn');

      launcherEl.addEventListener('click', () => {
        this._openPanel();
      });
      closeBtnEl.addEventListener('click', () => {
        this._closePanel();
      });
      newChatBtnEl.addEventListener('click', () => {
        this._pendingFiles = [];
        const attachStrip = $('#attachStrip');
        attachStrip.innerHTML = '';
        attachStrip.classList.remove('show');
        this._renderGreeting(); // clears #messages and shows the default greeting again

        // Tell Velo to clear its tracked responseId/intakeId and stored
        // session data — this element only owns the visual reset.
        this.dispatchEvent(new CustomEvent('newChat', { detail: {}, bubbles: true, composed: true }));
      });

      const textInput = $('#textInput');
      const sendBtn = $('#sendBtn');

      sendBtn.addEventListener('click', () => {
        this._send();
      });
      textInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this._send();
        }
      });
      textInput.addEventListener('input', () => {
        textInput.style.height = 'auto';
        textInput.style.height = Math.min(textInput.scrollHeight, 90) + 'px';
      });

      // Attachments temporarily disabled — uncomment these two lines plus
      // the matching HTML markup above to re-enable.
      // $('#attachBtn').addEventListener('click', () => $('#fileInput').click());
      // $('#fileInput').addEventListener('change', (e) => this._onFilesSelected(e));

      // Keep the input row above the on-screen keyboard on mobile.
      // A fixed-position panel does not automatically resize when the
      // keyboard opens — visualViewport reports the real visible height.
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', () => this._onViewportResize());
      }
    }

    _isMobile() {
      return this._mobileQuery.matches;
    }

    _onViewportResize() {
      if (!this._opened || !this._isMobile()) return;
      const panel = this._root.querySelector('#panel');
      panel.style.height = window.visualViewport.height + 'px';
      this._scrollToBottom();
    }

    _openPanel() {
      const $ = (s) => this._root.querySelector(s);
      $('#panel').classList.add('open');
      $('#launcher').classList.add('hidden');

      if (this._isMobile()) {
        // Lock the host page's scroll while the full-screen mobile panel is open.
        this._prevBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
      }

      if (!this._opened) {
        this._opened = true;
        this.dispatchEvent(new CustomEvent('chatOpened', { detail: {}, bubbles: true, composed: true }));
      }

      setTimeout(() => $('#textInput').focus(), 250);
    }

    _closePanel() {
      const $ = (s) => this._root.querySelector(s);
      $('#panel').classList.remove('open');
      $('#launcher').classList.remove('hidden');

      if (this._isMobile()) {
        document.body.style.overflow = this._prevBodyOverflow || '';
      }
    }

    _scrollToBottom() {
      const messages = this._root.querySelector('#messages');
      messages.scrollTop = messages.scrollHeight;
    }

    _addBotMessage(text, quickReplies) {
      const messages = this._root.querySelector('#messages');
      const row = document.createElement('div');
      row.className = 'msg-row bot';
      row.innerHTML = `<div class="bubble"></div>`;
      row.querySelector('.bubble').innerHTML = formatBotText(text);
      messages.appendChild(row);

      if (quickReplies && quickReplies.length) {
        const chipRow = document.createElement('div');
        chipRow.className = 'chip-row';
        quickReplies.forEach((label) => {
          const chip = document.createElement('button');
          chip.className = 'chip';
          chip.type = 'button';
          chip.textContent = label;
          chip.addEventListener('click', () => {
            chipRow.remove();
            this._sendText(label);
          });
          chipRow.appendChild(chip);
        });
        messages.appendChild(chipRow);
      }
      this._scrollToBottom();
    }

    _addErrorMessage(text) {
      const messages = this._root.querySelector('#messages');
      const row = document.createElement('div');
      row.className = 'msg-row bot err';
      row.innerHTML = `<div class="bubble"></div>`;
      row.querySelector('.bubble').textContent = text;
      messages.appendChild(row);
      this._scrollToBottom();
    }

    _addUserMessage(text, files) {
      const messages = this._root.querySelector('#messages');
      const row = document.createElement('div');
      row.className = 'msg-row user';
      const bubble = document.createElement('div');
      bubble.className = 'bubble';
      if (text) {
        const textNode = document.createElement('div');
        textNode.textContent = text;
        bubble.appendChild(textNode);
      }
      (files || []).forEach((f) => {
        const chip = document.createElement('div');
        chip.className = 'file-chip';
        chip.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`;
        const nameSpan = document.createElement('span');
        nameSpan.textContent = f.name;
        chip.appendChild(nameSpan);
        bubble.appendChild(chip);
      });
      row.appendChild(bubble);
      messages.appendChild(row);
      this._scrollToBottom();
    }

    _showTyping() {
      if (this._root.querySelector('#typingRow')) return;
      const messages = this._root.querySelector('#messages');
      const row = document.createElement('div');
      row.className = 'msg-row bot typing-row';
      row.id = 'typingRow';
      row.innerHTML = `<div class="typing-bubble"><span></span><span></span><span></span></div>`;
      messages.appendChild(row);
      this._scrollToBottom();
    }

    _hideTyping() {
      const row = this._root.querySelector('#typingRow');
      if (row) row.remove();
    }

    _onFilesSelected(e) {
      const files = Array.from(e.target.files || []);
      const attachStrip = this._root.querySelector('#attachStrip');

      files.forEach((file) => {
        const reader = new FileReader();
        reader.onload = () => {
          const record = { name: file.name, type: file.type, size: file.size, dataUrl: reader.result };
          this._pendingFiles.push(record);

          const thumb = document.createElement('div');
          thumb.className = 'attach-thumb';
          if (file.type.startsWith('image/')) {
            const img = document.createElement('img');
            img.src = reader.result;
            thumb.appendChild(img);
          } else {
            thumb.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`;
          }
          const remove = document.createElement('div');
          remove.className = 'remove';
          remove.textContent = '\u00d7';
          remove.addEventListener('click', () => {
            this._pendingFiles = this._pendingFiles.filter((f) => f !== record);
            thumb.remove();
            if (this._pendingFiles.length === 0) attachStrip.classList.remove('show');
          });
          thumb.appendChild(remove);
          attachStrip.appendChild(thumb);
          attachStrip.classList.add('show');
        };
        reader.readAsDataURL(file);
      });

      e.target.value = '';
    }

    _send() {
      const textInput = this._root.querySelector('#textInput');
      const text = textInput.value.trim();
      this._sendText(text);
      textInput.value = '';
      textInput.style.height = 'auto';
    }

    _sendText(text) {
      if (!text && this._pendingFiles.length === 0) return;

      const files = this._pendingFiles;
      this._addUserMessage(text, files);

      this._pendingFiles = [];
      const attachStrip = this._root.querySelector('#attachStrip');
      attachStrip.innerHTML = '';
      attachStrip.classList.remove('show');

      this._showTyping();

      // Velo listens for this and calls the AI backend, then replies via
      // setAttribute('bot-reply', ...) — see file header comment.
      this.dispatchEvent(new CustomEvent('sendMessage', {
        detail: { text, files },
        bubbles: true,
        composed: true
      }));
    }
  }

  if (!customElements.get('chat-widget-usmn')) {
    customElements.define('chat-widget-usmn', ChatWidgetUsmn);
  } else {
  }
})();