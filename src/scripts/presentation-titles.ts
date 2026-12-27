/**
 * Oculta los `title` nativos (tooltips) del contenido marcado con `data-private`.
 * Usa un WeakMap (no retiene nodos quitados del DOM) y observa también cambios
 * del atributo `title` para que Svelte no vuelva a mostrar un nombre al actualizar
 * una fila ya pintada. Al apagar restaura solo nodos vivos del árbol marcado, con
 * el último valor que tuvo el elemento (no repone un título viejo si cambió).
 */
const PRIVATE_SELECTOR = '[data-private]:not([data-private="placeholder"])';
const PRIVATE_TITLE_SELECTOR = '[data-private][title], [data-private] [title]';

export interface TitleShield {
  start(): void;
  stop(): void;
}

export function createTitleShield(doc: Document): TitleShield {
  const hidden = new WeakMap<Element, string>();
  let observer: MutationObserver | null = null;
  let active = false;

  function isPrivate(element: Element): boolean {
    return element.closest(PRIVATE_SELECTOR) !== null;
  }

  function strip(element: Element): void {
    if (!isPrivate(element)) return;
    const title = element.getAttribute('title');
    if (title === null) return;
    hidden.set(element, title);
    element.removeAttribute('title');
  }

  function stripWithin(node: Element): void {
    if (node.matches('[title]')) strip(node);
    node.querySelectorAll(PRIVATE_TITLE_SELECTOR).forEach(strip);
  }

  function handleMutations(records: MutationRecord[]): void {
    const attributeTargets: Array<[Element, MutationRecord[]]> = [];
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of record.addedNodes) {
          if (node.nodeType === 1) stripWithin(node as Element);
        }
      } else if (record.type === 'attributes' && record.attributeName === 'title') {
        const target = record.target;
        if (target.nodeType !== 1) continue;
        const element = target as Element;
        const existing = attributeTargets.find(([item]) => item === element);
        if (existing) existing[1].push(record);
        else attributeTargets.push([element, [record]]);
      }
    }
    for (const [element, titleRecords] of attributeTargets) {
      if (!isPrivate(element)) continue;
      const current = element.getAttribute('title');
      if (current !== null) {
        hidden.set(element, current);
        element.removeAttribute('title');
        continue;
      }
      // Nuestro propio removeAttribute genera un único registro con oldValue igual
      // al título guardado; cualquier otro caso es que la app lo quitó o cambió.
      const ownRemoval =
        titleRecords.length === 1 &&
        titleRecords[0].oldValue !== null &&
        titleRecords[0].oldValue === hidden.get(element);
      if (!ownRemoval) hidden.delete(element);
    }
  }

  function restore(element: Element): void {
    const title = hidden.get(element);
    if (title === undefined) return;
    hidden.delete(element);
    if (!element.hasAttribute('title')) element.setAttribute('title', title);
  }

  return {
    start(): void {
      if (active) return;
      active = true;
      doc.querySelectorAll(PRIVATE_TITLE_SELECTOR).forEach(strip);
      const Observer =
        doc.defaultView?.MutationObserver ??
        (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
      if (!Observer || !doc.body) return;
      observer = new Observer(handleMutations);
      observer.observe(doc.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeOldValue: true,
        attributeFilter: ['title'],
      });
    },
    stop(): void {
      if (!active) return;
      active = false;
      observer?.disconnect();
      observer = null;
      for (const root of doc.querySelectorAll(PRIVATE_SELECTOR)) {
        restore(root);
        root.querySelectorAll('*').forEach(restore);
      }
    },
  };
}
