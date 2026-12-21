(function () {
  var root = document.documentElement;
  function readStored() {
    try {
      return window.localStorage.getItem('theme');
    } catch (error) {
      return null;
    }
  }
  function resolve(value, prefersDark) {
    if (value === 'dark' || value === 'light') return value;
    if (value === 'system') return prefersDark ? 'dark' : 'light';
    return 'light';
  }
  var darkQuery = window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;
  function preference(value) {
    return value === 'dark' || value === 'system' ? value : 'light';
  }
  var nativeQueue = Promise.resolve();
  function applyNative(value) {
    var bridge = window.__TAURI_INTERNALS__;
    if (!bridge || typeof bridge.invoke !== 'function') return;
    var selected = preference(value);
    nativeQueue = nativeQueue
      .catch(function () {})
      .then(function () {
        return bridge.invoke('set_window_theme', { theme: selected });
      })
      .catch(function () {});
  }
  if (window.__TAURI_INTERNALS__ && window.navigator && /mac/i.test(window.navigator.userAgent)) {
    root.classList.add('platform-macos');
  }
  root.setAttribute('data-theme', resolve(readStored(), Boolean(darkQuery && darkQuery.matches)));
  applyNative(readStored());
  if (!window.__TAURI_INTERNALS__ && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', function () { applyNative(readStored()); }, { once: true });
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('wa-theme-preference', function (event) { applyNative(event.detail); });
  }
  if (darkQuery) {
    var onChange = function () {
      if (readStored() !== 'system') return;
      root.setAttribute('data-theme', darkQuery.matches ? 'dark' : 'light');
    };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onChange);
    else if (darkQuery.addListener) darkQuery.addListener(onChange);
  }
})();
