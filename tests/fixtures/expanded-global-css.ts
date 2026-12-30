import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const ROOT = join(import.meta.dir, '../..');
const GLOBAL_CSS = join(ROOT, 'src/styles/global.css');
const LOCAL_IMPORT = /^[ \t]*@import\s+(?:url\()?\s*['"](\.\.?\/[^'"]+)['"]\s*\)?\s*;[ \t]*$/gm;

function expand(file: string, stack: Set<string>): string {
  const css = readFileSync(file, 'utf8');
  return css.replace(LOCAL_IMPORT, (_line, specifier: string) => {
    const target = resolve(dirname(file), specifier);
    if (stack.has(target)) throw new Error(`@import circular en ${file}: ${specifier}`);
    return expand(target, new Set([...stack, target])).trimEnd();
  });
}

/** Devuelve `src/styles/global.css` con sus `@import` locales expandidos en orden. */
export function expandedGlobalCss(): string {
  return expand(GLOBAL_CSS, new Set([GLOBAL_CSS]));
}
