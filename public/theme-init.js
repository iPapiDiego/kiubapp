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
  function writeStored(key, value) {
    try {
      if (typeof window.localStorage.setItem === 'function') window.localStorage.setItem(key, value);
    } catch (error) { /* El ajuste sigue activo en memoria. */ }
  }
  function removeStored(key) {
    try {
      if (typeof window.localStorage.removeItem === 'function') window.localStorage.removeItem(key);
    } catch (error) { /* Almacenamiento no disponible. */ }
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

  // Tamaño del texto (duplicado de src/scripts/text-scale.ts para aplicarlo
  // antes del primer pintado y sin parpadeo).
  var TEXT_SCALE_KEY = 'text-scale';
  var TEXT_SCALES = { "small": true, "normal": true, "large": true, "xlarge": true };
  function validTextScale(value) {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TEXT_SCALES, value)
      ? value
      : 'normal';
  }
  function applyTextScale(value) {
    if (root && typeof root.setAttribute === 'function') {
      root.setAttribute('data-text-scale', validTextScale(value));
    }
  }

  // Modo presentación (duplicado de src/scripts/presentation-state.ts): se
  // aplica antes del primer pintado para que nunca se vea un destello con datos.
  var PRESENTATION_KEY = 'presentation';
  function applyPresentation(active) {
    if (root && typeof root.setAttribute === 'function') {
      root.setAttribute('data-presentation', active === true || active === 'on' ? 'on' : 'off');
    }
  }
  applyPresentation(readStored(PRESENTATION_KEY));

  // Color de acento y tono del cristal (listas cerradas, duplicadas de
  // src/scripts/accent-color.ts). El valor por defecto no pone atributo.
  var ACCENTS = ['green', 'blue', 'teal', 'purple', 'pink', 'orange'];
  var GLASS_TONES = ['night', 'forest', 'violet', 'wine'];
  function applyChoice(attribute, key, allowed) {
    var value = readStored(key);
    if (allowed.indexOf(value) >= 0) root.setAttribute(attribute, value);
  }

  // Preferencias de cristal por tema (duplicado de glass-preferences.ts para
  // aplicarlas antes del primer pintado sin importar módulos).
  var GLASS_THEMES_KEY = 'glass-themes';
  var LEGACY_KEYS = ['glass', 'glass-transparency', 'glass-intensity', 'glass-material', 'glass-extreme'];
  var MATERIALS = ['under-window', 'under-page', 'sheet', 'titlebar', 'window-background', 'content-background', 'tooltip', 'full-screen-ui', 'menu', 'popover', 'sidebar', 'hud', 'none'];
  function validMaterial(value) { return value === 'auto' || MATERIALS.indexOf(value) >= 0 ? value : 'auto'; }
  function storedMaterial(value) { return value === 'auto' || MATERIALS.indexOf(value) >= 0 ? value : null; }
  function validStyle(value) { return value === 'satin' || value === 'translucent' || value === 'arctic' ? value : null; }
  function validTransparency(value) {
    if (typeof value === 'number') {
      return Number.isSafeInteger(value) && value >= 0 && value <= 100 ? value : null;
    }
    if (typeof value === 'string' && /^\d+$/.test(value)) {
      var parsed = Number(value);
      return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 100 ? parsed : null;
    }
    return null;
  }
  function convertIntensity(raw) {
    if (raw === null || !/^-?\d+(?:\.\d+)?$/.test(raw)) return null;
    var number = Number(raw);
    if (!Number.isFinite(number)) return null;
    var intensity = Math.max(0, Math.min(100, Math.round(number)));
    return Math.max(0, Math.min(100, Math.round(60 - (intensity - 50) * 0.3)));
  }
  function cleanEntry(entry) {
    var clean = {};
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return clean;
    var style = validStyle(entry.style);
    if (style) clean.style = style;
    var transparency = validTransparency(entry.transparency);
    if (transparency !== null) clean.transparency = transparency;
    if (typeof entry.extreme === 'boolean') clean.extreme = entry.extreme;
    var material = storedMaterial(entry.material);
    if (material) clean.material = material;
    return clean;
  }
  function readMap() {
    var raw = readStored(GLASS_THEMES_KEY);
    if (raw === null) return {};
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return parsed;
    } catch (error) {
      return {};
    }
  }
  function hasLegacyKeys() {
    for (var i = 0; i < LEGACY_KEYS.length; i++) {
      if (readStored(LEGACY_KEYS[i]) !== null) return true;
    }
    return false;
  }
  function migrateLegacy(activeTheme) {
    var legacyStyle = readStored('glass');
    var legacyTransparency = readStored('glass-transparency');
    var legacyIntensity = readStored('glass-intensity');
    var legacyMaterial = readStored('glass-material');
    var legacyExtreme = readStored('glass-extreme');
    if (legacyStyle === null && legacyTransparency === null && legacyIntensity === null &&
        legacyMaterial === null && legacyExtreme === null) return null;
    var map = readMap();
    var entry = cleanEntry(map[activeTheme]);
    if (entry.style === undefined) {
      var style = validStyle(legacyStyle);
      if (style) entry.style = style;
    }
    if (entry.transparency === undefined) {
      var transparency = null;
      if (legacyTransparency !== null) transparency = validTransparency(legacyTransparency);
      else if (legacyIntensity !== null) transparency = convertIntensity(legacyIntensity);
      if (transparency !== null) entry.transparency = transparency;
    }
    if (entry.material === undefined && legacyMaterial !== null) {
      var material = storedMaterial(legacyMaterial);
      if (material) entry.material = material;
    }
    if (entry.extreme === undefined) {
      if (legacyExtreme === 'on') entry.extreme = true;
      else if (legacyExtreme === 'off') entry.extreme = false;
    }
    if (Object.keys(entry).length > 0) map[activeTheme] = entry;
    writeStored(GLASS_THEMES_KEY, JSON.stringify(map));
    for (var i = 0; i < LEGACY_KEYS.length; i++) removeStored(LEGACY_KEYS[i]);
    return entry;
  }
  function glassFor(theme) {
    var map = readMap();
    if (Object.prototype.hasOwnProperty.call(map, theme)) return cleanEntry(map[theme]);
    if (hasLegacyKeys()) {
      var migrated = migrateLegacy(theme);
      if (migrated) return migrated;
    }
    return {};
  }

  var currentTheme = DEFAULT_THEME;
  var currentBackdrop = 'prism';
  function applyAttributes(value, prefersDark) {
    var theme = resolve(value, prefersDark);
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-scheme', schemeOf(theme));
    root.setAttribute('data-window-backdrop', backdropOf(theme));
    currentTheme = theme;
    currentBackdrop = backdropOf(theme);
  }
  function applyGlassState(theme) {
    var entry = glassFor(theme);
    root.setAttribute('data-glass', entry.style || 'translucent');
    root.setAttribute('data-glass-extreme', entry.extreme === true ? 'on' : 'off');
    if (root.style && typeof root.style.setProperty === 'function') {
      if (typeof entry.transparency === 'number') {
        root.style.setProperty('--glass-transparency', String(entry.transparency / 100));
      } else if (typeof root.style.removeProperty === 'function') {
        root.style.removeProperty('--glass-transparency');
      }
    }
    return entry;
  }

  var materialPreference = 'auto';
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
    if (!bridge || typeof bridge.invoke !== 'function' || !root.classList || !root.classList.contains('platform-macos') || typeof window.getComputedStyle !== 'function') return;
    var entry = glassFor(currentTheme);
    var material = currentBackdrop === 'desktop' && materialPreference !== 'auto'
      ? materialPreference
      : window.getComputedStyle(root).getPropertyValue('--window-material').trim() || 'under-window';
    var args = { material: material };
    if (currentBackdrop === 'desktop') {
      var value = Number.parseFloat(window.getComputedStyle(root).getPropertyValue('--glass-transparency'));
      var fallback = typeof entry.transparency === 'number' ? entry.transparency : 60;
      var style = entry.style || 'translucent';
      args.transparency = effectiveTransparency(Number.isFinite(value) ? value * 100 : fallback, style);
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
  if (window.__TAURI_INTERNALS__ && window.navigator && /linux/i.test(window.navigator.userAgent)) {
    root.classList.add('platform-linux');
    // Rust indica si la ventana nació transparente; el ajuste la apaga en caliente.
    var graphics = window.__KIUB_GRAPHICS__;
    if (graphics && graphics.windowTransparent === true && readStored('linux-transparency') !== 'off') {
      root.classList.add('linux-transparent');
    }
    if (graphics && graphics.contain === false) root.classList.add('linux-no-contain');
    if (graphics && graphics.titlebar === true) {
      root.classList.add('linux-titlebar');
      if (graphics.windowTransparent === true) root.classList.add('linux-rounded');
    }
    // Velo más ligero solo si el escritorio desenfoca (lo anuncia o lo dice la persona).
    if (graphics && graphics.windowTransparent === true && (graphics.blur === true || readStored('linux-own-blur') === 'on')) {
      root.classList.add('linux-blur');
    }
  }
  var stored = readStored();
  var initialPrefersDark = Boolean(darkQuery && darkQuery.matches);
  applyTextScale(readStored(TEXT_SCALE_KEY));
  applyChoice('data-accent', 'accent-color', ACCENTS);
  applyChoice('data-glass-tone', 'glass-tone', GLASS_TONES);
  currentTheme = resolve(stored, initialPrefersDark);
  migrateLegacy(currentTheme);
  applyAttributes(stored, initialPrefersDark);
  var initialGlass = applyGlassState(currentTheme);
  materialPreference = initialGlass.material || 'auto';
  applyNative(stored);
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', applyMaterial, { once: true });
  }
  if (!window.__TAURI_INTERNALS__ && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', function () { applyNative(readStored()); }, { once: true });
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('wa-theme-preference', function (event) {
      applyAttributes(event.detail, Boolean(darkQuery && darkQuery.matches));
      var entry = applyGlassState(currentTheme);
      materialPreference = entry.material || 'auto';
      applyNative(event.detail);
      applyMaterial();
    });
    window.addEventListener('wa-glass-change', scheduleMaterial);
    window.addEventListener('wa-text-scale-change', function (event) {
      applyTextScale(event && event.detail);
    });
    window.addEventListener('wa-presentation-change', function (event) {
      var detail = event && event.detail;
      applyPresentation(detail && typeof detail === 'object' ? detail.active : detail);
    });
    window.addEventListener('wa-window-material', function (event) {
      materialPreference = validMaterial(event.detail);
      applyMaterial();
    });
  }
  if (darkQuery) {
    var onChange = function () {
      if (readStored() !== 'system') return;
      applyAttributes('system', darkQuery.matches);
      var entry = applyGlassState(currentTheme);
      materialPreference = entry.material || 'auto';
      applyNative('system');
      applyMaterial();
    };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onChange);
    else if (darkQuery.addListener) darkQuery.addListener(onChange);
  }
})();
