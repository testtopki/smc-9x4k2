// ==UserScript==
// @name         smc
// @namespace    smc
// @version      3.4.0
// @description  SMC helper for smartest.bg sessions
// @updateURL    https://raw.githubusercontent.com/testtopki/smc-9x4k2/main/smartest-helper.user.js
// @downloadURL  https://raw.githubusercontent.com/testtopki/smc-9x4k2/main/smartest-helper.user.js
// @match        *://www.smartest.bg/*/session/*
// @match        *://www.smartest.bg/session/*
// @match        *://smartest.bg/session/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  'use strict';


  Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
  Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });

  const _origAdd = EventTarget.prototype.addEventListener;
  const _origRem = EventTarget.prototype.removeEventListener;

  const blocked = new Set([
    'visibilitychange', 'webkitvisibilitychange', 'mozvisibilitychange', 'msvisibilitychange',
    'blur', 'pagehide', 'freeze',
    'fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange',
    'fullscreenerror', 'webkitfullscreenerror',
  ]);

  EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if (blocked.has(type) && (this === document || this === window)) return;
    return _origAdd.call(this, type, fn, opts);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, opts) {
    if (blocked.has(type) && (this === document || this === window)) return;
    return _origRem.call(this, type, fn, opts);
  };

  const _null = { set: () => {}, get: () => null, configurable: true };
  Object.defineProperty(window, 'onblur', _null);
  Object.defineProperty(document, 'onvisibilitychange', _null);

  const fakeFS = document.documentElement;
  Object.defineProperty(document, 'fullscreenElement', { get: () => fakeFS, configurable: true });
  Object.defineProperty(document, 'webkitFullscreenElement', { get: () => fakeFS, configurable: true });
  Object.defineProperty(document, 'mozFullScreenElement', { get: () => fakeFS, configurable: true });

  Element.prototype.requestFullscreen = function () { return Promise.resolve(); };
  if (Element.prototype.webkitRequestFullscreen)
    Element.prototype.webkitRequestFullscreen = function () { return Promise.resolve(); };
  document.exitFullscreen = function () { return Promise.resolve(); };
  if (document.webkitExitFullscreen)
    document.webkitExitFullscreen = function () { return Promise.resolve(); };

  Document.prototype.hasFocus = function () { return true; };

  window.addEventListener('keydown', (e) => {
    if (e.key === 'PrintScreen' || e.code === 'PrintScreen') e.stopImmediatePropagation();
    if (e.code === 'F12' || (e.ctrlKey && e.shiftKey && ['KeyI', 'KeyJ', 'KeyC'].includes(e.code))) {
      e.stopImmediatePropagation();
    }
    // Allow native Ctrl/Cmd+V/C/X/A inside text fields without site keydown blockers.
    // e.code is the physical key, so this keeps working on the Bulgarian layout.
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey &&
        ['KeyV', 'KeyC', 'KeyX', 'KeyA'].includes(e.code)) {
      const el = e.target;
      const tag = (el?.tagName || '').toLowerCase();
      if (tag === 'textarea' || tag === 'input' || el?.isContentEditable) {
        e.stopImmediatePropagation();
      }
    }
  }, true);

  window.addEventListener('beforeunload', (e) => { e.stopImmediatePropagation(); }, true);
  document.addEventListener('contextmenu', (e) => { e.stopImmediatePropagation(); }, true);

  function isEditableTarget(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return true;
    if (el.isContentEditable) return true;
    return !!el.closest?.('[contenteditable="true"], [role="textbox"]');
  }

  // Stop page paste-blockers on answer fields, including rich text editors.
  // Toggle with Alt+P; the choice is stored in localStorage.
  window.addEventListener('paste', (e) => {
    if (!settings.pasteInFields) return;
    if (!isEditableTarget(e.target)) return;
    e.stopImmediatePropagation();
  }, true);

  console.log('[SMC] Anti-cheat bypass active');


  const SETTINGS_KEY = 'smc.settings.v1';
  const DEFAULT_SETTINGS = { pasteInFields: true };

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
    } catch (_) {
      return { ...DEFAULT_SETTINGS };
    }
  }

  let settings = loadSettings();

  function updateSettings(patch) {
    settings = { ...settings, ...patch };
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) {}
  }

  const store = {
    questions: [],
    aiAnswers: {}, // kept across SPA navigation
  };

  function isSolveEndpoint(url) {
    const u = String(url || '').toLowerCase();
    return u.includes('/solve') && !u.includes('/submit');
  }

  const _origFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await _origFetch.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
      if (isSolveEndpoint(url)) {
        const clone = response.clone();
        clone.text().then((body) => parseSolveResponse(body)).catch(() => {});
      }
    } catch (_) {}
    return response;
  };

  const _xOpen = XMLHttpRequest.prototype.open;
  const _xSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, url, ...r) { this._smUrl = url; return _xOpen.call(this, m, url, ...r); };
  XMLHttpRequest.prototype.send = function (...a) {
    this.addEventListener('load', function () {
      try {
        if (isSolveEndpoint(this._smUrl)) {
          parseSolveResponse(this.responseText);
        }
      } catch (_) {}
    });
    return _xSend.apply(this, a);
  };

  function questionSetKey(questions) {
    if (!Array.isArray(questions) || questions.length === 0) return null;
    const first = questions[0];
    const id = first?.id != null ? String(first.id) : norm(first?.title || '');
    if (!id) return null;
    return `${id}|${questions.length}`;
  }

  function parseSolveResponse(body) {
    try {
      const data = JSON.parse(body);
      if (!Array.isArray(data.questions)) return;

      const nextQuestions = data.questions.map((q, i) => {
        const title = extractText(q.title);
        const answers = (q.body?.answers || []).map((ans, j) => {
          const letter = String.fromCharCode(65 + j);
          return { letter, text: extractText(ans) };
        });
        return {
          index: i + 1,
          type: q.type,
          singleCorrect: q.body?.singleCorrect !== false,
          title,
          answers,
          points: q.points,
          id: q.id,
          responseLines: q.body?.responseLines || 3,
        };
      });

      const prevKey = questionSetKey(store.questions);
      const nextKey = questionSetKey(nextQuestions);
      const isNewTest = prevKey !== null && nextKey !== null && prevKey !== nextKey;

      store.questions = nextQuestions;
      if (isNewTest) {
        // A different test loaded in this tab: answers from the previous one must not carry over.
        store.aiAnswers = {};
        lastClamped = 0;
        clearAllOverlays(false);
      }

      console.log(`[SMC] Captured ${store.questions.length} questions`);
      scheduleReapply();
    } catch (e) {
      console.log('[SMC] Parse error:', e.message);
    }
  }

  function extractText(nodes) {
    if (!nodes) return '';
    if (typeof nodes === 'string') return nodes;
    if (Array.isArray(nodes)) {
      const hasBlock = nodes.some((n) => n && (
        n.type === 'paragraph' || n.type === 'listitem' || n.type === 'heading' || n.type === 'quote'
      ));
      return nodes.map(extractText).filter((s) => s !== '').join(hasBlock ? '\n' : '');
    }
    if (nodes.type === 'linebreak') return '\n';
    if (typeof nodes.text === 'string') return nodes.text;
    if (typeof nodes.equation === 'string') return nodes.equation;
    if (typeof nodes.latex === 'string') return nodes.latex;
    if (nodes.children) return extractText(nodes.children);
    return '';
  }

  function norm(str) {
    return String(str || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  }


  function makePrompt(sampleQNum) {
    return `Отговори на следните тестови въпроси. За всеки въпрос отговори ТОЧНО в този формат (използвай латински букви A, B, C, D...):
Q${sampleQNum}: [буквата на верния отговор, напр. "B"; ако има няколко верни: "A, C"]
(За отворен въпрос: Q${sampleQNum}: [кратък и точен текстов отговор])

Отговаряй САМО с Q номер и отговор, без обяснения.

Въпроси:
`;
  }

  function formatQuestion(q) {
    let text = `${q.index}. ${q.title}`;
    if (q.type === 'open-answer') {
      text += '\n(Отворен отговор)';
    } else if (q.answers.length > 0) {
      if (!q.singleCorrect) text += ' (Може да има повече от 1 верен отговор)';
      text += '\n' + q.answers.map((a) => `${a.letter}) ${a.text}`).join('\n');
    }
    return text;
  }

  function buildSingleQuestionText(qIndex) {
    if (store.questions.length === 0) return null;
    const q = store.questions[qIndex - 1];
    if (!q) return null;
    return makePrompt(q.index) + formatQuestion(q);
  }

  function buildAllQuestionsText() {
    if (store.questions.length === 0) return null;
    return makePrompt(1) + store.questions.map(formatQuestion).join('\n\n');
  }


  const IGNORE_SELECTOR = 'header, nav, footer, script, style, noscript, #sm-toast, #sm-overlay-root, [data-sonner-toaster]';

  const NON_OPTION_BUTTONS = new Set([
    'продължи', 'следващ', 'предишен', 'предай теста', 'предай',
    'отказ', 'затвори', 'опитай отново', 'вмъкни формула',
    'започни теста', 'промени', 'изпълни', 'назад',
  ]);

  function getTestRoot() {
    return document.querySelector('main') ||
      document.querySelector('.container.mx-auto') ||
      document.querySelector('.pt-20') ||
      document.body;
  }

  function isIgnoredElement(el) {
    return !el || !!el.closest(IGNORE_SELECTOR);
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const rects = el.getClientRects();
    return rects.length > 0 && (rects[0].width > 0 || rects[0].height > 0);
  }

  function getProgressIndex() {
    const root = document.body;
    if (!root) return null;
    const candidates = root.querySelectorAll('span, div, p, small, strong, b');
    for (const el of candidates) {
      if (isIgnoredElement(el)) continue;
      if (el.closest('button, label, textarea, input, [role="radio"], [role="checkbox"]')) continue;
      const txt = norm(el.textContent);
      if (!txt || txt.length > 32) continue;
      // Only match standalone progress labels like "1 от 10", "1от10", or "Въпрос 1 от 10"
      const m = txt.match(/^(?:Въпрос\s*)?(\d+)\s*от\s*(\d+)$/i);
      if (m) {
        const cur = parseInt(m[1], 10);
        const tot = parseInt(m[2], 10);
        if (cur >= 1 && tot >= cur && (store.questions.length === 0 || tot === store.questions.length)) {
          return cur;
        }
      }
    }
    return null;
  }

  function isAfterNode(a, b) {
    // true if b appears strictly after a in document order and is not inside a
    if (!a || !b || a === b) return false;
    const pos = a.compareDocumentPosition(b);
    return !!(pos & Node.DOCUMENT_POSITION_FOLLOWING) && !(pos & Node.DOCUMENT_POSITION_CONTAINED_BY);
  }

  function findTitleElement(q, root, afterEl) {
    const target = norm(q.title);
    if (!target || target.length < 2) return null;

    const all = root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, div, span');
    let best = null;

    for (const el of all) {
      if (isIgnoredElement(el) || !isElementVisible(el)) continue;
      if (el.closest('button, label, textarea, input, [role="radio"], [role="checkbox"], [role="option"]')) continue;
      if (afterEl && !isAfterNode(afterEl, el)) continue;

      const txt = norm(el.textContent);
      if (!txt || txt.length > target.length + 30) continue;

      const exact = txt === target || txt.endsWith(target);
      if (!exact) continue;

      // Prefer deepest element matching the title
      if (!best || best.contains(el)) {
        best = el;
      }
    }
    return best;
  }

  function getVisibleQuestions() {
    const root = getTestRoot();
    if (!root || store.questions.length === 0) return [];

    const progressIdx = getProgressIndex();
    if (progressIdx !== null) {
      const q = store.questions[progressIdx - 1];
      if (!q) return [];
      const titleEl = findTitleElement(q, root, null) || root.querySelector('h1');
      return [{ q, titleEl }];
    }

    // All-questions or unlabelled mode: match titles in document order
    const visible = [];
    let lastTitleEl = null;
    for (const q of store.questions) {
      const titleEl = findTitleElement(q, root, lastTitleEl);
      if (titleEl) {
        visible.push({ q, titleEl });
        lastTitleEl = titleEl;
      }
    }

    // Single-question fallback if title matching missed (e.g., image-only question)
    if (visible.length === 0 && store.questions.length > 0) {
      const h1 = root.querySelector('h1');
      visible.push({ q: store.questions[0], titleEl: h1 });
    }

    return visible;
  }

  function getCurrentQuestionIndex() {
    const progressIdx = getProgressIndex();
    if (progressIdx !== null) return progressIdx;
    const vis = getVisibleQuestions();
    if (vis.length === 0) return 1;
    const inView = vis.find(({ titleEl }) => titleEl && titleEl.getBoundingClientRect().bottom > 40);
    return (inView || vis[0]).q.index;
  }


  const CYR_TO_LAT = {
    'А': 'A', 'В': 'B', 'С': 'C', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'Т': 'T', 'Х': 'X',
  };

  function toLatinUpper(ch) {
    const u = ch.toUpperCase();
    return CYR_TO_LAT[u] || u;
  }

  // A line that starts with an option letter list: "B", "A, C", "B) text", "B — защото…".
  // The tail must be end-of-line, punctuation, or whitespace, so a word such as
  // "Амазонка" is not mistaken for the letter "А".
  const MC_LETTERS = /^\s*(?:\[)?([A-Za-zА-Яа-я](?:\s*(?:,|;|\/|и)\s*[A-Za-zА-Яа-я])*)(?:\]|\)|\.|:|—|–|-|\s|$)/i;

  function lettersFromAnswerLine(line) {
    const match = String(line || '').match(MC_LETTERS);
    if (!match) return null;
    const tokens = match[1]
      .split(/[\s,;/]+/)
      .map((t) => t.trim())
      .filter((t) => t && t.toLowerCase() !== 'и');
    if (tokens.length === 0 || tokens.length > 8) return null;
    if (!tokens.every((t) => t.length === 1)) return null;
    return tokens;
  }

  function parseAIResponse(rawText) {
    const answers = {};
    const letterOnly = new Set();
    const cleaned = String(rawText || '')
      .replace(/```[\s\S]*?```/g, (block) => block.replace(/^```[^\n]*\n?/, '').replace(/```$/, ''))
      .replace(/\*\*/g, '');

    const lines = cleaned.split(/\r?\n/);
    let currentNum = null;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      const m = line.match(/^(?:[-*•]\s*)?(?:Q|Въпрос\s*)\s*(\d+)\s*[:：.\-]\s*(.*)$/i);

      if (!m) {
        // A line without a Q number continues the previous answer, but only for a
        // text answer. Prose after a letter answer ("Q10: B" then "Успех!") is noise.
        if (currentNum !== null && line && !letterOnly.has(currentNum)) {
          answers[currentNum] = answers[currentNum] ? `${answers[currentNum]}\n${line}` : line;
        }
        continue;
      }

      currentNum = parseInt(m[1], 10);
      let val = m[2].trim();
      // Strip bracket placeholders like [B] or [A, C] without corrupting rich open text
      const bm = val.match(/^\[([A-Za-zА-Яа-я0-9,\s;]+)\]$/);
      if (bm) val = bm[1].trim();

      const letters = lettersFromAnswerLine(val);
      if (letters) {
        answers[currentNum] = letters.join(', ');
        letterOnly.add(currentNum);
      } else {
        answers[currentNum] = val;
      }
    }

    for (const k of Object.keys(answers)) {
      if (!answers[k]) delete answers[k];
    }
    return answers;
  }

  function resolveMCTargetTexts(q, answerStr) {
    const str = String(answerStr || '').trim();
    if (!str || !q.answers.length) return [];

    const validLetters = new Set(q.answers.map((a) => a.letter));
    const chosen = new Set();

    // Case 1: List of letters like "B", "A, C", "A и C", "A/C", "B) text" or "B — защото…".
    // Only the first line is inspected, so trailing prose can never swallow an answer.
    const headLine = str.split(/\r?\n/)[0].trim();
    const headMatch = headLine.match(/^([A-Za-zА-Яа-я](?:\s*(?:,|;|\/|и|\s)\s*[A-Za-zА-Яа-я])*)(?:\s*[).:\-—–]|\s*$)/i);
    if (headMatch) {
      for (const token of headMatch[1].split(/[\s,;/]+/)) {
        if (!token || token.toLowerCase() === 'и') continue;
        if (token.length === 1) {
          const lat = toLatinUpper(token);
          if (validLetters.has(lat)) chosen.add(lat);
        }
      }
    }

    if (chosen.size > 0) {
      return [...chosen]
        .map((ltr) => q.answers.find((a) => a.letter === ltr)?.text)
        .filter((t) => t && norm(t));
    }

    // Case 2: answer text instead of a letter
    const normAns = norm(str).toLowerCase();
    const matchedTexts = q.answers
      .map((a) => a.text)
      .filter((t) => {
        const nt = norm(t).toLowerCase();
        return nt && (normAns === nt || normAns.includes(nt));
      });
    return matchedTexts;
  }

  function getScopedOptions(root, startEl, endEl) {
    const selector = '[role="radio"], [role="checkbox"], [role="option"], label, button, [aria-label*="Избери"], [aria-label*="Маркирай"], [aria-checked], [data-state], .cursor-pointer, [tabindex="0"]';
    const raw = root.querySelectorAll(selector);
    const list = [];

    for (const el of raw) {
      if (isIgnoredElement(el) || !isElementVisible(el)) continue;
      if (startEl && !isAfterNode(startEl, el)) continue;
      if (endEl && !isAfterNode(el, endEl)) continue;

      const txt = norm(el.innerText || el.textContent);
      if (!txt) continue;
      if (el.tagName === 'BUTTON' && NON_OPTION_BUTTONS.has(txt.toLowerCase())) continue;

      list.push(el);
    }
    return list;
  }

  function findBestOptionElement(q, targetText, candidates) {
    const target = norm(targetText);
    if (!target) return null;

    const otherTexts = q.answers
      .map((a) => norm(a.text))
      .filter((t) => t && t !== target && !t.includes(target) && !target.includes(t));

    function containsOtherOptions(elText) {
      let hits = 0;
      for (const ot of otherTexts) {
        if (elText.includes(ot)) hits++;
      }
      return hits >= 1;
    }

    function matchesOptionText(elText) {
      if (elText === target) return 3;
      // Handle leading option prefix rendered inside button/label, e.g. "A Амазонка" or "A) Амазонка"
      const stripped = elText.replace(/^[A-Za-zА-Яа-я]\s*[).:\-]?\s+/, '');
      if (stripped === target) return 2;
      if (target.length >= 4 && elText.includes(target) && !containsOtherOptions(elText)) return 1;
      return 0;
    }

    let bestEl = null;
    let bestScore = 0;

    for (const el of candidates) {
      const elText = norm(el.innerText || el.textContent);
      const score = matchesOptionText(elText);
      if (score === 0) continue;

      if (score > bestScore) {
        bestScore = score;
        bestEl = el;
      } else if (score === bestScore && bestEl) {
        // If one candidate wraps the other and doesn't contain other answers, prefer the outer clickable row/label/button
        if (el.contains(bestEl) && !containsOtherOptions(elText)) {
          bestEl = el;
        }
      }
    }

    return bestEl;
  }

  function findFallbackOptionRow(q, targetText, root, startEl, endEl) {
    const target = norm(targetText);
    if (!target) return null;

    const otherTexts = q.answers
      .map((a) => norm(a.text))
      .filter((t) => t && t !== target && !t.includes(target) && !target.includes(t));

    function containsOther(el) {
      const txt = norm(el.innerText || el.textContent);
      return otherTexts.some((ot) => txt.includes(ot));
    }

    const leaves = root.querySelectorAll('p, span, div, li');
    let leafMatch = null;
    for (const el of leaves) {
      if (isIgnoredElement(el) || !isElementVisible(el)) continue;
      if (startEl && !isAfterNode(startEl, el)) continue;
      if (endEl && !isAfterNode(el, endEl)) continue;
      if (el.tagName === 'BUTTON' && NON_OPTION_BUTTONS.has(norm(el.textContent).toLowerCase())) continue;

      if (norm(el.textContent) === target) {
        if (!leafMatch || leafMatch.contains(el)) leafMatch = el;
      }
    }
    if (!leafMatch) return null;

    let row = leafMatch;
    for (let i = 0; i < 4 && row && row !== root; i++) {
      if (row.querySelector('[role="radio"], [role="checkbox"], input[type="radio"], input[type="checkbox"], [aria-label*="Избери"], [aria-label*="Маркирай"]') && !containsOther(row)) {
        return row;
      }
      row = row.parentElement;
    }
    return leafMatch;
  }

  function getScopedOpenInput(root, startEl, endEl) {
    const fields = root.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"]');
    for (const el of fields) {
      if (isIgnoredElement(el) || !isElementVisible(el)) continue;
      if (startEl && !isAfterNode(startEl, el)) continue;
      if (endEl && !isAfterNode(el, endEl)) continue;
      return el;
    }
    return null;
  }

  // Track active ghosts to reposition cleanly on scroll/resize/typing
  let activeGhosts = []; // [{ target, text }]

  function renderGhostOverlays() {
    const overlayRoot = ensureOverlayRoot();
    overlayRoot.innerHTML = '';

    for (const item of activeGhosts) {
      const { target, text } = item;
      if (!target || !target.isConnected || !isElementVisible(target)) continue;

      const rect = target.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight || rect.width < 20) continue;

      const cs = window.getComputedStyle(target);
      const currentVal = (target.value !== undefined ? target.value : target.textContent) || '';
      const empty = !currentVal.trim();
      const ghost = document.createElement('div');
      ghost.className = 'sm-ghost-answer ' + (empty ? 'is-empty' : 'is-docked');
      ghost.textContent = text;

      if (empty) {
        Object.assign(ghost.style, {
          position: 'fixed',
          left: `${rect.left}px`,
          top: `${rect.top}px`,
          width: `${rect.width}px`,
          minHeight: `${rect.height}px`,
          maxHeight: `${Math.max(rect.height, 220)}px`,
          padding: cs.padding,
          font: cs.font,
          lineHeight: cs.lineHeight,
        });
        const badge = document.createElement('div');
        badge.className = 'sm-keycap';
        badge.textContent = 'Tab';
        Object.assign(badge.style, {
          position: 'fixed',
          left: `${rect.right - 42}px`,
          top: `${Math.max(4, rect.bottom - 23)}px`,
        });
        overlayRoot.appendChild(badge);
      } else {
        Object.assign(ghost.style, {
          position: 'fixed',
          left: `${rect.left}px`,
          top: `${rect.bottom + 6}px`,
          width: `${rect.width}px`,
          maxHeight: '160px',
        });
      }

      overlayRoot.appendChild(ghost);
    }
  }

  let isApplying = false;
  let lastClamped = 0;

  function applyVisibleAnswers() {
    isApplying = true;
    try {
      ensureUI();
      const root = getTestRoot();
      const visible = getVisibleQuestions();
      const toHighlight = new Set();
      const newGhosts = [];
      let applied = 0;
      let singleCorrectClamps = 0;

      for (let i = 0; i < visible.length; i++) {
        const { q, titleEl } = visible[i];
        const nextTitleEl = visible[i + 1]?.titleEl || null;
        const aiVal = store.aiAnswers[q.index];
        if (!aiVal) continue;

        if (q.type === 'open-answer') {
          const inputEl = getScopedOpenInput(root, titleEl, nextTitleEl);
          if (inputEl) {
            newGhosts.push({ target: inputEl, text: aiVal });
            applied++;
          }
        } else {
          let targets = resolveMCTargetTexts(q, aiVal);
          if (targets.length === 0) continue;
          if (q.singleCorrect && targets.length > 1) {
            // One-answer question: a second highlight would point at a wrong option.
            targets = targets.slice(0, 1);
            singleCorrectClamps++;
          }
          const options = getScopedOptions(root, titleEl, nextTitleEl);
          let matchedThisQ = false;
          for (const t of targets) {
            const el = findBestOptionElement(q, t, options) || findFallbackOptionRow(q, t, root, titleEl, nextTitleEl);
            if (el) {
              toHighlight.add(el);
              matchedThisQ = true;
            }
          }
          if (matchedThisQ) applied++;
        }
      }

      // Diff highlights without flickering existing valid ones
      document.querySelectorAll('.sm-hl').forEach((el) => {
        if (!toHighlight.has(el)) el.classList.remove('sm-hl');
      });
      toHighlight.forEach((el) => {
        if (!el.classList.contains('sm-hl')) el.classList.add('sm-hl');
      });

      activeGhosts = newGhosts;
      renderGhostOverlays();
      lastClamped = singleCorrectClamps;
      return applied;
    } finally {
      isApplying = false;
    }
  }

  function clearAllOverlays(resetStored = false) {
    if (resetStored) store.aiAnswers = {};
    activeGhosts = [];
    document.querySelectorAll('.sm-hl').forEach((el) => el.classList.remove('sm-hl'));
    const overlayRoot = document.getElementById('sm-overlay-root');
    if (overlayRoot) overlayRoot.innerHTML = '';
  }


  function legacyCopy(text) {
    return new Promise((resolve, reject) => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      ta.remove();
      if (ok) resolve();
      else reject(new Error('copy-failed'));
    });
  }

  function copyToClipboard(text) {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return legacyCopy(text);
    return navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
  }

  function readClipboard() {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      return Promise.reject(new Error('unavailable'));
    }
    return navigator.clipboard.readText();
  }

  function setNativeFieldValue(el, value) {
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (el.isContentEditable || el.getAttribute?.('role') === 'textbox') {
      el.textContent = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  function handleAnswerText(rawText) {
    if (!rawText || !rawText.trim()) {
      showToast('Клипбордът е празен', 'error');
      return;
    }

    const parsed = parseAIResponse(rawText);
    const keys = Object.keys(parsed);
    if (keys.length === 0) {
      showToast('Не намерих отговори. Формат: Q1: A, Q2: текст…', 'error');
      return;
    }

    Object.assign(store.aiAnswers, parsed);
    const applied = applyVisibleAnswers();
    const visibleCount = getVisibleQuestions().length;
    const clampNote = lastClamped > 0 ? `, ${lastClamped} ограничен до 1` : '';
    showToast(`Готово: ${keys.length} отговора (${applied}/${visibleCount} на екрана${clampNote})`, 'ok');
  }


  function ensureOverlayRoot() {
    let root = document.getElementById('sm-overlay-root');
    if (!root && document.body) {
      root = document.createElement('div');
      root.id = 'sm-overlay-root';
      root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:99998;';
      document.body.appendChild(root);
    }
    return root;
  }

  function ensureUI() {
    if (!document.getElementById('sm-styles')) {
      const style = document.createElement('style');
      style.id = 'sm-styles';
      style.textContent = `
        .sm-hl {
          background-color: rgba(246, 200, 76, 0.22) !important;
          box-shadow: inset 3px 0 0 #c58b00 !important;
          outline: 1px solid rgba(197, 139, 0, 0.32) !important;
          outline-offset: -1px !important;
          border-radius: 4px !important;
          transition: background-color 160ms cubic-bezier(.2, .8, .2, 1), box-shadow 160ms cubic-bezier(.2, .8, .2, 1) !important;
        }
        .sm-ghost-answer {
          pointer-events: none;
          white-space: pre-wrap;
          word-break: break-word;
          box-sizing: border-box;
        }
        .sm-ghost-answer.is-empty {
          color: #8a8171;
          opacity: .82;
          overflow-y: auto;
        }
        .sm-ghost-answer.is-docked {
          color: #2b2721;
          background: #fffdf7;
          border: 1px solid #e3d9c8;
          border-left: 3px solid #c58b00;
          border-radius: 6px;
          box-shadow: 0 8px 24px rgba(31, 35, 40, 0.10);
          font: 500 13px/1.45 ui-sans-serif, -apple-system, "Segoe UI", sans-serif;
          padding: 9px 11px 10px;
          overflow-y: auto;
        }
        .sm-ghost-answer.is-docked::before {
          content: "ОТГОВОР";
          display: block;
          margin-bottom: 4px;
          color: #8a6a12;
          font: 600 9px/1.2 ui-monospace, SFMono-Regular, Consolas, monospace;
          letter-spacing: .12em;
        }
        .sm-keycap {
          background: #fffdf7;
          color: #6b6255;
          border: 1px solid #ddd2bf;
          border-bottom-color: #c9bca5;
          border-radius: 4px;
          font: 600 10px/1 ui-monospace, SFMono-Regular, Consolas, monospace;
          padding: 3px 5px;
          box-shadow: 0 1px 0 rgba(31, 35, 40, 0.08);
          pointer-events: none;
        }
        #sm-toast {
          position: fixed;
          bottom: 24px;
          right: 24px;
          z-index: 999999;
          max-width: 360px;
          background: #fffdf7;
          color: #23201b;
          border: 1px solid #e5dccb;
          border-left: 3px solid #c58b00;
          border-radius: 8px;
          box-shadow: 0 12px 32px rgba(31, 35, 40, 0.14), 0 2px 6px rgba(31, 35, 40, 0.08);
          padding: 9px 13px 11px;
          font: 500 13px/1.45 ui-sans-serif, -apple-system, "Segoe UI", sans-serif;
          pointer-events: none;
          opacity: 0;
          transform: translateY(8px);
          transition: opacity 160ms cubic-bezier(.2, .8, .2, 1), transform 160ms cubic-bezier(.2, .8, .2, 1);
          word-break: break-word;
        }
        #sm-toast::before {
          content: "SMC";
          display: block;
          margin-bottom: 3px;
          color: #8a6a12;
          font: 600 9px/1.2 ui-monospace, SFMono-Regular, Consolas, monospace;
          letter-spacing: .14em;
        }
        #sm-toast[data-tone="ok"] { border-left-color: #3f7d5c; }
        #sm-toast[data-tone="ok"]::before { color: #3f7d5c; }
        #sm-toast[data-tone="warn"] { border-left-color: #a15c00; }
        #sm-toast[data-tone="warn"]::before { color: #a15c00; }
        #sm-toast[data-tone="error"] { border-left-color: #b42318; }
        #sm-toast[data-tone="error"]::before { color: #b42318; }
        #sm-toast.show { opacity: 1; transform: translateY(0); }
        @media (max-width: 520px) {
          #sm-toast { left: 16px; right: 16px; bottom: 16px; max-width: none; }
        }
        @media (prefers-reduced-motion: reduce) {
          .sm-hl { transition: none !important; }
          #sm-toast { transition: none; transform: none; }
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    }

    if (!document.getElementById('sm-toast') && document.body) {
      const toast = document.createElement('div');
      toast.id = 'sm-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      toast.setAttribute('aria-atomic', 'true');
      toast.dataset.tone = 'info';
      document.body.appendChild(toast);
    }

    ensureOverlayRoot();
  }

  function showToast(msg, tone = 'info', duration = 2500) {
    ensureUI();
    const t = document.getElementById('sm-toast');
    if (!t) return;
    t.dataset.tone = tone;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._t);
    t._t = setTimeout(() => t.classList.remove('show'), duration);
  }


  let reapplyTimer = null;

  function scheduleReapply() {
    if (Object.keys(store.aiAnswers).length === 0) return;
    clearTimeout(reapplyTimer);
    reapplyTimer = setTimeout(() => applyVisibleAnswers(), 60);
  }

  function isOverlayMutation(m) {
    const el = m.target?.nodeType === 1 ? m.target : m.target?.parentElement;
    return !!el?.closest?.('#sm-overlay-root, #sm-toast, #sm-styles');
  }

  function isTyping(e) {
    const active = document.activeElement;
    const target = e.target;
    for (const el of [active, target]) {
      if (!el || el === document.body || el === document.documentElement) continue;
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
      if (el.isContentEditable || el.closest?.('[contenteditable="true"], [role="textbox"]')) return true;
    }
    return false;
  }

  function onReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  onReady(() => {
    ensureUI();

    // Reapply answers after navigation
    const observer = new MutationObserver((mutations) => {
      if (isApplying || Object.keys(store.aiAnswers).length === 0) return;
      if (mutations.every(isOverlayMutation)) return;
      scheduleReapply();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    // Keep ghost overlays synced on scroll, resize, and typing
    window.addEventListener('scroll', () => {
      if (activeGhosts.length > 0) renderGhostOverlays();
    }, true);
    window.addEventListener('resize', () => {
      if (activeGhosts.length > 0) renderGhostOverlays();
    });
    document.addEventListener('input', (e) => {
      if (activeGhosts.some((g) => g.target === e.target)) {
        renderGhostOverlays();
      }
    }, true);

    // Backup Ctrl+V outside inputs (no browser clipboard permission prompt)
    window.addEventListener('paste', (e) => {
      if (isTyping(e)) return;
      const text = e.clipboardData?.getData('text/plain');
      if (text && /\b(?:Q|Въпрос\s*)\d+\s*[:：.\-]/i.test(text)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        handleAnswerText(text);
      }
    }, true);

    document.addEventListener('keydown', (e) => {
      // Tab inside empty open-answer field accepts ghost suggestion
      if (e.code === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        const ghost = activeGhosts.find((g) => g.target === document.activeElement || g.target === e.target);
        if (ghost) {
          const val = (ghost.target.value !== undefined ? ghost.target.value : ghost.target.textContent) || '';
          if (!val.trim()) {
            e.preventDefault();
            e.stopPropagation();
            setNativeFieldValue(ghost.target, ghost.text);
            renderGhostOverlays();
            return;
          }
        }
      }

      // Alt+P: allow or block pasting into the site's answer fields
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyP') {
        e.preventDefault();
        e.stopPropagation();
        updateSettings({ pasteInFields: !settings.pasteInFields });
        showToast(settings.pasteInFields ? 'Поставянето в полетата е включено' : 'Поставянето в полетата е изключено', settings.pasteInFields ? 'ok' : 'warn');
        return;
      }

      if (isTyping(e)) return; // disable helper keybinds while typing in open answers
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      // Shortcuts use e.code (physical key): the Bulgarian layout turns e.key into ц/ж/ь.
      // Shift+C: copy all questions with prompt
      if (e.shiftKey && e.code === 'KeyC') {
        e.preventDefault();
        e.stopPropagation();

        const all = buildAllQuestionsText();
        if (!all) { showToast('Още няма въпроси — изчакай теста да зареди', 'warn'); return; }

        copyToClipboard(all)
          .then(() => showToast(`В клипборда: ${store.questions.length} въпроса с prompt`, 'ok'))
          .catch(() => showToast('Браузърът блокира копирането', 'error'));
        return;
      }

      // C: copy current question with prompt
      if (!e.shiftKey && e.code === 'KeyC') {
        e.preventDefault();
        e.stopPropagation();

        const idx = getCurrentQuestionIndex();
        const text = buildSingleQuestionText(idx);
        if (!text) { showToast('Още няма въпроси — изчакай теста да зареди', 'warn'); return; }

        copyToClipboard(text)
          .then(() => {
            const q = store.questions[idx - 1];
            showToast(`В клипборда: Q${idx} — ${q.title.substring(0, 50)}…`, 'ok');
          })
          .catch(() => showToast('Браузърът блокира копирането', 'error'));
        return;
      }

      // V: read answers from clipboard, save and apply
      if (!e.shiftKey && e.code === 'KeyV') {
        e.preventDefault();
        e.stopPropagation();

        readClipboard().then((clipText) => {
          handleAnswerText(clipText);
        }).catch(() => {
          showToast('Разреши достъп до клипборда или натисни Ctrl+V', 'error');
        });
        return;
      }

      // X: clear stored answers, highlights and ghosts
      if (!e.shiftKey && e.code === 'KeyX') {
        e.preventDefault();
        e.stopPropagation();
        clearAllOverlays(true);
        showToast('Изчистено');
        return;
      }
    }, true);
  });

  console.log('[SMC] Ready — C: copy Q, Shift+C: copy all, V / Ctrl+V: apply, X: clear, Alt+P: paste toggle');
})();
