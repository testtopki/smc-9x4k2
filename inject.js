// inject.js — content script (isolated world)
// bridges the payload into the page's main world so it can
// hook fetch, override event listeners, and access React internals
(() => {
  const s = document.createElement('script');
  s.src = chrome.runtime.getURL('payload.js');
  s.onload = () => s.remove();
  (document.head || document.documentElement).appendChild(s);
})();
