import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, SVELTE_CLIENT, compiledUrl, dataUrl, url } from './composer-harness-core';
import {
  editingUrl, presenceUrl, inputUrl, sendUrl, menusUrl, focusUrl, quickComposerUrl,
} from './composer-harness-modules';

const DUMMY_COMPONENT = dataUrl('export default function Component() {}');
const MENTIONS_STUB = dataUrl(`
export function createMentionComposer(options) {
  const h = globalThis.__composerHarness;
  const mention = {
    get open() { return h.mentionOpen; },
    get items() { return []; },
    get activeIndex() { return 0; },
    listboxId: 'mention-list-test',
    get attrs() { return { role: 'combobox' }; },
    observe(value) { h.mentionCalls.push(['observe', value]); },
    input(area) { h.mentionCalls.push(['input', area]); },
    handleKey(event) { return h.mentionKey ? h.mentionKey(event) : false; },
    choose(index) { h.mentionCalls.push(['choose', index]); },
    outgoing() {
      if (h.mentionOutgoing) return h.mentionOutgoing(options.getText());
      return { text: options.getText(), mentions: [] };
    },
    compositionStart() { h.mentionCalls.push(['compositionStart']); },
    compositionEnd(area) { h.mentionCalls.push(['compositionEnd', area]); },
    close() { h.mentionCalls.push(['close']); },
    destroy() { h.mentionCalls.push(['destroy']); },
  };
  h.mention = mention;
  h.mentionOptions = options;
  return mention;
}`);
const TYPING_STUB = dataUrl(`
export function createTypingNotifier(ontyping) {
  const h = globalThis.__composerHarness;
  const notifier = {
    update(value) { h.typingCalls.push(['update', value]); },
    stop() { h.typingCalls.push(['stop']); },
    get active() { return false; },
  };
  h.typing = notifier;
  h.typingNotify = ontyping;
  return notifier;
}`);
const PASTE_STUB = dataUrl(`
export function handleComposerPaste(event, options) {
  const h = globalThis.__composerHarness;
  h.pasteCalls.push({ event, editing: options.editing, voiceActive: options.voiceActive });
  if (h.pasteBehavior) h.pasteBehavior(event, options);
}`);
const FOCUS_STUB = dataUrl(`
export function watchComposerFocus(area, voice) {
  const h = globalThis.__composerHarness;
  h.focusWatches.push({ area, voice });
  return () => { h.focusCleaned += 1; };
}`);
const LOGIC_STUB = dataUrl('export function messagePreview() { return ""; }');

export interface ComposerPropsShape {
  chatJid?: string;
  initialDraft?: string;
  reply?: unknown;
  editing?: unknown;
  onsaveedit?: (text: string) => Promise<boolean>;
  oncanceledit?: () => void;
  droppedFiles?: unknown[];
  getDraft?: () => string;
  voice: {
    active: boolean;
    errorMessage: string;
    canDismissError: boolean;
    dismissError(): void;
    start(): Promise<void> | void;
  };
  onchange: (value: string) => void;
  onsend: (text: string) => void;
  onsendmedia: (kind: string) => Promise<boolean>;
  onsenddropped?: (kind: string) => Promise<boolean>;
  ondismissdropped?: () => void;
  onremoveattachment?: (file: unknown) => void;
  ontyping: (typing: boolean) => void;
  oncancelreply: () => void;
  onundo?: (event: KeyboardEvent) => boolean;
  quickReplies?: unknown;
}

export interface ComposerRefs {
  textarea?: unknown;
  attachButton?: unknown;
  stickerButton?: unknown;
}

