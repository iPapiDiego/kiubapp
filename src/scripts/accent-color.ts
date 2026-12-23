/**
 * «Color de acento» y «Tono del cristal» de Ajustes > Apariencia. Valores de
 * lista cerrada, guardados en `localStorage` y reflejados en
 * `html[data-accent]` / `html[data-glass-tone]` (ver `styles/accent.css`). La
 * opción por defecto no pone atributo: el tema queda tal cual.
 * `public/theme-init.js` duplica las listas para aplicarlas antes de pintar.
 */
import { withThemeTransition } from './theme-transition';

export const ACCENT_STORAGE_KEY = 'accent-color';
export const GLASS_TONE_STORAGE_KEY = 'glass-tone';

export const ACCENTS = [
  { id: 'theme', label: 'Original del tema', swatch: null },
  { id: 'green', label: 'Verde WhatsApp', swatch: '#25d366' },
  { id: 'blue', label: 'Azul', swatch: '#2f86e8' },
  { id: 'teal', label: 'Turquesa', swatch: '#17b3bd' },
  { id: 'purple', label: 'Morado', swatch: '#8b5cf6' },
  { id: 'pink', label: 'Rosa', swatch: '#e8558f' },
  { id: 'orange', label: 'Naranja', swatch: '#f28c28' },
] as const;

export const GLASS_TONES = [
  { id: 'neutral', label: 'Neutro', swatch: '#6b7280' },
  { id: 'night', label: 'Azul noche', swatch: '#1e4a9c' },
  { id: 'forest', label: 'Verde bosque', swatch: '#1c6b43' },
  { id: 'violet', label: 'Violeta', swatch: '#5533a8' },
  { id: 'wine', label: 'Vino', swatch: '#86213f' },
] as const;

export type AccentId = (typeof ACCENTS)[number]['id'];
export type GlassToneId = (typeof GLASS_TONES)[number]['id'];

export function parseAccent(value: string | null): AccentId {
  return ACCENTS.find((option) => option.id === value)?.id ?? 'theme';
}

export function parseGlassTone(value: string | null): GlassToneId {
  return GLASS_TONES.find((option) => option.id === value)?.id ?? 'neutral';
}

/** Índice al que llevan las flechas, Inicio y Fin dentro de un radiogroup. */
export function nextRadioIndex(key: string, current: number, count: number): number | null {
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowRight' || key === 'ArrowDown') return (current + 1) % count;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (current - 1 + count) % count;
  return null;
}

interface Preference {
  storageKey: string;
  /** Atributo `data-*` que se escribe en los botones. */
  option: string;
  /** Clave de `dataset` de `<html>`. */
  rootKey: 'accent' | 'glassTone';
  fallback: string;
  parse: (value: string | null) => string;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Sin almacenamiento el ajuste sigue activo en memoria.
  }
}

function setupRadioGroup(preference: Preference): void {
  const { storageKey, option, rootKey, fallback, parse } = preference;
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(`[data-${option}]`)];
  const idOf = (button: HTMLButtonElement): string => parse(button.getAttribute(`data-${option}`));
  const apply = (value: string): void => {
    const root = document.documentElement;
    if (value === fallback) delete root.dataset[rootKey];
    else root.dataset[rootKey] = value;
    buttons.forEach((button) => {
      const checked = idOf(button) === value;
      button.setAttribute('aria-checked', String(checked));
      button.tabIndex = checked ? 0 : -1;
    });
  };
  const select = (value: string): void => {
    store(storageKey, value);
    withThemeTransition(() => apply(parse(read(storageKey) ?? value)));
  };
  buttons.forEach((button, index) => {
    button.addEventListener('click', () => select(idOf(button)));
    button.addEventListener('keydown', (event) => {
      const next = nextRadioIndex(event.key, index, buttons.length);
      const target = next === null ? undefined : buttons[next];
      if (!target) return;
      event.preventDefault();
      target.focus();
      select(idOf(target));
    });
  });
  apply(parse(read(storageKey)));
}

/** Conecta las dos tarjetas de Ajustes. */
export function setupAccentSettings(): void {
  setupRadioGroup({
    storageKey: ACCENT_STORAGE_KEY,
    option: 'accent-option',
    rootKey: 'accent',
    fallback: 'theme',
    parse: parseAccent,
  });
  setupRadioGroup({
    storageKey: GLASS_TONE_STORAGE_KEY,
    option: 'glass-tone-option',
    rootKey: 'glassTone',
    fallback: 'neutral',
    parse: parseGlassTone,
  });
}
