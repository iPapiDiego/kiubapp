import type { Attachment, Message } from '../types/wa';

interface Options {
  reply: () => Message | null;
  droppedFiles: () => Attachment[];
}

/**
 * Cita y bandeja visibles mientras dura su transición de salida. Al enviar, ambas
 * desaparecen en el mismo cuadro en que entra el mensaje para que la lista no dé
 * un segundo salto al soltar su alto; `appear` reinicia ese estado.
 */
export function createComposerPresence(options: Options) {
  let lastReply: Message | null = null;
  let lastFiles: Attachment[] = [];
  const shownReply = $derived.by(() => (lastReply = options.reply() ?? lastReply));
  const shownFiles = $derived.by(() => {
    const files = options.droppedFiles();
    return (lastFiles = files.length ? files : lastFiles);
  });

  const motion = (ms: number): number =>
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : ms;
  const slide = (_node: Element) => ({
    duration: motion(180),
    css: (t: number) => `opacity: ${t}; transform: translateY(${(1 - t) * 10}px)`,
  });

  let sentNow = false;
  const appear = (node: Element) => { sentNow = false; return slide(node); };
  const vanish = (node: Element) => (sentNow ? { duration: 0 } : slide(node));
  const pop = (_node: Element) => ({
    duration: motion(120),
    css: (t: number) => `opacity: ${t}; transform: scale(${0.6 + 0.4 * t})`,
  });

  return {
    get shownReply() { return shownReply; },
    get shownFiles() { return shownFiles; },
    markSent(): void { sentNow = true; },
    appear,
    vanish,
    pop,
  };
}