export interface ComposerApi {
  text: string;
  emojiOpen: boolean;
  mediaOpen: boolean;
  readonly mediaBusy: boolean;
  readonly richOpen: string | null;
  readonly richChatJid: string;
  readonly richReplyId: string | null;
  readonly richToken: number;
  readonly pasteError: string;
  readonly showSend: boolean;
  handleEscapeKey(event: KeyboardEvent): void;
  handleKey(event: KeyboardEvent): void;
  handlePaste(event: ClipboardEvent): void;
  handleInput(): void;
  insertTextAtCaret(value: string): void;
  cancelReply(): void;
  closeMediaMenu(restoreFocus?: boolean): void;
  pickKind(kind: string): Promise<void>;
  pickMenu(kind: string): Promise<void>;
  toggleEmoji(): void;
  toggleMedia(): void;
  toggleSticker(): void;
  openRich(kind: string): void;
  closeRichLayer(restoreFocus?: boolean): void;
  handleRichSent(message?: unknown, openedReplyId?: string | null, openedToken?: number): void;
  removeAttachment(file: unknown): void;
  submit(): void;
  autosize(): void;
  readonly quickOpen: boolean;
  readonly quickItems: readonly unknown[];
  readonly quickActiveIndex: number;
  chooseQuick(index: number): void;
}

export interface MountedComposer {
  set(props: ComposerPropsShape): void;
  read(): ComposerApi;
  stop(): void;
}

export type ComposerMount = (initial: ComposerPropsShape, refs?: ComposerRefs) => MountedComposer;

const scriptSource = (): string => {
  const source = readFileSync(resolve(ROOT, 'src/components/whatsapp/conversation/Composer.svelte'), 'utf8');
  return source.match(/<script lang="ts">([\s\S]*?)<\/script>/)![1]!;
};

function transformProps(script: string): string {
  return script.replace(
    /let\s*\{\s*([^}]*?)\s*\}\s*(?::[\s\S]*?)?=\s*\$props\(\);/,
    (_all, body: string) => body.split(',').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
      const [rawName, ...rest] = entry.split('=');
      const name = rawName!.trim();
      const value = rest.join('=').trim();
      return value
        ? `const ${name} = $derived(__props.${name} !== undefined ? __props.${name} : ${value});`
        : `const ${name} = $derived(__props.${name});`;
    }).join('\n'),
  );
}

const EXPOSE = `({
  get text() { return text; },
  set text(value) { text = value; },
  get emojiOpen() { return menus.emojiOpen; },
  set emojiOpen(value) { menus.emojiOpen = value; },
  get mediaOpen() { return menus.mediaOpen; },
  set mediaOpen(value) { menus.mediaOpen = value; },
  get mediaBusy() { return menus.mediaBusy; },
  get richOpen() { return menus.richOpen; },
  get richChatJid() { return menus.richChatJid; },
  get richReplyId() { return menus.richReplyId; },
  get richToken() { return menus.richToken; },
  get pasteError() { return pasteError; },
  get showSend() { return showSend; },
  handleEscapeKey, handleKey, handlePaste, handleInput, insertTextAtCaret,
  cancelReply, closeMediaMenu, pickKind: (kind) => menus.pickKind(kind),
  pickMenu: (kind) => menus.pickMenu(kind),
  toggleEmoji: () => menus.toggleEmoji(), toggleMedia: () => menus.toggleMedia(),
  toggleSticker: () => menus.toggleSticker(), openRich: (kind) => menus.openRich(kind),
  closeRichLayer, handleRichSent,
  removeAttachment, submit: () => send.submit(), autosize,
  get quickOpen() { return quick.open; },
  get quickItems() { return quick.items; },
  get quickActiveIndex() { return quick.activeIndex; },
  chooseQuick(index) { quick.choose(index); },
})`;

let mountPromise: Promise<ComposerMount> | null = null;

