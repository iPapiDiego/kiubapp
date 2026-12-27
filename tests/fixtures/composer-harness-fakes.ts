export interface FakeTextarea {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  scrollHeight: number;
  scrollTop: number;
  style: { height: string };
  focusCalls: unknown[];
  selectionCalls: [number, number][];
  focus(options?: unknown): void;
  setSelectionRange(start: number, end: number): void;
}

export function fakeTextarea(value = ''): FakeTextarea {
  const area: FakeTextarea = {
    value,
    selectionStart: value.length,
    selectionEnd: value.length,
    scrollHeight: 40,
    scrollTop: 0,
    style: { height: '' },
    focusCalls: [],
    selectionCalls: [],
    focus(options?: unknown) {
      area.focusCalls.push(options);
    },
    setSelectionRange(start: number, end: number) {
      area.selectionStart = start;
      area.selectionEnd = end;
      area.selectionCalls.push([start, end]);
    },
  };
  return area;
}

export function fakeButton(): { focusCalls: unknown[]; focus(options?: unknown): void } {
  const button = {
    focusCalls: [] as unknown[],
    focus(options?: unknown) { button.focusCalls.push(options); },
  };
  return button;
}

export function keyboardEvent(key: string, overrides: Record<string, unknown> = {}) {
  let prevented = false;
  const event = {
    key,
    shiftKey: false,
    isComposing: false,
    keyCode: 0,
    defaultPrevented: false,
    ...overrides,
  } as unknown as KeyboardEvent & { defaultPrevented: boolean };
  event.preventDefault = () => { prevented = true; event.defaultPrevented = true; };
  return { event, prevented: () => prevented };
}

/** Deja correr promesas y efectos pendientes sin esperar tiempo real. */
export async function settleComposer(flush: () => void): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  flush();
  for (let i = 0; i < 30; i++) await Promise.resolve();
  flush();
}
