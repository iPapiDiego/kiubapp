import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  isPresentationShortcut,
  parsePresentation,
  presentationValue,
  PRESENTATION_ERROR_OFF,
  PRESENTATION_ERROR_ON,
  PRESENTATION_ERROR_START,
  PresentationController,
  reconcilePresentationStart,
  RUST_TIMEOUT_MS,
  type PresentationDeps,
} from '../../src/scripts/presentation-state';
import type { PresentationSnapshot } from '../../src/types/presentation';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function memoryDeps(options: {
  local?: boolean;
  remote?: boolean | null | Error;
  readRemote?: () => Promise<boolean>;
  writeRemote?: (active: boolean) => Promise<boolean>;
}) {
  const log: string[] = [];
  let local = options.local ?? false;
  let remote = options.remote === undefined ? false : options.remote;
  let snapshot: PresentationSnapshot = { active: false, error: null, pending: false };
  const deps: PresentationDeps = {
    readLocal: () => local,
    writeLocal: (active) => {
      log.push(`writeLocal:${active}`);
      local = active;
    },
    apply: (active) => {
      log.push(`apply:${active}`);
    },
    readRemote: async () => {
      log.push('readRemote');
      if (options.readRemote) return options.readRemote();
      if (remote instanceof Error) throw remote;
      return remote === null ? false : remote;
    },
    writeRemote: async (active) => {
      log.push(`writeRemote:${active}`);
      if (options.writeRemote) return options.writeRemote(active);
      if (remote instanceof Error) throw remote;
      remote = active;
      return active;
    },
    notify: (next) => {
      snapshot = next;
    },
  };
  return {
    deps,
    log,
    snapshot: () => snapshot,
    local: () => local,
    remote: () => remote,
    setRemote: (value: boolean | Error) => {
      remote = value;
    },
  };
}

describe('reglas puras del modo presentación', () => {
  test('solo el valor exacto on está activo', () => {
    expect(parsePresentation('on')).toBe(true);
    expect(parsePresentation('off')).toBe(false);
    expect(parsePresentation(null)).toBe(false);
    expect(parsePresentation('ON')).toBe(false);
    expect(presentationValue(true)).toBe('on');
    expect(presentationValue(false)).toBe('off');
  });

  test('atajo nativo: Cmd+Shift+P en macOS y Ctrl+Shift+P en Linux', () => {
    const key = (overrides: Partial<KeyboardEvent>) => ({
      key: 'p',
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: true,
      ...overrides,
    });
    expect(isPresentationShortcut(key({ metaKey: true }), 'macos')).toBe(true);
    expect(isPresentationShortcut(key({ key: 'P', metaKey: true }), 'macos')).toBe(true);
    expect(isPresentationShortcut(key({ ctrlKey: true }), 'macos')).toBe(false);
    expect(isPresentationShortcut(key({ metaKey: true, ctrlKey: true }), 'macos')).toBe(false);
    expect(isPresentationShortcut(key({ ctrlKey: true }), 'linux')).toBe(true);
    expect(isPresentationShortcut(key({ metaKey: true }), 'linux')).toBe(false);
    expect(isPresentationShortcut(key({ ctrlKey: true, altKey: true }), 'linux')).toBe(false);
    expect(isPresentationShortcut(key({ ctrlKey: true, shiftKey: false }), 'linux')).toBe(false);
    expect(isPresentationShortcut(key({ ctrlKey: true, key: 'k' }), 'linux')).toBe(false);
  });

  test('si no coinciden o Rust no responde, gana lo privado', () => {
    expect(reconcilePresentationStart(false, false)).toEqual({
      active: false,
      writeLocal: false,
      syncRust: false,
      error: null,
    });
    expect(reconcilePresentationStart(true, false)).toEqual({
      active: true,
      writeLocal: false,
      syncRust: true,
      error: null,
    });
    expect(reconcilePresentationStart(false, true)).toEqual({
      active: true,
      writeLocal: true,
      syncRust: true,
      error: null,
    });
    expect(reconcilePresentationStart(true, true)).toEqual({
      active: true,
      writeLocal: false,
      syncRust: true,
      error: null,
    });
    const unknown = reconcilePresentationStart(false, null);
    expect(unknown.active).toBe(true);
    expect(unknown.writeLocal).toBe(true);
    expect(unknown.syncRust).toBe(true);
    expect(unknown.error).toBe(PRESENTATION_ERROR_START);
    expect(reconcilePresentationStart(true, null).writeLocal).toBe(false);
  });
});

