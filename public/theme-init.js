(function () {
  var root = document.documentElement;
  // Tabla id → scheme duplicada de src/scripts/themes.ts porque este script
  // se carga antes de pintar y no puede importar módulos.
  // tests/unit/themes.test.ts verifica que coincide con el registro.
  var THEME_SCHEMES = {
    "light": "light",
    "dark": "dark",
    "grafito-oscuro": "dark",
    "oled": "dark",
    "cristal-oscuro": "dark",
    "cristal-puro": "dark",
    "macos": "dark",
  };
  var THEME_BACKDROPS = {
    "light": "prism",
    "dark": "prism",
    "grafito-oscuro": "desktop",
    "oled": "desktop",
    "cristal-oscuro": "desktop",
    "cristal-puro": "desktop",
    "macos": "desktop",
  };
  var SYSTEM_THEME = { "light": "light", "dark": "dark" };
  var DEFAULT_THEME = "light";

  function readStored(key) {
    try {
      return window.localStorage.getItem(key || 'theme');
    } catch (error) {
      return null;
    }
  }
  function hasTheme(id) {
    return typeof id === 'string' && Object.prototype.hasOwnProperty.call(THEME_SCHEMES, id);
  }
  function schemeOf(id) {
    return hasTheme(id) ? THEME_SCHEMES[id] : 'light';
  }
  function backdropOf(id) {
    return hasTheme(id) ? THEME_BACKDROPS[id] : 'prism';
  }
  function resolve(value, prefersDark) {
    if (value === 'system') return SYSTEM_THEME[prefersDark ? 'dark' : 'light'];
    if (hasTheme(value)) return value;
    return DEFAULT_THEME;
  }
  function applyAttributes(value, prefersDark) {
    var theme = resolve(value, prefersDark);
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-scheme', schemeOf(theme));
    root.setAttribute('data-window-backdrop', backdropOf(theme));
    currentBackdrop = backdropOf(theme);
  }
  var currentBackdrop = 'prism';
  var MATERIALS = ['under-window', 'under-page', 'sheet', 'titlebar', 'window-background', 'content-background', 'tooltip', 'full-screen-ui', 'menu', 'popover', 'sidebar', 'hud', 'none'];
  function validMaterial(value) { return MATERIALS.indexOf(value) >= 0 ? value : 'auto'; }
  var materialPreference = validMaterial(readStored('glass-material'));
  var rawIntensity = readStored('glass-intensity');
  var numberIntensity = rawIntensity !== null && /^-?\d+(?:\.\d+)?$/.test(rawIntensity)
    ? Number(rawIntensity) : NaN;
  var intensity = Number.isFinite(numberIntensity)
    ? Math.max(0, Math.min(100, Math.round(numberIntensity))) : 50;
  if (root.style && typeof root.style.setProperty === 'function') {
    root.style.setProperty('--glass-intensity', String(intensity / 100));
  }
  // Duplicado del validador de preferencias para aplicarlo antes del primer dibujo.
  var rawTransparency = readStored('glass-transparency');
  var transparency = 60;
  if (rawTransparency !== null) {
    if (/^\d+$/.test(rawTransparency) && Number(rawTransparency) <= 100) transparency = Number(rawTransparency);
  } else if (Number.isFinite(numberIntensity)) {
    transparency = Math.max(0, Math.min(100, Math.round(60 - (intensity - 50) * 0.3)));
  }
  if ((rawTransparency !== null || Number.isFinite(numberIntensity)) && root.style && typeof root.style.setProperty === 'function') {
    root.style.setProperty('--glass-transparency', String(transparency / 100));
  }
  var glassStyle = readStored('glass');
  root.setAttribute('data-glass', glassStyle === 'satin' || glassStyle === 'arctic' ? glassStyle : 'translucent');
  root.setAttribute('data-glass-extreme', readStored('glass-extreme') === 'on' ? 'on' : 'off');
  var darkQuery = window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;
  function preference(value) {
    // La ventana nativa solo entiende light, dark y system.
    if (value === 'system') return 'system';
    return hasTheme(value) ? THEME_SCHEMES[value] : 'light';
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
  // Mantener sincronizada con --desktop-effective-transparency en desktop-glass.css.
  function effectiveTransparency(value, style) {
    value = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 60;
    var offset = style === 'satin' ? -12 : style === 'arctic' ? 12 : 0;
    return Math.round(Math.max(0, Math.min(100, value + offset * Math.max(0, Math.min(1, (100 - value) / 40)))));
  }
  function applyMaterial() {
    var bridge = window.__TAURI_INTERNALS__;
    if (!bridge || typeof bridge.invoke !== 'function' || !root.classList.contains('platform-macos') || typeof window.getComputedStyle !== 'function') return;
    var material = currentBackdrop === 'desktop' && materialPreference !== 'auto'
      ? materialPreference
      : window.getComputedStyle(root).getPropertyValue('--window-material').trim() || 'under-window';
    var args = { material: material };
    if (currentBackdrop === 'desktop') {
      var value = Number.parseFloat(window.getComputedStyle(root).getPropertyValue('--glass-transparency'));
      args.transparency = effectiveTransparency(Number.isFinite(value) ? value * 100 : transparency, readStored('glass'));
    }
    nativeQueue = nativeQueue.catch(function () {}).then(function () {
      return bridge.invoke('set_window_material', args);
    }).catch(function () {});
  }
  // Como máximo una actualización por 33 ms y siempre se envía el último valor.
  var pendingMaterialFrame = false;
  var lastMaterialFrame = -Infinity;
  function scheduleMaterial() {
    if (!window.requestAnimationFrame) { applyMaterial(); return; }
    if (pendingMaterialFrame) return;
    pendingMaterialFrame = true;
    function frame(now) {
      if (now - lastMaterialFrame < 1000 / 30) { window.requestAnimationFrame(frame); return; }
      pendingMaterialFrame = false;
      lastMaterialFrame = now;
      applyMaterial();
    }
    window.requestAnimationFrame(frame);
  }
  if (window.__TAURI_INTERNALS__ && window.navigator && /mac/i.test(window.navigator.userAgent)) {
    root.classList.add('platform-macos');
  }
  var stored = readStored();
  applyAttributes(stored, Boolean(darkQuery && darkQuery.matches));
  applyNative(stored);
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', applyMaterial, { once: true });
  }
  if (!window.__TAURI_INTERNALS__ && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', function () { applyNative(readStored()); }, { once: true });
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('wa-theme-preference', function (event) {
      currentBackdrop = backdropOf(resolve(event.detail, Boolean(darkQuery && darkQuery.matches)));
      applyNative(event.detail); applyMaterial();
    });
    window.addEventListener('wa-glass-change', scheduleMaterial);
    window.addEventListener('wa-window-material', function (event) {
      materialPreference = validMaterial(event.detail);
      applyMaterial();
    });
  }
  if (darkQuery) {
    var onChange = function () {
      if (readStored() !== 'system') return;
      applyAttributes('system', darkQuery.matches);
    };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onChange);
    else if (darkQuery.addListener) darkQuery.addListener(onChange);
  }
})();