export function loadComposerMount(): Promise<ComposerMount> {
  mountPromise ??= (async () => {
    const targets: Record<string, string> = {
      'svelte': SVELTE_CLIENT,
      './ComposerMenu.svelte': DUMMY_COMPONENT,
      './ComposerLayers.svelte': DUMMY_COMPONENT,
      './MentionList.svelte': DUMMY_COMPONENT,
      './QuickReplyList.svelte': DUMMY_COMPONENT,
      './EditingBar.svelte': DUMMY_COMPONENT,
      './AttachmentTray.svelte': DUMMY_COMPONENT,
      './EmojiPicker.svelte': DUMMY_COMPONENT,
      './QuotedPreview.svelte': DUMMY_COMPONENT,
      './VoiceRecorder.svelte': DUMMY_COMPONENT,
      './LinkPreviewComposer.svelte': DUMMY_COMPONENT,
      './ComposerAlerts.svelte': DUMMY_COMPONENT,
      '../../ui/Icon.svelte': DUMMY_COMPONENT,
      '../../../scripts/conversation-escape': url('src/scripts/conversation-escape.ts'),
      '../../../scripts/conversation-focus': FOCUS_STUB,
      '../../../scripts/action-rules': url('src/scripts/action-rules.ts'),
      '../../../scripts/conversation-logic': LOGIC_STUB,
      '../../../scripts/conversation-media': url('src/scripts/conversation-media.ts'),
      '../../../scripts/mentions-composer.svelte': MENTIONS_STUB,
      '../../../scripts/composer-typing': TYPING_STUB,
      '../../../scripts/composer-paste-runtime': PASTE_STUB,
      '../../../scripts/composer-types': url('src/scripts/composer-types.ts'),
      '../../../scripts/composer-editing.svelte': editingUrl(),
      '../../../scripts/composer-presence.svelte': presenceUrl(),
      '../../../scripts/composer-input': inputUrl(),
      '../../../scripts/composer-menus.svelte': menusUrl(),
      '../../../scripts/composer-focus.svelte': focusUrl(),
      '../../../scripts/composer-send': sendUrl(),
      '../../../scripts/quick-replies-composer.svelte': quickComposerUrl(),
    };
    const imports: string[] = [];
    let script = transformProps(scriptSource());
    script = script.replace(
      /^\s*import\s+(type\s+)?([\s\S]*?)\s+from\s+'([^']+)';/gm,
      (_all, type: string | undefined, names: string, from: string) => {
        if (type) return '';
        if (from === 'svelte') return '';
        const target = targets[from];
        if (!target) throw new Error(`Import no mapeado en el arnés del compositor: ${from}`);
        if (!names.trim().startsWith('{ type ')) imports.push(`import ${names} from ${JSON.stringify(target)};`);
        return '';
      },
    );
    script = script.replace(
      /let attachButton = \$state<HTMLButtonElement \| null>\(null\);/,
      'let attachButton = $state.raw<HTMLButtonElement | null>(__refs.attachButton ?? null);',
    );
    script = script.replace(
      /let stickerButton = \$state<HTMLButtonElement \| null>\(null\);/,
      'let stickerButton = $state.raw<HTMLButtonElement | null>(__refs.stickerButton ?? null);',
    );
    script = script.replace(
      /let textarea = \$state<HTMLTextAreaElement \| null>\(null\);/,
      'let textarea = $state.raw<HTMLTextAreaElement | null>(__refs.textarea ?? null);',
    );
    const module = `
${imports.join('\n')}
import { tick, untrack, flushSync } from ${JSON.stringify(SVELTE_CLIENT)};
const onMount = (fn) => { $effect(() => { const cleanup = untrack(fn); return typeof cleanup === 'function' ? cleanup : undefined; }); };
const onDestroy = (fn) => { $effect(() => () => { fn(); }); };
export function mount(initial, __refs = {}) {
  let __props = $state.raw(initial);
  let __read;
  const stop = $effect.root(() => {
${script}
    __read = () => ${EXPOSE};
  });
  flushSync();
  return {
    set(next) { __props = next; flushSync(); },
    read() { return __read(); },
    stop() { stop(); flushSync(); },
  };
}`;
    const loaded = await import(compiledUrl(module, 'composer-harness.svelte.js'));
    return loaded.mount as ComposerMount;
  })();
  return mountPromise;
}
