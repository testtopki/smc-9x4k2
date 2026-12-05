// dumper.js — captures everything from the page and downloads as JSON
// press D to download the dump file, then drop it into the chat
(() => {
  'use strict';

  const dump = {
    url: location.href,
    timestamp: new Date().toISOString(),
    network: [],     // all fetch/XHR responses
    rscPayloads: [], // Next.js RSC script contents
    dom: null,       // full page HTML snapshot
    fiberTree: null,  // React component tree
    scripts: [],     // inline script contents
    localStorage: {},
    sessionStorage: {},
  };

  // ── 1. Hook fetch ──
  const _origFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await _origFetch.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      const clone = response.clone();
      clone.text().then((body) => {
        dump.network.push({
          type: 'fetch',
          url,
          status: response.status,
          contentType: response.headers?.get?.('content-type') || '',
          bodyLength: body.length,
          body: body.substring(0, 500000), // cap at 500KB per response
          ts: Date.now(),
        });
      }).catch(() => {});
    } catch (_) {}
    return response;
  };

  // ── 2. Hook XMLHttpRequest ──
  const _origOpen = XMLHttpRequest.prototype.open;
  const _origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._dumpMeta = { method, url };
    return _origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', function () {
      try {
        dump.network.push({
          type: 'xhr',
          method: this._dumpMeta?.method,
          url: this._dumpMeta?.url,
          status: this.status,
          contentType: this.getResponseHeader('content-type') || '',
          bodyLength: (this.responseText || '').length,
          body: (this.responseText || '').substring(0, 500000),
          ts: Date.now(),
        });
      } catch (_) {}
    });
    return _origSend.apply(this, args);
  };

  // ── 3. Capture RSC payloads (Next.js inline scripts) ──
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeName === 'SCRIPT' && !node.src) {
          const text = node.textContent || '';
          if (text.includes('__next_f') || text.includes('self.__next_f')) {
            dump.rscPayloads.push(text.substring(0, 200000));
          }
        }
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  // ── 4. React fiber tree walker ──
  function dumpFiberTree() {
    const rootEl = document.getElementById('__next') ||
                   document.querySelector('[data-reactroot]') ||
                   document.body;

    const fiberKey = Object.keys(rootEl).find((k) =>
      k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
    );
    if (!fiberKey) return { error: 'no React fiber found' };

    const tree = [];
    const seen = new WeakSet();

    const walkFiber = (fiber, depth = 0) => {
      if (!fiber || depth > 30 || seen.has(fiber)) return;
      seen.add(fiber);

      try {
        const node = {
          depth,
          type: typeof fiber.type === 'string' ? fiber.type :
                typeof fiber.type === 'function' ? (fiber.type.displayName || fiber.type.name || 'Component') :
                String(fiber.tag),
          props: null,
          state: null,
        };

        // Serialize props (safe subset)
        try {
          const props = fiber.memoizedProps || fiber.pendingProps;
          if (props) {
            node.props = safeSerialize(props, 3);
          }
        } catch (_) {}

        // Serialize state
        try {
          let stateNode = fiber.memoizedState;
          const states = [];
          let i = 0;
          while (stateNode && i < 20) {
            if (stateNode.memoizedState !== undefined) {
              states.push(safeSerialize(stateNode.memoizedState, 3));
            }
            stateNode = stateNode.next;
            i++;
          }
          if (states.length > 0) node.state = states;
        } catch (_) {}

        tree.push(node);
      } catch (_) {}

      if (fiber.child) walkFiber(fiber.child, depth + 1);
      if (fiber.sibling) walkFiber(fiber.sibling, depth);
    };

    walkFiber(rootEl[fiberKey]);
    return tree;
  }

  // ── 5. Safe serializer (avoids circular refs, DOM nodes, functions) ──
  function safeSerialize(obj, maxDepth = 4, depth = 0) {
    if (depth > maxDepth) return '[max depth]';
    if (obj === null || obj === undefined) return obj;
    if (typeof obj === 'string') return obj.substring(0, 2000);
    if (typeof obj === 'number' || typeof obj === 'boolean') return obj;
    if (typeof obj === 'function') return `[fn: ${obj.name || 'anonymous'}]`;
    if (obj instanceof HTMLElement) return `[DOM: ${obj.tagName}.${obj.className?.substring?.(0, 60) || ''}]`;
    if (obj instanceof Node) return '[Node]';

    if (Array.isArray(obj)) {
      return obj.slice(0, 50).map((item) => safeSerialize(item, maxDepth, depth + 1));
    }

    if (typeof obj === 'object') {
      const result = {};
      const keys = Object.keys(obj);
      for (const key of keys.slice(0, 50)) {
        try {
          result[key] = safeSerialize(obj[key], maxDepth, depth + 1);
        } catch (_) {
          result[key] = '[error reading]';
        }
      }
      if (keys.length > 50) result['...truncated'] = `${keys.length - 50} more keys`;
      return result;
    }
    return String(obj).substring(0, 200);
  }

  // ── 6. Collect everything and download ──
  function collectAndDownload() {
    // DOM snapshot
    dump.dom = document.documentElement.outerHTML.substring(0, 2000000); // 2MB cap

    // React fiber
    try {
      dump.fiberTree = dumpFiberTree();
    } catch (e) {
      dump.fiberTree = { error: e.message };
    }

    // Inline scripts
    document.querySelectorAll('script:not([src])').forEach((s) => {
      const text = s.textContent || '';
      if (text.length > 10) {
        dump.scripts.push(text.substring(0, 100000));
      }
    });

    // Storage
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        dump.localStorage[k] = localStorage.getItem(k)?.substring(0, 50000);
      }
    } catch (_) {}

    try {
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        dump.sessionStorage[k] = sessionStorage.getItem(k)?.substring(0, 50000);
      }
    } catch (_) {}

    // Download
    const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `smartest-dump-${Date.now()}.json`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
  }

  // ── 7. Keybind: D to dump ──
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'd' && e.key !== 'D') return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;

    e.preventDefault();
    e.stopPropagation();
    collectAndDownload();
  }, true);

  console.log('[SmarTest Dumper] Ready — press D to download page dump');
})();
