import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  BACKUP_RESTORE_DONE,
  BACKUP_RESTORE_ERROR,
  BACKUP_RESTORE_FAILED,
  type BackupGateView,
} from '../../src/scripts/chat-backup';
import { STORAGE_CODES, storageGateView } from '../../src/scripts/storage-gate';
import type { WaStorageCode, WaStorageState } from '../../src/types/wa-storage';
import {
  loadBackupMount,
  renderBackup,
  type BackupProps,
  type MountedBackup,
} from '../fixtures/storage-gate-backup-harness';
import { FakeTimers } from '../fixtures/storage-gate-harness';

const COPY = { created_at: 1_790_000_000, bytes: 1024 };
const viewFor = (storage: WaStorageState, retrying = false) =>
  storageGateView(storage, {
    locked: false,
    lockKeyringAlert: false,
    retrying,
    autoRetryElapsed: true,
  });
const propsFor = (storage: WaStorageState): BackupProps => ({
  storage,
  view: viewFor(storage),
  locked: false,
});
const failed = (code: WaStorageCode): WaStorageState => ({ phase: 'error', code });
const settle = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

let mountBackup: Awaited<ReturnType<typeof loadBackupMount>>;
let active: MountedBackup[] = [];
let calls = { restore: 0, skip: 0 };
let finish: () => void;
let fail: (error: unknown) => void;
let copy: typeof COPY | null;
const scope = globalThis as unknown as Record<string, unknown>;
const priorDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const body = {};
const fakeDocument = { body, activeElement: body as object };
const focused = { restore: 0, skip: 0 };
const fakeButton = (name: 'restore' | 'skip') => ({ focus: () => void (focused[name] += 1) });

beforeAll(async () => {
  mountBackup = await loadBackupMount();
});
beforeEach(() => {
  calls = { restore: 0, skip: 0 };
  focused.restore = focused.skip = 0;
  copy = COPY;
  const action = (name: 'restore' | 'skip') => () => {
    calls[name] += 1;
    return new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
  };
  scope.__backupApi = {
    status: async () => copy,
    restore: action('restore'),
    skip: action('skip'),
  };
  fakeDocument.activeElement = body;
  Object.defineProperty(globalThis, 'document', { value: fakeDocument, configurable: true });
});
afterEach(() => {
  for (const item of active.splice(0)) item.stop();
  delete scope.__backupApi;
  delete scope.__backupRender;
  if (priorDocument) Object.defineProperty(globalThis, 'document', priorDocument);
  else delete scope.document;
});

async function mounted(storage: WaStorageState, patch: Partial<BackupProps> = {}) {
  const item = mountBackup(
    { ...propsFor(storage), ...patch },
    { restore: fakeButton('restore'), skip: fakeButton('skip') },
  );
  active.push(item);
  await settle();
  return item;
}

describe('StorageGateBackup: botones según código y copia', () => {
  for (const withCopy of [true, false]) {
    test(`cada código ${withCopy ? 'con' : 'sin'} copia`, async () => {
      copy = withCopy ? COPY : null;
      for (const code of STORAGE_CODES) {
        const gate = (await mounted(failed(code))).gate();
        expect([code, gate.restore.visible, gate.skip.visible]).toEqual([
          code,
          code === 'corrupt' && withCopy,
          code === 'no_space' || code === 'backup_failed',
        ]);
      }
    });
  }

  test('bloqueada no muestra ninguno', async () => {
    for (const code of ['corrupt', 'no_space'] as const) {
      const gate = (await mounted(failed(code), { locked: true })).gate();
      expect([gate.restore.visible, gate.skip.visible]).toEqual([false, false]);
    }
  });
});

describe('StorageGateBackup: acción en curso', () => {
  for (const [name, code] of [
    ['restore', 'corrupt'],
    ['skip', 'backup_failed'],
  ] as const) {
    /** Pulsa dos veces: una sola llamada y botón desactivado. */
    async function pressed() {
      const item = await mounted(failed(code));
      item.click(name);
      item.click(name);
      expect(calls[name]).toBe(1);
      expect(item.gate()[name].disabled).toBe(true);
      return item;
    }

    /** La orden responde bien: el sidecar aún está reiniciando. */
    async function accepted() {
      const item = await pressed();
      finish();
      await settle();
      expect(item.gate()[name].disabled).toBe(true);
      // Repintar sin un estado nuevo del almacén no libera.
      item.set({ view: viewFor(failed(code)) });
      item.click(name);
      expect(calls[name]).toBe(1);
      expect(item.gate()[name].disabled).toBe(true);
      return item;
    }

    test(`${name}: aceptada, se libera con el siguiente estado del almacén`, async () => {
      const item = await accepted();
      item.set(propsFor(failed(code)));
      await settle();
      expect(item.gate()[name].disabled).toBe(false);
    });

    test(`${name}: aceptada y sin estado nuevo, se libera a los 60 s`, async () => {
      const timers = new FakeTimers();
      timers.install();
      try {
        const item = await accepted();
        timers.advance(59_999);
        expect(item.gate()[name].disabled).toBe(true);
        timers.advance(1);
        await settle();
        expect(item.gate()[name].disabled).toBe(false);
      } finally {
        timers.restore();
      }
    });

    test(`${name}: al cancelar se libera sin mensaje`, async () => {
      const item = await pressed();
      fail('cancelled');
      await settle();
      expect(item.gate()[name].disabled).toBe(false);
      expect(item.gate().message).toBe('');
    });

    test(`${name}: al fallar se libera con mensaje`, async () => {
      const item = await pressed();
      fail('sin detalle');
      await settle();
      expect(item.gate()[name].disabled).toBe(false);
      expect(item.gate().message.length).toBeGreaterThan(0);
    });
  }

  test('un fallo deja el texto fijo, sin lo que devolvió la orden', async () => {
    const item = await mounted(failed('corrupt'));
    item.click('restore');
    fail('/ruta/privada');
    await settle();
    expect(item.gate().message).toBe(BACKUP_RESTORE_ERROR);
  });
});

