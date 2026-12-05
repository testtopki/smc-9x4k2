// payload.js — runs in the page's main world
// two jobs: anti-cheat bypass + answer reveal on "C" keybind
(() => {
  'use strict';

  // ═══════════════════════════════════════════════════════════════
  // 1. ANTI-CHEAT BYPASS
  // ═══════════════════════════════════════════════════════════════

  // --- 1a. Visibility API spoof ---
  // The site listens for visibilitychange to detect tab switches.
  // We freeze document.hidden = false and visibilityState = "visible"
  Object.defineProperty(document, 'hidden', {
    get: () => false,
    configurable: true,
  });
  Object.defineProperty(document, 'visibilityState', {
    get: () => 'visible',
    configurable: true,
  });

  // Block visibilitychange events from firing
  const _origAddEventListener = EventTarget.prototype.addEventListener;
  const _origRemoveEventListener = EventTarget.prototype.removeEventListener;
  const blockedEvents = new Set([
    'visibilitychange',
    'webkitvisibilitychange',
    'mozvisibilitychange',
    'msvisibilitychange',
    'blur',             // window blur = user switched away
    'pagehide',
    'freeze',
  ]);

  // Keep a reference map so removeEventListener still works
  const wrappedListeners = new WeakMap();

  EventTarget.prototype.addEventListener = function (type, listener, opts) {
    if (blockedEvents.has(type) && (this === document || this === window)) {
      // Swallow — never register the handler
      // Store it so a matching removeEventListener doesn't throw
      wrappedListeners.set(listener, null);
      return;
    }
    return _origAddEventListener.call(this, type, listener, opts);
  };

  EventTarget.prototype.removeEventListener = function (type, listener, opts) {
    if (blockedEvents.has(type) && (this === document || this === window)) {
      return;
    }
    return _origRemoveEventListener.call(this, type, listener, opts);
  };

  // Also block inline handlers the site might set
  const descriptorOnblur = { set: () => {}, get: () => null, configurable: true };
  Object.defineProperty(window, 'onblur', descriptorOnblur);
  Object.defineProperty(document, 'onvisibilitychange', descriptorOnblur);

  // --- 1b. Fullscreen exit spoof ---
  // Override fullscreen API so the page thinks it never left fullscreen
  const fakeFullscreenElement = document.documentElement;

  Object.defineProperty(document, 'fullscreenElement', {
    get: () => fakeFullscreenElement,
    configurable: true,
  });
  Object.defineProperty(document, 'webkitFullscreenElement', {
    get: () => fakeFullscreenElement,
    configurable: true,
  });
  Object.defineProperty(document, 'mozFullScreenElement', {
    get: () => fakeFullscreenElement,
    configurable: true,
  });

  // Suppress fullscreenchange / fullscreenerror events
  const fullscreenEvents = new Set([
    'fullscreenchange',
    'webkitfullscreenchange',
    'mozfullscreenchange',
    'fullscreenerror',
    'webkitfullscreenerror',
  ]);

  const _origDocAddEvent = _origAddEventListener; // already captured above
  // Patch again to also block fullscreen events on document
  const _currentAddEvent = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, listener, opts) {
    if (fullscreenEvents.has(type) && this === document) {
      return; // swallow
    }
    return _currentAddEvent.call(this, type, listener, opts);
  };

  // requestFullscreen — make it a no-op resolved promise
  Element.prototype.requestFullscreen = function () {
    return Promise.resolve();
  };
  if (Element.prototype.webkitRequestFullscreen) {
    Element.prototype.webkitRequestFullscreen = function () {
      return Promise.resolve();
    };
  }

  // exitFullscreen — also no-op
  document.exitFullscreen = function () {
    return Promise.resolve();
  };
  if (document.webkitExitFullscreen) {
    document.webkitExitFullscreen = function () {
      return Promise.resolve();
    };
  }

  // --- 1c. Screenshot / PrintScreen unblock ---
  // Some sites block keydown for PrintScreen or use getDisplayMedia detection
  const blockedKeys = new Set(['PrintScreen']);
  document.addEventListener('keydown', (e) => {
    if (blockedKeys.has(e.key)) {
      e.stopImmediatePropagation();
    }
  }, true);

  // --- 1d. Page Visibility focus spoof ---
  // Ensure document.hasFocus() always returns true
  Document.prototype.hasFocus = function () {
    return true;
  };

  // --- 1e. Prevent beforeunload blocking (the "are you sure?" prompt) ---
  window.addEventListener('beforeunload', (e) => {
    e.stopImmediatePropagation();
  }, true);

  console.log('[SmarTest Helper] Anti-cheat bypass loaded');

  // ═══════════════════════════════════════════════════════════════
  // 2. ANSWER REVEAL — intercept API + highlight on "C"
  // ═══════════════════════════════════════════════════════════════

  // Store captured test data
  const store = {
    questions: [],    // raw question objects from API
    revealed: false,  // toggle state
  };

  // --- 2a. Hook fetch to capture test/session payloads ---
  const _origFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await _origFetch.apply(this, args);

    try {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      // Clone and inspect response bodies that look like test data
      if (url.includes('/api/') || url.includes('/session') || url.includes('trpc') || url.includes('graphql')) {
        const clone = response.clone();
        clone.text().then((text) => {
          tryParsePayload(text, url);
        }).catch(() => {});
      }
    } catch (_) {}

    return response;
  };

  // --- 2b. Hook XMLHttpRequest ---
  const _origXHROpen = XMLHttpRequest.prototype.open;
  const _origXHRSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._smUrl = url;
    return _origXHROpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', function () {
      try {
        if (this._smUrl && (this._smUrl.includes('/api/') || this._smUrl.includes('/session'))) {
          tryParsePayload(this.responseText, this._smUrl);
        }
      } catch (_) {}
    });
    return _origXHRSend.apply(this, args);
  };

  // --- 2c. RSC (React Server Component) stream interception ---
  // Next.js uses streaming RSC payloads that embed data as inline <script> tags.
  // We observe them as they appear.
  const rscObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeName === 'SCRIPT' && !node.src) {
          const text = node.textContent || '';
          if (text.includes('__next_f') || text.includes('self.__next_f')) {
            tryParseRSC(text);
          }
        }
      }
    }
  });
  rscObserver.observe(document.documentElement, { childList: true, subtree: true });

  // --- 2d. Parsers ---
  function tryParsePayload(text, url) {
    if (!text) return;
    try {
      const json = JSON.parse(text);
      extractQuestions(json, url);
    } catch (_) {
      // Might be NDJSON or RSC line format
      const lines = text.split('\n');
      for (const line of lines) {
        try {
          const obj = JSON.parse(line);
          extractQuestions(obj, url);
        } catch (_) {}
      }
    }
  }

  function tryParseRSC(scriptText) {
    // RSC payloads look like: self.__next_f.push([1,"...json escaped..."])
    const matches = scriptText.matchAll(/self\.__next_f\.push\(\[1,"(.+?)"\]\)/gs);
    for (const m of matches) {
      try {
        const decoded = m[1]
          .replace(/\\n/g, '\n')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\');
        // Try to find JSON objects in the decoded string
        const jsonMatches = decoded.matchAll(/\{[^{}]*"(?:correct|isCorrect|answer|correctAnswer|points)[^{}]*\}/gi);
        for (const jm of jsonMatches) {
          try {
            const obj = JSON.parse(jm[0]);
            extractQuestions(obj, 'rsc');
          } catch (_) {}
        }
      } catch (_) {}
    }
  }

  function extractQuestions(data, source) {
    if (!data || typeof data !== 'object') return;

    // Walk the object tree looking for question-like structures
    const walk = (obj, depth = 0) => {
      if (depth > 15 || !obj) return;
      if (Array.isArray(obj)) {
        obj.forEach((item) => walk(item, depth + 1));
        return;
      }
      if (typeof obj !== 'object') return;

      // Detect question objects — look for common shapes
      const hasQuestion = 'question' in obj || 'text' in obj || 'title' in obj || 'content' in obj || 'questionText' in obj;
      const hasAnswers = 'answers' in obj || 'options' in obj || 'choices' in obj || 'variants' in obj || 'answerOptions' in obj;
      const hasCorrect = 'correct' in obj || 'correctAnswer' in obj || 'isCorrect' in obj || 'correctAnswerIndex' in obj || 'correctOptionId' in obj || 'correctAnswerId' in obj;

      if (hasAnswers || hasCorrect) {
        // This looks like question data — store it
        const id = obj.id || obj._id || obj.questionId || Math.random().toString(36).slice(2, 8);
        const exists = store.questions.find((q) => q.id === id);
        if (!exists) {
          store.questions.push({ ...obj, id, _source: source });
          console.log('[SmarTest Helper] Captured question:', id, obj);
        }
      }

      // Recurse into child properties
      for (const key of Object.keys(obj)) {
        if (typeof obj[key] === 'object' && obj[key] !== null) {
          walk(obj[key], depth + 1);
        }
      }
    };

    walk(data);
  }

  // --- 2e. DOM-based answer extraction (fallback) ---
  // If API interception doesn't yield correct answers (they might not be sent),
  // we scrape the DOM for React fiber internals that might hold answer state
  function extractFromReactFiber() {
    const questions = [];

    // Find React fiber root
    const rootEl = document.getElementById('__next') || document.querySelector('[data-reactroot]') || document.body;
    const fiberKey = Object.keys(rootEl).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
    if (!fiberKey) return questions;

    const walkFiber = (fiber, depth = 0) => {
      if (!fiber || depth > 50) return;
      try {
        const props = fiber.memoizedProps || fiber.pendingProps;
        if (props) {
          // Look for question data in props
          if (props.question || props.answers || props.options) {
            questions.push(props);
          }
          if (props.children && typeof props.children === 'object') {
            extractQuestions(props.children, 'fiber');
          }
        }
        const state = fiber.memoizedState;
        if (state && typeof state === 'object') {
          if (state.memoizedState && typeof state.memoizedState === 'object') {
            extractQuestions(state.memoizedState, 'fiber-state');
          }
        }
      } catch (_) {}

      if (fiber.child) walkFiber(fiber.child, depth + 1);
      if (fiber.sibling) walkFiber(fiber.sibling, depth + 1);
    };

    walkFiber(rootEl[fiberKey]);
    return questions;
  }

  // --- 2f. Visual highlighting ---
  function highlightCorrectAnswers() {
    // Strategy 1: Use captured question data to match DOM elements
    if (store.questions.length > 0) {
      highlightFromStore();
    }

    // Strategy 2: Direct DOM analysis — check for data attributes, classes, aria
    highlightFromDOM();
  }

  function highlightFromStore() {
    for (const q of store.questions) {
      const answers = q.answers || q.options || q.choices || q.variants || q.answerOptions || [];

      for (const ans of answers) {
        if (!ans) continue;
        const isCorrect = ans.correct === true || ans.isCorrect === true ||
                          ans.correct === 1 || ans.isCorrect === 1 ||
                          ans.id === q.correctAnswerId || ans.id === q.correctOptionId ||
                          ans.id === q.correctAnswer;

        if (isCorrect && ans.text) {
          // Find DOM element containing this answer text
          const xpath = `//*/text()[contains(.,'${CSS.escape(ans.text.substring(0, 50))}')]/..`;
          try {
            const result = document.evaluate(xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
            for (let i = 0; i < result.snapshotLength; i++) {
              applyHighlight(result.snapshotItem(i));
            }
          } catch (_) {}
        }
      }
    }
  }

  function highlightFromDOM() {
    // Look for answer option elements — common patterns in quiz UIs
    const selectors = [
      // Radio/checkbox answer containers
      '[role="radio"]',
      '[role="checkbox"]',
      '[role="option"]',
      'label:has(input[type="radio"])',
      'label:has(input[type="checkbox"])',
      // Common class patterns
      '[class*="answer"]',
      '[class*="option"]',
      '[class*="choice"]',
      '[class*="variant"]',
      '[data-correct]',
      '[data-is-correct]',
      // Specific to Next.js/React quiz UIs
      'button[data-state]',
    ];

    for (const sel of selectors) {
      try {
        const els = document.querySelectorAll(sel);
        for (const el of els) {
          // Check data attributes for correct markers
          if (el.dataset.correct === 'true' || el.dataset.isCorrect === 'true' ||
              el.getAttribute('aria-checked') === 'true' ||
              el.dataset.correct === '1') {
            applyHighlight(el);
          }

          // Check React fiber props for correct flag
          const fiberKey = Object.keys(el).find((k) =>
            k.startsWith('__reactFiber$') || k.startsWith('__reactProps$') || k.startsWith('__reactInternalInstance$')
          );
          if (fiberKey) {
            const fiber = el[fiberKey];
            const props = fiber?.memoizedProps || fiber?.pendingProps || fiber;
            if (props) {
              const isCorrect = props.correct === true || props.isCorrect === true ||
                                props['data-correct'] === true || props['data-correct'] === 'true' ||
                                props.variant === 'correct';
              if (isCorrect) {
                applyHighlight(el);
              }

              // Walk up to find answer data in parent props
              if (props.answer && (props.answer.correct || props.answer.isCorrect)) {
                applyHighlight(el);
              }
            }
          }
        }
      } catch (_) {}
    }
  }

  // Styling
  const HIGHLIGHT_CLASS = 'smartest-helper-highlight';
  const style = document.createElement('style');
  style.textContent = `
    .${HIGHLIGHT_CLASS} {
      outline: 3px solid #1dc198 !important;
      outline-offset: 2px !important;
      background-color: rgba(29, 193, 152, 0.12) !important;
      border-radius: 6px !important;
      position: relative !important;
      transition: outline-color 0.2s, background-color 0.2s !important;
    }
    .${HIGHLIGHT_CLASS}::after {
      content: '✓';
      position: absolute;
      top: -8px;
      right: -8px;
      background: #1dc198;
      color: white;
      font-size: 11px;
      font-weight: 700;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 99999;
      pointer-events: none;
      box-shadow: 0 1px 4px rgba(0,0,0,0.2);
    }
    #smartest-helper-toast {
      position: fixed;
      bottom: 24px;
      right: 24px;
      z-index: 999999;
      background: linear-gradient(135deg, #3D4CA2, #1dc198);
      color: #fff;
      padding: 10px 20px;
      border-radius: 12px;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 13px;
      font-weight: 600;
      box-shadow: 0 4px 20px rgba(0,0,0,0.25);
      pointer-events: none;
      opacity: 0;
      transform: translateY(12px);
      transition: opacity 0.3s, transform 0.3s;
    }
    #smartest-helper-toast.show {
      opacity: 1;
      transform: translateY(0);
    }
  `;

  // Insert style when DOM is ready
  const insertStyle = () => {
    (document.head || document.documentElement).appendChild(style);

    // Toast element
    const toast = document.createElement('div');
    toast.id = 'smartest-helper-toast';
    document.body.appendChild(toast);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', insertStyle);
  } else {
    insertStyle();
  }

  function applyHighlight(el) {
    if (el && !el.classList.contains(HIGHLIGHT_CLASS)) {
      el.classList.add(HIGHLIGHT_CLASS);
    }
  }

  function removeHighlights() {
    document.querySelectorAll('.' + HIGHLIGHT_CLASS).forEach((el) => {
      el.classList.remove(HIGHLIGHT_CLASS);
    });
  }

  function showToast(msg) {
    const toast = document.getElementById('smartest-helper-toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('show'), 2500);
  }

  // --- 2g. Keybind: "C" to toggle ---
  document.addEventListener('keydown', (e) => {
    // Only fire on bare "C" — no input focus, no modifiers
    if (e.key !== 'c' && e.key !== 'C') return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;

    e.preventDefault();
    e.stopPropagation();

    if (store.revealed) {
      removeHighlights();
      store.revealed = false;
      showToast('Answers hidden');
    } else {
      // Try fiber extraction first as a supplement
      try { extractFromReactFiber(); } catch (_) {}
      highlightCorrectAnswers();
      store.revealed = true;
      const count = document.querySelectorAll('.' + HIGHLIGHT_CLASS).length;
      showToast(count > 0 ? `${count} answer(s) revealed` : 'Scanning… press C again after questions load');
    }
  }, true);

  // --- 2h. Auto-extract on navigation (SPA) ---
  // Next.js uses pushState for client-side nav — re-scan on route change
  const _origPushState = history.pushState;
  history.pushState = function (...args) {
    _origPushState.apply(this, args);
    setTimeout(() => {
      if (store.revealed) {
        removeHighlights();
        highlightCorrectAnswers();
      }
    }, 1500);
  };

  console.log('[SmarTest Helper] Answer reveal ready — press C to toggle');
})();
