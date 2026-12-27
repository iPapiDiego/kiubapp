/**
 * Dos paneles sobre el controlador real. Reutiliza los dobles de
 * conversation-controller-harness (sin modificarlo) y fija el contrato de 3e.
 */
import * as base from './conversation-controller-harness';
import { loadHarnessRuntime } from './composer-harness';
import * as bus from '../../src/scripts/conversation-bus';
import type { ChatSelection } from '../../src/scripts/conversation-bus';

export * from './conversation-controller-harness';

export type PanelSide = 'left' | 'right';

/** Lo que 3e debe añadir a conversation-bus.ts. */
export interface PanelsContract {
  activePanel(): PanelSide;
  activatePanel(side: PanelSide): void;
  openBeside(selection: ChatSelection): void;
  closePanel(side: PanelSide): void;
  panelSelection(side: PanelSide): ChatSelection | null;
}
export const panels = bus as unknown as PanelsContract;

export const chat = (jid: string): ChatSelection => ({ jid, name: jid, kind: 'direct' });

type Create = (native: boolean, side?: PanelSide) => base.Controller;
const create = base.createConversationController as unknown as Create;
const runtime = await loadHarnessRuntime();

export interface Panel {
  controller: base.Controller;
  events: NonNullable<typeof base.hooks.handlers>;
  stop(): void;
}

const mounted: Panel[] = [];

export function mountPanel(side?: PanelSide): Panel {
  let controller!: base.Controller;
  const stopRoot = runtime.effectRoot(() => { controller = create(true, side); });
  const stopStart = controller.start();
  base.flushSync();
  let stopped = false;
  const panel: Panel = {
    controller,
    events: base.hooks.handlers!,
    stop() {
      if (stopped) return;
      stopped = true;
      stopStart();
      stopRoot();
      base.flushSync();
    },
  };
  mounted.push(panel);
  return panel;
}

/** Panel izquierdo con «a» y derecho con «b»; queda activo el derecho. */
export async function mountSplit(): Promise<{ left: Panel; right: Panel }> {
  const left = mountPanel('left');
  bus.selectConversation(chat('a'));
  await base.wait(5);
  const right = mountPanel('right');
  panels.openBeside(chat('b'));
  await base.wait(5);
  return { left, right };
}

export function cleanup(): void {
  for (const panel of mounted.splice(0)) panel.stop();
  bus.selectConversation(null);
  panels.closePanel?.('right');
  panels.activatePanel?.('left');
  bus.selectConversation(null);
  base.resetEnvironment();
}

export const lastArgs = (name: string): unknown[] | undefined =>
  base.calls.filter((call) => call.name === name).at(-1)?.args;
