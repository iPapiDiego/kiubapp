import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  BACKUP_RESTART_WAIT_MS,
  BACKUP_RESTORE_BUSY_LABEL,
  BACKUP_RESTORE_ERROR,
  BACKUP_RESTORE_LABEL,
  BACKUP_SKIP_BUSY_LABEL,
  BACKUP_SKIP_LABEL,
  BACKUP_SUMMARY_CHECKING,
  BACKUP_SUMMARY_ERROR,
  BACKUP_SUMMARY_NO_COPY,
  createChatBackup,
  type BackupGateView,
  type ChatBackupApi,
} from '../../src/scripts/chat-backup';
import { storageGateView } from '../../src/scripts/storage-gate';
import type { ChatBackupStatus } from '../../src/types/chat-backup';
import type { WaStorageState } from '../../src/types/wa-storage';
import {
  loadBackupMount,
  renderBackup,
  type MountedBackup,
} from '../fixtures/storage-gate-backup-harness';

const COPY: ChatBackupStatus = { created_at: 1_790_000_000, bytes: 1024 };
const failed = (code: WaStorageState['code']): WaStorageState => ({
  phase: 'error',
  code,
});
const viewFor = (storage: WaStorageState) =>
  storageGateView(storage, {
    locked: false,
    lockKeyringAlert: false,
    retrying: false,
    autoRetryElapsed: true,
  });
const settle = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('copia: recarga y respuestas viejas', () => {
  test('descarta una consulta vieja cuando cambia el almacén', async () => {
    let calls = 0;
    let resolveFirst!: (value: ChatBackupStatus | null) => void;
    let resolveSecond!: (value: ChatBackupStatus | null) => void;
    const api: ChatBackupApi = {
      status: () => {
        calls += 1;
        return new Promise((resolve) => {
          if (calls === 1) resolveFirst = resolve;
          else resolveSecond = resolve;
        });
      },
      restore: async () => {},
      skip: async () => {},
    };
    const backup = createChatBackup(api);
    backup.setLocked(false);
    backup.setStorage(failed('corrupt'));
    const first = backup.refresh();
    backup.setStorage({ phase: 'ready' });
    const second = backup.refresh();
    resolveFirst(COPY);
    await first;
    expect(backup.settings().summary).toBe(BACKUP_SUMMARY_CHECKING);
    resolveSecond(COPY);
    await second;
    expect(backup.settings().summary).toContain('2026');
    backup.dispose();
  });

  test('al llegar corrupt se vuelve a consultar la copia', async () => {
    const mountBackup = await loadBackupMount();
    const scope = globalThis as unknown as Record<string, unknown>;
    let copy: ChatBackupStatus | null = null;
    let statusCalls = 0;
    scope.__backupApi = {
      status: async () => {
        statusCalls += 1;
        return copy;
      },
      restore: async () => {},
      skip: async () => {},
    };
    const refs = { restore: { focus: () => {} }, skip: { focus: () => {} } };
    const item = mountBackup(
      { view: viewFor({ phase: 'starting' }), storage: { phase: 'starting' }, locked: false },
      refs,
    );
    try {
      await settle();
      copy = COPY;
      item.set({ view: viewFor(failed('corrupt')), storage: failed('corrupt') });
      await settle();
      expect(statusCalls).toBeGreaterThan(1);
      expect(item.gate().restore.visible).toBe(true);
    } finally {
      item.stop();
      delete scope.__backupApi;
    }
  });
});

describe('copia: estados del resumen en Ajustes', () => {
  test('distingue comprobando, error de consulta y todavía no hay copia', async () => {
    let mode: 'fail' | 'null' = 'fail';
    let resolvePending!: (value: ChatBackupStatus | null) => void;
    let deferred: Promise<ChatBackupStatus | null> | null = null;
    const api: ChatBackupApi = {
      status: () => {
        if (deferred) return deferred;
        if (mode === 'fail') return Promise.reject(new Error('sin permiso'));
        return Promise.resolve(null);
      },
      restore: async () => {},
      skip: async () => {},
    };
    const backup = createChatBackup(api);
    backup.setLocked(false);
    expect(backup.settings().summary).toBe(BACKUP_SUMMARY_CHECKING);
    await backup.refresh();
    expect(backup.settings().summary).toBe(BACKUP_SUMMARY_ERROR);
    expect(backup.settings().restore.disabled).toBe(true);
    mode = 'null';
    deferred = new Promise((resolve) => {
      resolvePending = resolve;
    });
    const pending = backup.refresh();
    expect(backup.settings().summary).toBe(BACKUP_SUMMARY_CHECKING);
    deferred = null;
    resolvePending(null);
    await pending;
    expect(backup.settings().summary).toBe(BACKUP_SUMMARY_NO_COPY);
    expect(backup.settings().restore.disabled).toBe(true);
    backup.dispose();
  });
});

