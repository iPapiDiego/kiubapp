import { describe, expect, test } from 'bun:test';
import { createChatBackup, type ChatBackupApi } from '../../src/scripts/chat-backup';
import {
  STORAGE_CODES,
  STORAGE_GATE_COPY,
  normalizeStorageState,
  storageGateView,
} from '../../src/scripts/storage-gate';
import type { ChatBackupStatus } from '../../src/types/chat-backup';
import type { WaStorageCode, WaStorageState } from '../../src/types/wa-storage';

// Se quita el cast cuando `backup_failed` entre en `WaStorageCode`.
const BACKUP_FAILED = 'backup_failed' as WaStorageCode;
const COPY: ChatBackupStatus = { created_at: 1_790_000_000, bytes: 5 * 1024 * 1024 };
const failed = (code: WaStorageCode): WaStorageState => ({ phase: 'error', code });

function fakeApi(copy: ChatBackupStatus | null = COPY) {
  const calls = { status: 0, restore: 0, skip: 0 };
  let finish: () => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const action = (name: 'restore' | 'skip') => (): Promise<void> => {
    calls[name] += 1;
    return new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
  };
  const api: ChatBackupApi = {
    status: async () => {
      calls.status += 1;
      return copy;
    },
    restore: action('restore'),
    skip: action('skip'),
  };
  return { api, calls, finish: () => finish(), fail: (error: unknown) => fail(error) };
}

async function mounted(state: WaStorageState, copy: ChatBackupStatus | null = COPY) {
  const fake = fakeApi(copy);
  const backup = createChatBackup(fake.api);
  backup.setLocked(false);
  backup.setStorage(state);
  await backup.refresh();
  return { ...fake, backup };
}

describe('pantalla de error', () => {
  test('backup_failed tiene texto propio, Reintentar y no ofrece Vincular de nuevo', () => {
    expect(STORAGE_CODES).toContain(BACKUP_FAILED);
    expect(normalizeStorageState(failed(BACKUP_FAILED)).code).toBe(BACKUP_FAILED);
    const view = storageGateView(failed(BACKUP_FAILED), {
      locked: false,
      lockKeyringAlert: false,
      retrying: false,
    });
    expect(view).toMatchObject({ visible: true, retryLabel: 'Reintentar', canStartOver: false });
    expect(view.title).not.toBe(STORAGE_GATE_COPY.other.title);
    expect(view.explanation.toLowerCase()).toContain('copia de seguridad');
  });

  test('no_space explica que no se ha cambiado nada', () => {
    const copy = STORAGE_GATE_COPY.no_space;
    expect(`${copy.explanation} ${copy.action}`).toContain('no se ha cambiado nada');
    expect(`${copy.explanation} ${copy.action}`.toLowerCase()).toContain('copia de seguridad');
  });

  test('ready conserva restore válido y descarta otro valor', () => {
    for (const restore of ['done', 'failed'] as const) {
      expect(normalizeStorageState({ phase: 'ready', restore })).toEqual({ phase: 'ready', restore });
    }
    expect(normalizeStorageState({ phase: 'ready', restore: 'raro' })).toEqual({ phase: 'ready' });
  });

  test('«Abrir sin copia» solo con backup_failed y no_space', async () => {
    const codes = [...new Set([...STORAGE_CODES, BACKUP_FAILED])];
    for (const code of codes) {
      const { backup } = await mounted(failed(code));
      const expected = code === 'no_space' || code === BACKUP_FAILED;
      expect([code, backup.gate().skip.visible]).toEqual([code, expected]);
      expect(backup.gate().skip.label).toBe('Abrir sin copia');
      // Con backup_failed y no_space el contrato no fija si se ofrece restaurar.
      if (!expected) expect([code, backup.gate().restore.visible]).toEqual([code, code === 'corrupt']);
    }
  });

  test('con corrupt, «Restaurar copia» solo si hay copia', async () => {
    const withCopy = await mounted(failed('corrupt'));
    expect(withCopy.backup.gate().restore).toEqual({
      visible: true,
      disabled: false,
      label: 'Restaurar copia',
    });
    const without = await mounted(failed('corrupt'), null);
    expect(without.backup.gate().restore.visible).toBe(false);
  });

  test('fuera de un error no hay botones', async () => {
    const { backup } = await mounted({ phase: 'ready' });
    expect(backup.gate().restore.visible).toBe(false);
    expect(backup.gate().skip.visible).toBe(false);
  });
});