describe('controlador del modo presentación', () => {
  test('arranca apagado si las dos copias están apagadas', async () => {
    const fake = memoryDeps({ local: false, remote: false });
    const controller = new PresentationController(fake.deps);
    const result = await controller.start();
    expect(result.active).toBe(false);
    expect(fake.log).toEqual(['apply:false', 'readRemote', 'apply:false']);
  });

  test('arranca tapado si la copia local está activa y avisa a Rust', async () => {
    const fake = memoryDeps({ local: true, remote: false });
    const controller = new PresentationController(fake.deps);
    const result = await controller.start();
    expect(result.active).toBe(true);
    expect(result.error).toBeNull();
    expect(fake.log.indexOf('apply:true')).toBeLessThan(fake.log.indexOf('writeRemote:true'));
  });

  test('si Rust está activo y la copia local no, escribe la copia local y sigue tapado', async () => {
    const fake = memoryDeps({ local: false, remote: true });
    const controller = new PresentationController(fake.deps);
    const result = await controller.start();
    expect(result.active).toBe(true);
    expect(fake.local()).toBe(true);
    expect(fake.log).toContain('writeLocal:true');
    expect(fake.log).toContain('writeRemote:true');
  });

  test('si Rust no responde al arrancar, queda tapado y lo explica', async () => {
    const fake = memoryDeps({ local: false, remote: new Error('sin respuesta') });
    const controller = new PresentationController(fake.deps);
    const result = await controller.start();
    expect(result.active).toBe(true);
    expect(fake.local()).toBe(true);
    expect(result.error).toBe(PRESENTATION_ERROR_ON);
  });

  test('al activar tapa primero la interfaz y después avisa a Rust', async () => {
    const fake = memoryDeps({ local: false, remote: false });
    const controller = new PresentationController(fake.deps);
    await controller.start();
    fake.log.length = 0;
    const result = await controller.toggle();
    expect(result.active).toBe(true);
    expect(result.error).toBeNull();
    expect(fake.local()).toBe(true);
    expect(fake.log.indexOf('apply:true')).toBeGreaterThanOrEqual(0);
    expect(fake.log.indexOf('writeRemote:true')).toBeGreaterThan(fake.log.indexOf('apply:true'));
  });

  test('si Rust falla al activar, la interfaz sigue tapada y se dice', async () => {
    const fake = memoryDeps({
      local: false,
      remote: false,
      writeRemote: async () => {
        throw new Error('fallo');
      },
    });
    const controller = new PresentationController(fake.deps);
    await controller.start();
    const result = await controller.toggle();
    expect(result.active).toBe(true);
    expect(result.error).toBe(PRESENTATION_ERROR_ON);
    expect(fake.local()).toBe(true);
  });

  test('si Rust no confirma el apagado, no se destapa nada y se dice', async () => {
    const fake = memoryDeps({
      local: true,
      remote: true,
      writeRemote: async () => {
        throw new Error('fallo');
      },
    });
    const controller = new PresentationController(fake.deps);
    await controller.start();
    fake.log.length = 0;
    const result = await controller.toggle();
    expect(result.active).toBe(true);
    expect(result.error).toBe(PRESENTATION_ERROR_OFF);
    expect(fake.local()).toBe(true);
    expect(fake.log).not.toContain('apply:false');
  });

  test('si Rust devuelve que sigue activo al apagar, tampoco se destapa', async () => {
    const fake = memoryDeps({
      local: true,
      remote: true,
      writeRemote: async () => true,
    });
    const controller = new PresentationController(fake.deps);
    await controller.start();
    const result = await controller.turnOff();
    expect(result.active).toBe(true);
    expect(result.error).toBe(PRESENTATION_ERROR_OFF);
    expect(fake.local()).toBe(true);
  });

  test('solo destapa cuando Rust confirma el apagado', async () => {
    const fake = memoryDeps({ local: true, remote: true });
    const controller = new PresentationController(fake.deps);
    await controller.start();
    fake.log.length = 0;
    const result = await controller.turnOff();
    expect(result.active).toBe(false);
    expect(result.error).toBeNull();
    expect(fake.local()).toBe(false);
    expect(fake.log.indexOf('apply:false')).toBeGreaterThan(
      fake.log.indexOf('writeRemote:false'),
    );
  });

  test('setActive encender cuando ya está encendido no repite la llamada', async () => {
    const fake = memoryDeps({ local: true, remote: true });
    const controller = new PresentationController(fake.deps);
    await controller.start();
    fake.log.length = 0;
    const result = await controller.setActive(true);
    expect(result.active).toBe(true);
    expect(fake.log).not.toContain('writeRemote:true');
  });

  test('dos pulsaciones seguidas se encadenan y acaban apagadas', async () => {
    const fake = memoryDeps({ local: false, remote: false });
    const controller = new PresentationController(fake.deps);
    await controller.start();
    const first = controller.toggle();
    const second = controller.toggle();
    expect((await first).active).toBe(true);
    expect((await second).active).toBe(false);
    expect(fake.local()).toBe(false);
    expect(fake.snapshot().pending).toBe(false);
  });

  test('cada llamada a Rust tiene un límite de 3 s', () => {
    expect(RUST_TIMEOUT_MS).toBe(3000);
  });

  test('encender tapa en la misma pulsación aunque la lectura inicial siga pendiente', async () => {
    const read = deferred<boolean>();
    const fake = memoryDeps({ local: false, remote: false, readRemote: () => read.promise });
    const controller = new PresentationController(fake.deps, { rustTimeoutMs: 40 });
    void controller.start();
    await Promise.resolve();
    expect(fake.log).toContain('readRemote');
    const toggled = controller.toggle();
    // Sin esperar a Rust: la interfaz ya está tapada y la copia local guardada.
    expect(controller.snapshot().active).toBe(true);
    expect(fake.local()).toBe(true);
    expect(fake.log.filter((entry) => entry === 'apply:true').length).toBeGreaterThan(0);
    const coveredAt = fake.log.indexOf('apply:true');
    read.resolve(false);
    const result = await toggled;
    expect(result.active).toBe(true);
    expect(fake.local()).toBe(true);
    expect(fake.log.indexOf('apply:false')).toBeLessThan(coveredAt);
    expect(fake.log.lastIndexOf('apply:false')).toBeLessThan(coveredAt);
    expect(result.error).toBeNull();
  });

  test('una lectura inicial que llega tarde no apaga lo que la persona encendió', async () => {
    const read = deferred<boolean>();
    const fake = memoryDeps({ local: false, remote: false, readRemote: () => read.promise });
    const controller = new PresentationController(fake.deps, { rustTimeoutMs: 60 });
    void controller.start();
    const toggled = controller.toggle();
    const coveredAt = fake.log.indexOf('apply:true');
    expect(controller.snapshot().active).toBe(true);
    expect(coveredAt).toBeGreaterThanOrEqual(0);
    read.resolve(false);
    const result = await toggled;
    expect(result.active).toBe(true);
    expect(fake.local()).toBe(true);
    expect(fake.log).not.toContain('writeLocal:false');
    expect(fake.log.lastIndexOf('apply:false')).toBeLessThan(coveredAt);
  });

  test('si Rust no responde al encender, tapa al momento y a los 3 s lo trata como fallo', async () => {
    const never = new Promise<boolean>(() => {});
    const fake = memoryDeps({
      local: false,
      remote: false,
      readRemote: async () => false,
      writeRemote: () => never,
    });
    const controller = new PresentationController(fake.deps, { rustTimeoutMs: 30 });
    await controller.start();
    const toggled = controller.toggle();
    expect(controller.snapshot().active).toBe(true);
    const result = await toggled;
    expect(result.active).toBe(true);
    expect(result.error).toBe(PRESENTATION_ERROR_ON);
    expect(fake.local()).toBe(true);
  });

  test('un timeout al apagar no destapa nada y se dice', async () => {
    const never = new Promise<boolean>(() => {});
    const fake = memoryDeps({
      local: true,
      remote: true,
      readRemote: async () => true,
      writeRemote: () => never,
    });
    const controller = new PresentationController(fake.deps, { rustTimeoutMs: 30 });
    await controller.start();
    const result = await controller.turnOff();
    expect(result.active).toBe(true);
    expect(result.error).toBe(PRESENTATION_ERROR_OFF);
    expect(fake.local()).toBe(true);
    expect(fake.log).not.toContain('apply:false');
  });

  test('la lectura inicial que no responde tampoco destapa: gana lo privado', async () => {
    const never = new Promise<boolean>(() => {});
    const fake = memoryDeps({
      local: false,
      remote: false,
      readRemote: () => never,
      writeRemote: async () => false,
    });
    const controller = new PresentationController(fake.deps, { rustTimeoutMs: 25 });
    const result = await controller.start();
    expect(result.active).toBe(true);
    expect(fake.local()).toBe(true);
    expect(result.error).toBe(PRESENTATION_ERROR_ON);
  });

  test('si el apagado vence, rearma Rust con true y el false tardío no destapa', async () => {
    const lateOff = deferred<boolean>();
    const writes: boolean[] = [];
    const fake = memoryDeps({
      local: true,
      remote: true,
      readRemote: async () => true,
      writeRemote: (active) => {
        writes.push(active);
        if (active) return Promise.resolve(true);
        return lateOff.promise;
      },
    });
    const controller = new PresentationController(fake.deps, { rustTimeoutMs: 25 });
    await controller.start();
    writes.length = 0;
    fake.log.length = 0;
    const result = await controller.turnOff();
    // Venció el false (3 s en la app), la interfaz sigue tapada y se rearmó true.
    expect(result.active).toBe(true);
    expect(result.error).toBe(PRESENTATION_ERROR_OFF);
    expect(fake.local()).toBe(true);
    expect(writes).toEqual([false, true]);
    expect(fake.log).not.toContain('apply:false');
    // El false llega tarde y se resuelve: el estado sigue encendido y tapado.
    lateOff.resolve(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.snapshot().active).toBe(true);
    expect(fake.log).not.toContain('apply:false');
  });

  test('si Rust devuelve error al apagar, también rearma true', async () => {
    const writes: boolean[] = [];
    const fake = memoryDeps({
      local: true,
      remote: true,
      readRemote: async () => true,
      writeRemote: (active) => {
        writes.push(active);
        // Simula que Rust no aplica el apagado y devuelve que sigue activo (true).
        return Promise.resolve(true);
      },
    });
    const controller = new PresentationController(fake.deps, { rustTimeoutMs: 25 });
    await controller.start();
    writes.length = 0;
    const result = await controller.turnOff();
    expect(result.active).toBe(true);
    expect(result.error).toBe(PRESENTATION_ERROR_OFF);
    expect(writes).toEqual([false, true]);
    expect(fake.log).not.toContain('apply:false');
  });

  test('con un apagado pendiente, otra pulsación del atajo deja el modo encendido', async () => {
    const off = deferred<boolean>();
    const writes: boolean[] = [];
    const fake = memoryDeps({
      local: true,
      remote: true,
      readRemote: async () => true,
      writeRemote: (active) => {
        writes.push(active);
        return active ? Promise.resolve(true) : off.promise;
      },
    });
    const controller = new PresentationController(fake.deps, { rustTimeoutMs: 60 });
    await controller.start();
    writes.length = 0;
    fake.log.length = 0;
    const stopping = controller.toggle();
    await Promise.resolve();
    expect(writes).toEqual([false]);
    const keeping = controller.toggle();
    await Promise.resolve();
    // Decide por el estado deseado: la segunda pulsación pide encendido, no otro apagado.
    expect(writes).toEqual([false]);
    expect(controller.snapshot().active).toBe(true);
    off.resolve(false);
    const [stopped, kept] = await Promise.all([stopping, keeping]);
    expect(stopped.active).toBe(true);
    expect(kept.active).toBe(true);
    expect(kept.error).toBeNull();
    expect(fake.local()).toBe(true);
    expect(writes).toEqual([false, true]);
    expect(fake.log).not.toContain('apply:false');
  });

  test('tras un apagado fallido, la siguiente pulsación vuelve a intentar apagar', async () => {
    const writes: boolean[] = [];
    const fake = memoryDeps({
      local: true,
      remote: true,
      readRemote: async () => true,
      writeRemote: (active) => {
        writes.push(active);
        return Promise.resolve(true);
      },
    });
    const controller = new PresentationController(fake.deps, { rustTimeoutMs: 25 });
    await controller.start();
    await controller.turnOff();
    writes.length = 0;
    const result = await controller.toggle();
    expect(writes).toEqual([false, true]);
    expect(result.active).toBe(true);
    expect(result.error).toBe(PRESENTATION_ERROR_OFF);
  });
});
