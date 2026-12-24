import { describe, expect, test } from 'bun:test';
import { bareImports, licenseFiles, render } from '../../scripts/release/third-party-licenses';

describe('licencias de terceros', () => {
  test('reconoce los archivos de licencia, avisos y patentes', () => {
    const names = ['LICENSE', 'license', 'LICENCE.md', 'COPYING', 'NOTICE.txt', 'PATENTS', 'UNLICENSE', 'LICENSE-LOGO', 'README.md', 'lib.rs', 'license.rs'];
    expect(licenseFiles(names)).toEqual(['LICENSE', 'license', 'LICENCE.md', 'COPYING', 'NOTICE.txt', 'PATENTS', 'UNLICENSE']);
  });

  test('falla y nombra todo lo que no tiene texto', () => {
    const components = [{ id: 'a 1', texts: ['T'] }, { id: 'b 2', texts: [] }, { id: 'c 3', texts: ['  '] }];
    expect(() => render(components)).toThrow('b 2, c 3');
  });

  test('un texto repetido sale una vez, con todos sus componentes', () => {
    const out = render([{ id: 'a 1', texts: ['MIT\r\n'] }, { id: 'b 2', texts: ['MIT\n'] }]);
    expect(out.match(/^MIT$/gm)).toHaveLength(1);
    expect(out).toContain('a 1, b 2');
  });

  test('extrae los paquetes importados, sin rutas propias', () => {
    const code = "import a from 'svelte/animate'; import '@tauri-apps/api/core'; import x from './y'; import('../z'); @import \"tailwindcss\"; import t from 'bun:test'; import v from 'astro:assets';";
    expect(bareImports(code)).toEqual(['@tauri-apps/api', 'svelte', 'tailwindcss']);
  });
});
