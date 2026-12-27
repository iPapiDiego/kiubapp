import {
  STORAGE_AUTO_RETRY_DELAY_MS,
  isAutoRetryState,
  normalizeStorageState,
} from '../../src/scripts/storage-gate';
import type { WaStorageState } from '../../src/types/wa-storage';
import {
  FakeTimers,
  installFakeStorageGateDom,
  loadStorageGateMount,
  resetStorageGateHarness,
  settleStorageGate,
  type FakeStorageGateDom,
  type MountedStorageGate,
  type StorageGateHarness,
  type StorageGateMount,
} from './storage-gate-harness';

export interface StorageGateRig {
  harness: StorageGateHarness;
  dom: FakeStorageGateDom;
  timers: FakeTimers;
  mount(): MountedStorageGate;
  stop(gate: MountedStorageGate): void;
  /** Monta con el estado dado; si es busy u other avanza los 3 s de espera. */
  boot(status: WaStorageState): Promise<MountedStorageGate>;
}

let mountGate: StorageGateMount;
let active: MountedStorageGate[] = [];
let current!: StorageGateRig;

export async function setupStorageGateRig(): Promise<void> {
  mountGate = await loadStorageGateMount();
}

export function beginStorageGateRig(): StorageGateRig {
  const harness = resetStorageGateHarness();
  const dom = installFakeStorageGateDom();
  const timers = new FakeTimers();
  timers.install();
  active = [];
  const mount = (): MountedStorageGate => {
    const gate = mountGate({ retryButton: dom.retryButton });
    active.push(gate);
    return gate;
  };
  const stop = (gate: MountedStorageGate): void => {
    const index = active.indexOf(gate);
    if (index >= 0) active.splice(index, 1);
    gate.stop();
  };
  const boot = async (status: WaStorageState): Promise<MountedStorageGate> => {
    harness.statusImpl = () => Promise.resolve(status);
    const gate = mount();
    await settleStorageGate(gate);
    if (isAutoRetryState(normalizeStorageState(status))) {
      timers.advance(STORAGE_AUTO_RETRY_DELAY_MS);
      gate.flush();
    }
    return gate;
  };
  current = { harness, dom, timers, mount, stop, boot };
  return current;
}

export function endStorageGateRig(): void {
  while (active.length) active.pop()!.stop();
  current.dom.restore();
  current.timers.restore();
}
