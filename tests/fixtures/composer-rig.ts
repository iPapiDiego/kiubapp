import type { Attachment, Message } from '../../src/types/wa';
import {
  fakeButton,
  fakeTextarea,
  loadComposerMount,
  loadHarnessRuntime,
  resetComposerHarness,
  settleComposer,
  type ComposerApi,
  type ComposerHarness,
  type ComposerMount,
  type ComposerPropsShape,
  type FakeTextarea,
  type HarnessRuntime,
  type MountedComposer,
  type ReactiveBox,
} from '../fixtures/composer-harness';

export let runtime: HarnessRuntime;
let mountComposer: ComposerMount;
const active: MountedComposer[] = [];
const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

export class FakeWindow {
  listeners = new Map<string, Set<EventListener>>();
  addCount = 0;
  removeCount = 0;
  addEventListener(type: string, listener: EventListener): void {
    this.addCount += 1;
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: EventListener): void {
    this.removeCount += 1;
    this.listeners.get(type)?.delete(listener);
  }
  dispatchEvent(event: Event): boolean {
    for (const listener of [...(this.listeners.get(event.type) ?? [])]) listener(event);
    return true;
  }
  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

export const textareaFocused = (area: FakeTextarea): number => area.focusCalls.length;

export function message(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    chat_jid: 'chat@s.whatsapp.net',
    sender_jid: 'otro@s.whatsapp.net',
    sender_name: 'Sofía',
    from_me: false,
    timestamp: 1,
    kind: 'text',
    text: 'hola',
    caption: null,
    media: null,
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
    ...overrides,
  };
}

export function attachment(index = 0): Attachment {
  return { batchId: 'b1', index, name: `${index}.png`, kind: 'image', size: 1, preview: null };
}

export function voiceOf(activeFlag: ReactiveBox<boolean> | boolean = false): ComposerPropsShape['voice'] {
  const isActive = (): boolean => (typeof activeFlag === 'boolean' ? activeFlag : activeFlag.value);
  return {
    get active() { return isActive(); },
    errorMessage: '',
    canDismissError: false,
    dismissError() {},
    start() {},
  };
}

export interface Rig {
  props: ComposerPropsShape;
  api: ComposerApi;
  mounted: MountedComposer;
  textarea: FakeTextarea;
  attachButton: ReturnType<typeof fakeButton>;
  window: FakeWindow;
  harness: ComposerHarness;
  update(patch: Partial<ComposerPropsShape>): void;
  settle(): Promise<void>;
  stop(): void;
}

let currentWindow: FakeWindow;

export async function setupComposerRig(): Promise<void> {
  runtime = await loadHarnessRuntime();
  mountComposer = await loadComposerMount();
}

export function beginComposerRig(): void {
  currentWindow = new FakeWindow();
  Object.defineProperty(globalThis, 'window', {
    value: currentWindow, configurable: true, writable: true,
  });
  resetComposerHarness();
}

export function endComposerRig(): void {
  while (active.length) active.pop()!.stop();
  if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow);
  else delete (globalThis as Record<string, unknown>).window;
}

export function mountRig(
  overrides: Partial<ComposerPropsShape> = {},
  textarea?: FakeTextarea,
  extraRefs: { stickerButton?: { focusCalls: unknown[]; focus(options?: unknown): void } } = {},
): Rig {
  const harness = resetComposerHarness();
  const area = textarea ?? fakeTextarea(overrides.initialDraft ?? '');
  const attachButton = fakeButton();
  const voice = overrides.voice ?? voiceOf(false);
  const props: ComposerPropsShape = {
    initialDraft: '',
    reply: null,
    editing: null,
    droppedFiles: [],
    getDraft: () => '',
    onchange: () => {},
    onsend: () => {},
    onsendmedia: async () => true,
    ontyping: () => {},
    oncancelreply: () => {},
    ...overrides,
    voice,
  };
  const mounted = mountComposer(props, { textarea: area, attachButton, ...extraRefs });
  active.push(mounted);
  const api = mounted.read();
  return {
    props,
    api,
    mounted,
    textarea: area,
    attachButton,
    window: currentWindow,
    harness,
    update(patch) {
      Object.assign(props, patch);
      mounted.set({ ...props });
    },
    settle: () => settleComposer(runtime.flushSync),
    stop() {
      const index = active.indexOf(mounted);
      if (index >= 0) {
        active.splice(index, 1);
        mounted.stop();
      }
    },
  };
}

export const stopQueries = (harness: ComposerHarness): number =>
  harness.typingCalls.filter((call) => call[0] === 'stop').length;
export const updateQueries = (harness: ComposerHarness): [string, unknown][] =>
  harness.typingCalls.filter((call) => call[0] === 'update');