describe('StorageGateBackup: aviso tras restaurar', () => {
  for (const [restore, text] of [
    ['done', BACKUP_RESTORE_DONE],
    ['failed', BACKUP_RESTORE_FAILED],
  ] as const) {
    test(`${restore}: aparece, se cierra y no vuelve con el mismo estado`, async () => {
      const item = await mounted({ phase: 'ready', restore });
      expect(item.notice()).toBe(text);
      item.click('close');
      expect(item.notice()).toBeNull();
      item.set(propsFor({ phase: 'ready', restore }));
      expect(item.notice()).toBeNull();
    });
  }

  test('bloqueada espera al desbloqueo', async () => {
    const item = await mounted({ phase: 'ready', restore: 'done' }, { locked: true });
    expect(item.notice()).toBeNull();
    item.set({ locked: false });
    expect(item.notice()).toBe(BACKUP_RESTORE_DONE);
  });
});

/** El arnés no tiene DOM: comprueba a qué botón se pide el foco, no si el navegador lo acepta. */
describe('StorageGateBackup: foco tras reintentar', () => {
  async function cancelled(before: () => void, name: 'restore' | 'skip' = 'restore') {
    const item = await mounted(failed(name === 'restore' ? 'corrupt' : 'no_space'));
    item.click(name);
    before();
    fail('cancelled');
    await settle();
    return item;
  }

  test('si el foco se perdió, vuelve al botón usado', async () => {
    await cancelled(() => {});
    expect(focused.restore).toBeGreaterThan(0);
    expect(focused.skip).toBe(0);
    await cancelled(() => {}, 'skip');
    expect(focused.skip).toBeGreaterThan(0);
  });

  test('no quita el foco a otro elemento', async () => {
    await cancelled(() => (fakeDocument.activeElement = {}));
    expect(focused).toEqual({ restore: 0, skip: 0 });
  });

  test('tras el botón Reintentar de la tarjeta no lo pide', async () => {
    const item = await mounted(failed('corrupt'));
    item.set({ view: viewFor(failed('corrupt'), true) });
    item.set({ view: viewFor(failed('corrupt')) });
    expect(focused).toEqual({ restore: 0, skip: 0 });
  });

  test('bloqueada no lo pide', async () => {
    const item = await mounted(failed('corrupt'));
    item.click('restore');
    item.set({ locked: true });
    finish();
    await settle();
    expect(focused).toEqual({ restore: 0, skip: 0 });
  });
});

describe('StorageGateBackup: marcado', () => {
  const gate = (disabled: boolean, visible = true): BackupGateView => ({
    restore: { visible, disabled, label: 'Restaurar copia' },
    skip: { visible, disabled, label: 'Abrir sin copia' },
    message: '',
  });
  const view = viewFor(failed('corrupt'));
  const buttons = (html: string): string[] => html.match(/<button[\s\S]*?<\/button>/g) ?? [];
  const name = (button: string): string =>
    button.replace(/<!--[\s\S]*?-->/g, '').replace(/^<button[^>]*>|<\/button>$/g, '').trim();
  const isDisabled = (button: string): boolean => /^<button[^>]*\sdisabled(=""|[\s>])/.test(button);

  test('el nombre accesible es el texto visible y son botones normales', async () => {
    const found = buttons(await renderBackup(gate(false), view));
    expect(found.map(name)).toEqual(['Restaurar copia', 'Abrir sin copia']);
    for (const button of found) {
      expect(button).toContain('type="button"');
      expect(button).not.toContain('aria-label');
      expect(isDisabled(button)).toBe(false);
    }
  });

  test('desactivados por acción propia, reintento o vinculación', async () => {
    for (const [own, extra] of [
      [true, {}],
      [false, { retrying: true }],
      [false, { startingOver: true }],
    ] as const) {
      const found = buttons(await renderBackup(gate(own), { ...view, ...extra }));
      expect(found.map(isDisabled)).toEqual([true, true]);
    }
  });

  test('sin botones visibles no pinta nada pulsable', async () => {
    expect(buttons(await renderBackup(gate(false, false), view))).toEqual([]);
  });

  test('el aviso es role="status" y tiene botón Cerrar', async () => {
    const html = await renderBackup(gate(false, false), view, BACKUP_RESTORE_DONE);
    expect(html).toMatch(/id="storage-backup-notice"[^>]*role="status"/);
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain(BACKUP_RESTORE_DONE);
    expect(buttons(html).map(name)).toEqual(['Cerrar']);
  });
});