describe('copia: bloqueo de botones durante la acción y el reinicio', () => {
  async function ready(code: 'corrupt' | 'no_space') {
    let finish!: () => void;
    let reject!: (error: unknown) => void;
    const calls = { restore: 0, skip: 0 };
    const api: ChatBackupApi = {
      status: async () => COPY,
      restore: () => {
        calls.restore += 1;
        return new Promise<void>((resolve, fail) => {
          finish = resolve;
          reject = fail;
        });
      },
      skip: () => {
        calls.skip += 1;
        return new Promise<void>((resolve, fail) => {
          finish = resolve;
          reject = fail;
        });
      },
    };
    const backup = createChatBackup(api);
    backup.setLocked(false);
    backup.setStorage(failed(code));
    await backup.refresh();
    return { backup, calls, finish: () => finish(), fail: (e: unknown) => reject(e) };
  }

  test('aceptar restore mantiene todo desactivado y con «Restaurando…» hasta el siguiente estado', async () => {
    const { backup, calls, finish } = await ready('corrupt');
    const pending = backup.restore();
    expect(backup.gate().restore).toMatchObject({
      disabled: true,
      label: BACKUP_RESTORE_BUSY_LABEL,
    });
    expect(backup.settings().restore).toMatchObject({
      disabled: true,
      label: BACKUP_RESTORE_BUSY_LABEL,
    });
    expect(backup.settings().busy).toBe('restore');
    finish();
    await pending;
    expect(backup.gate().restore.disabled).toBe(true);
    expect(backup.gate().restore.label).toBe(BACKUP_RESTORE_BUSY_LABEL);
    await backup.restore();
    expect(calls.restore).toBe(1);
    backup.setStorage({ phase: 'ready' });
    expect(backup.gate().busy).toBeNull();
    expect(backup.gate().restore.label).toBe(BACKUP_RESTORE_LABEL);
    backup.dispose();
  });

  test('aceptar skip mantiene todo desactivado y con «Abriendo…» hasta el siguiente estado', async () => {
    const { backup, calls, finish } = await ready('no_space');
    const pending = backup.skip();
    expect(backup.gate().skip).toMatchObject({
      disabled: true,
      label: BACKUP_SKIP_BUSY_LABEL,
    });
    finish();
    await pending;
    expect(backup.gate().skip.disabled).toBe(true);
    expect(backup.gate().skip.label).toBe(BACKUP_SKIP_BUSY_LABEL);
    await backup.skip();
    expect(calls.skip).toBe(1);
    backup.setStorage({ phase: 'ready' });
    expect(backup.gate().busy).toBeNull();
    expect(backup.gate().skip.label).toBe(BACKUP_SKIP_LABEL);
    backup.dispose();
  });

  test('cancelar y fallar liberan los botones', async () => {
    const cancel = await ready('corrupt');
    const cancelled = cancel.backup.restore();
    cancel.fail('cancelled');
    await cancelled;
    expect(cancel.backup.gate().restore.disabled).toBe(false);
    expect(cancel.backup.gate().busy).toBeNull();
    const broken = await ready('no_space');
    const failedAction = broken.backup.skip();
    broken.fail(new Error('fallo'));
    await failedAction;
    expect(broken.backup.gate().skip.disabled).toBe(false);
    expect(broken.backup.gate().message.length).toBeGreaterThan(0);
    broken.backup.dispose();
    cancel.backup.dispose();
  });

  test('si no llega ningún estado, la espera se libera a los 60 s', async () => {
    const previousSet = globalThis.setTimeout;
    const previousClear = globalThis.clearTimeout;
    const timers: Array<{ run: () => void; ms: number }> = [];
    globalThis.setTimeout = ((run: () => void, ms?: number) => {
      timers.push({ run, ms: ms ?? 0 });
      return timers.length as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      const entry = timers[Number(id) - 1];
      if (entry) entry.run = () => {};
    }) as typeof clearTimeout;
    try {
      let changes = 0;
      const api: ChatBackupApi = {
        status: async () => COPY,
        restore: async () => {},
        skip: async () => {},
        onChange: () => {
          changes += 1;
        },
      };
      const backup = createChatBackup(api);
      backup.setLocked(false);
      backup.setStorage(failed('corrupt'));
      await backup.refresh();
      await backup.restore();
      expect(backup.gate().restore.disabled).toBe(true);
      expect(timers).toHaveLength(1);
      expect(timers[0]!.ms).toBe(BACKUP_RESTART_WAIT_MS);
      timers[0]!.run();
      expect(backup.gate().busy).toBeNull();
      expect(backup.gate().restore.disabled).toBe(false);
      expect(changes).toBe(1);
      backup.dispose();
    } finally {
      globalThis.setTimeout = previousSet;
      globalThis.clearTimeout = previousClear;
    }
  });

  test('la tarjeta desactiva Reintentar y Vincular de nuevo con aria-busy cuando la copia trabaja', async () => {
    const card = read('src/components/whatsapp/StorageGateCard.svelte');
    const backup = read('src/components/whatsapp/StorageGateBackup.svelte');
    expect(card).toContain('disabled={view.retrying || view.startingOver || backupBusy !== null}');
    expect(card).toContain('aria-busy={view.retrying || backupBusy !== null}');
    expect(card).toContain(
      'disabled={view.startingOver || view.retrying || backupBusy !== null}',
    );
    expect(card).toContain(
      'aria-busy={view.startingOver || view.retrying || backupBusy !== null}',
    );
    expect(card).toContain('onbusy={(kind) => (backupBusy = kind)}');
    expect(backup).toContain('aria-busy={backupIsBusy');
    const gate: BackupGateView = {
      restore: { visible: true, disabled: true, label: BACKUP_RESTORE_BUSY_LABEL },
      skip: { visible: false, disabled: true, label: BACKUP_SKIP_LABEL },
      message: '',
      busy: 'restore',
    };
    const html = await renderBackup(gate, viewFor(failed('corrupt')));
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain(BACKUP_RESTORE_BUSY_LABEL);
    expect(html).toContain('aria-describedby="storage-gate-backup-restore-help"');
  });
});

