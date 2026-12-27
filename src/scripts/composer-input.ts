import { tick } from 'svelte';

interface MentionTarget {
  input(area: HTMLTextAreaElement | null): void;
  handleKey(event: KeyboardEvent): boolean;
  close?(): void;
  readonly open?: boolean;
}

interface QuickTarget {
  input(area: HTMLTextAreaElement | null): void;
  handleKey(event: KeyboardEvent): boolean;
  close(): void;
  readonly open: boolean;
}

interface TypingTarget {
  update(text: string): void;
}

interface Options {
  getText: () => string;
  setText: (value: string) => void;
  getArea: () => HTMLTextAreaElement | null;
  editing: () => boolean;
  onchange: (value: string) => void;
  mention: MentionTarget;
  quick?: QuickTarget;
  typing: TypingTarget;
  closeEmoji: () => void;
  autosize: () => void;
  submit: () => void;
  /** Solo se llama con el cuadro vacío y sin Mayús ni Alt. */
  undo?: (event: KeyboardEvent) => boolean;
}

export function autosizeTextarea(area: HTMLTextAreaElement | null): void {
  if (!area) return;
  area.style.height = 'auto';
  area.style.height = `${Math.min(120, area.scrollHeight)}px`;
}

/** Entrada de texto del compositor: redimensionado, teclado e inserción en el cursor. */
export function createComposerInput(options: Options) {
  /** Solo una de las dos listas (menciones o frases rápidas) puede quedar abierta. */
  function keepSingleList(): void {
    if (options.quick?.open) options.mention.close?.();
    else if (options.mention.open) options.quick?.close();
  }

  function handleInput(): void {
    options.autosize();
    const area = options.getArea();
    options.mention.input(area);
    options.quick?.input(area);
    keepSingleList();
    // Lo que se edita no es un borrador ni se anuncia como «escribiendo».
    if (options.editing()) return;
    options.onchange(options.getText());
    options.typing.update(options.getText());
  }

  function handleKey(event: KeyboardEvent): void {
    if (options.mention.handleKey(event)) return;
    if (options.quick?.handleKey(event)) return;
    if (event.key.toLowerCase() === 'z' && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey
      && !options.editing() && !options.getText() && options.undo?.(event)) { event.preventDefault(); return; }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      options.submit();
    }
  }

  /** Inserta texto en el cursor (emoji o texto rescatado) y devuelve el foco al cuadro. */
  function insertTextAtCaret(value: string): void {
    const area = options.getArea();
    const text = options.getText();
    const start = area?.selectionStart ?? text.length;
    const end = area?.selectionEnd ?? text.length;
    options.setText(`${text.slice(0, start)}${value}${text.slice(end)}`);
    options.closeEmoji();
    if (!options.editing()) options.onchange(options.getText());
    options.autosize();
    void tick().then(() => {
      const current = options.getArea();
      options.mention.input(current);
      options.quick?.input(current);
      keepSingleList();
      if (!options.editing()) options.typing.update(options.getText());
      if (!current) return;
      current.focus();
      current.setSelectionRange(start + value.length, start + value.length);
    });
  }

  return { handleInput, handleKey, insertTextAtCaret };
}