describe('doble pulsación, cancelación y bloqueo', () => {
  for (const [name, state] of [
    ['restore', failed('corrupt')],
    ['skip', failed('no_space')],
  ] as const) {
    test(`${name}: dos pulsaciones hacen una sola llamada y desactivan los botones`, async () => {
      const { backup, calls, finish } = await mounted(state);
      const first = backup[name]();
      const second = backup[name]();
      expect(calls[name]).toBe(1);
      expect(backup.gate()[name].disabled).toBe(true);
      finish();
      await Promise.all([first, second]);
      expect(calls[name]).toBe(1);
    });

    test(`${name}: cancelar no muestra error; un fallo lo muestra sin datos`, async () => {
      const { backup, fail } = await mounted(state);
      const cancelled = backup[name]();
      fail('cancelled');
      await cancelled;
      expect(backup.gate().message).toBe('');
      expect(backup.gate()[name].disabled).toBe(false);
      const broken = backup[name]();
      fail('/ruta/privada/chats.db');
      await broken;
      expect(backup.gate().message.length).toBeGreaterThan(0);
      expect(backup.gate().message).not.toContain('ruta');
      expect(backup.gate()[name].disabled).toBe(false);
    });
  }

  test('bloqueada no consulta, no actúa y no conserva la fecha', async () => {
    const { backup, calls } = await mounted(failed('corrupt'));
    backup.setLocked(true);
    expect(backup.gate().restore.visible).toBe(false);
    expect(backup.settings().restore.disabled).toBe(true);
    expect(backup.settings().summary).not.toContain('2026');
    await backup.refresh();
    await backup.restore();
    await backup.skip();
    expect(calls).toEqual({ status: 1, restore: 0, skip: 0 });
  });
});

describe('Ajustes > Almacenamiento', () => {
  test('muestra fecha y tamaño de la copia', async () => {
    const { backup } = await mounted({ phase: 'ready' });
    const view = backup.settings();
    expect(view.summary).toContain('2026');
    expect(view.summary).toContain('5 MB');
    expect(view.restore).toEqual({ visible: true, disabled: false, label: 'Restaurar copia' });
  });

  test('sin copia el botón se ve desactivado y no llama', async () => {
    const { backup, calls } = await mounted({ phase: 'ready' }, null);
    expect(backup.settings().restore).toMatchObject({ visible: true, disabled: true });
    expect(backup.settings().summary.toLowerCase()).toContain('copia');
    await backup.restore();
    expect(calls.restore).toBe(0);
  });
});

describe('aviso tras restaurar', () => {
  test('done y failed avisan distinto y una sola vez, aunque el estado se repita', async () => {
    const notices: string[] = [];
    for (const restore of ['done', 'failed'] as const) {
      const { backup } = await mounted({ phase: 'ready', restore });
      const notice = backup.takeNotice();
      expect(notice).toBeTruthy();
      notices.push(notice!);
      backup.setStorage({ phase: 'ready', restore });
      expect(backup.takeNotice()).toBeNull();
    }
    expect(notices[0]).not.toBe(notices[1]);
    expect(notices[1]!.toLowerCase()).toContain('no se pudo');
  });

  test('sin restore no hay aviso', async () => {
    const { backup } = await mounted({ phase: 'ready' });
    expect(backup.takeNotice()).toBeNull();
  });

  test('bloqueada espera al desbloqueo', async () => {
    const { backup } = await mounted({ phase: 'starting' });
    backup.setLocked(true);
    backup.setStorage({ phase: 'ready', restore: 'done' });
    expect(backup.takeNotice()).toBeNull();
    backup.setLocked(false);
    expect(backup.takeNotice()).toBeTruthy();
  });
});