describe('copia: el error no desaparece si el almacén no cambia de verdad', () => {
  test('el controlador conserva el error con el mismo estado y lo limpia con uno distinto', async () => {
    let rejectAction!: (error: unknown) => void;
    const api: ChatBackupApi = {
      status: async () => COPY,
      restore: () =>
        new Promise<void>((_resolve, reject) => {
          rejectAction = reject;
        }),
      skip: async () => {},
    };
    const backup = createChatBackup(api);
    backup.setLocked(false);
    backup.setStorage(failed('corrupt'));
    await backup.refresh();
    const pending = backup.restore();
    rejectAction('/ruta/privada');
    await pending;
    expect(backup.gate().message).toBe(BACKUP_RESTORE_ERROR);
    backup.setStorage(failed('corrupt'));
    expect(backup.gate().message).toBe(BACKUP_RESTORE_ERROR);
    backup.setStorage(failed('conflict'));
    expect(backup.gate().message).toBe('');
    backup.dispose();
  });

  test('cambiar la vista de la tarjeta no borra el error de la copia', async () => {
    const mountBackup = await loadBackupMount();
    const scope = globalThis as unknown as Record<string, unknown>;
    let rejectAction!: (error: unknown) => void;
    const scopeRecord = scope as {
      __backupApi?: unknown;
    };
    scopeRecord.__backupApi = {
      status: async () => COPY,
      restore: () =>
        new Promise<void>((_resolve, reject) => {
          rejectAction = reject;
        }),
      skip: async () => {},
    };
    const refs = { restore: { focus: () => {} }, skip: { focus: () => {} } };
    const item: MountedBackup = mountBackup(
      { view: viewFor(failed('corrupt')), storage: failed('corrupt'), locked: false },
      refs,
    );
    try {
      await settle();
      item.click('restore');
      rejectAction('/ruta/privada');
      await settle();
      expect(item.gate().message).toBe(BACKUP_RESTORE_ERROR);
      item.set({ view: viewFor(failed('corrupt')) });
      expect(item.gate().message).toBe(BACKUP_RESTORE_ERROR);
      item.set({ view: { ...viewFor(failed('corrupt')), retrying: true } });
      expect(item.gate().message).toBe(BACKUP_RESTORE_ERROR);
    } finally {
      item.stop();
      delete scopeRecord.__backupApi;
    }
  });
});
