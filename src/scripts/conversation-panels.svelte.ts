import {
  activePanel, onActivePanelChange, onPanelChange, onPanelsReset, panelSelection,
  type ChatSelection, type PanelSide,
} from './conversation-bus';

/** Estado reactivo de los dos paneles (el bus no usa runas). */
export const panelUi = $state<{
  left: ChatSelection | null;
  right: ChatSelection | null;
  active: PanelSide;
}>({
  left: panelSelection('left'),
  right: panelSelection('right'),
  active: activePanel(),
});

onPanelChange('left', (selection) => { panelUi.left = selection; });
onPanelChange('right', (selection) => { panelUi.right = selection; });
onActivePanelChange((side) => { panelUi.active = side; });
onPanelsReset(() => {
  panelUi.left = panelSelection('left');
  panelUi.right = panelSelection('right');
  panelUi.active = activePanel();
});

/** Hay dos chats abiertos, uno en cada panel. */
export function twoPanelsOpen(): boolean {
  return panelUi.left !== null && panelUi.right !== null;
}
