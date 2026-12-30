import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile, parse } from 'svelte/compiler';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Composer: el texto propio se lee en P5; sus subcomponentes van marcados. */
const OWN_READABLE_TEXT = new Set(['src/components/whatsapp/conversation/Composer.svelte']);

/** Componentes que no pintan datos personales (UI, ajustes generales o estados). */
const NO_PERSONAL_DATA = new Set([
  'src/components/ui/ContextMenu.svelte',
  'src/components/ui/Icon.svelte',
  'src/components/whatsapp/DndPill.svelte',
  'src/components/whatsapp/SyncBanner.svelte',
  'src/components/whatsapp/StorageGate.svelte',
  'src/components/whatsapp/StorageGateCard.svelte',
  'src/components/whatsapp/StorageGateBackup.svelte',
  'src/components/whatsapp/presentation/PresentationIndicator.svelte',
  'src/components/whatsapp/settings/NotificationDetails.svelte',
  'src/components/whatsapp/settings/NotificationDnd.svelte',
  'src/components/whatsapp/settings/SoundSelect.svelte',
  'src/components/whatsapp/calls/CallsView.svelte',
  'src/components/whatsapp/communities/CommunitiesView.svelte',
  'src/components/whatsapp/gallery/GalleryView.svelte',
  'src/components/whatsapp/profile/ProfileView.svelte',
  'src/components/whatsapp/profile/ProfileRailAvatar.svelte',
  'src/components/whatsapp/info/ConversationInfo.svelte',
  'src/components/whatsapp/info/InfoActions.svelte',
  'src/components/whatsapp/info/InfoMedia.svelte',
  'src/components/whatsapp/info/InfoSound.svelte',
  'src/components/whatsapp/info/MemberList.svelte',
  'src/components/whatsapp/info/ViewerNav.svelte',
  'src/components/whatsapp/conversation/ActionModal.svelte',
  'src/components/whatsapp/conversation/AttachmentStatus.svelte',
  'src/components/whatsapp/conversation/AttachmentTray.svelte',
  'src/components/whatsapp/conversation/AudioWave.svelte',
  'src/components/whatsapp/conversation/ComposerLayers.svelte',
  'src/components/whatsapp/conversation/ComposerMenu.svelte',
  'src/components/whatsapp/conversation/DeleteDialog.svelte',
  'src/components/whatsapp/conversation/DocumentBadge.svelte',
  'src/components/whatsapp/conversation/EmojiPicker.svelte',
  'src/components/whatsapp/conversation/ForwardedLabel.svelte',
  'src/components/whatsapp/conversation/MessageList.svelte',
  'src/components/whatsapp/conversation/MessageMedia.svelte',
  'src/components/whatsapp/conversation/MessageMenu.svelte',
  'src/components/whatsapp/conversation/MessageRow.svelte',
  'src/components/whatsapp/conversation/MessagesSkeleton.svelte',
  'src/components/whatsapp/conversation/PinDialog.svelte',
  'src/components/whatsapp/conversation/QuickReactions.svelte',
  'src/components/whatsapp/conversation/SelectionBar.svelte',
  'src/components/whatsapp/conversation/SendFailure.svelte',
  'src/components/whatsapp/conversation/StickerSound.svelte',
  'src/components/whatsapp/conversation/UndoSendBar.svelte',
  'src/components/whatsapp/conversation/VoiceRecorder.svelte',
  'src/components/whatsapp/status/StatusBackButton.svelte',
  'src/components/whatsapp/status/StatusComposer.svelte',
  'src/components/whatsapp/conversation/PollComposer.svelte',
  'src/components/whatsapp/conversation/RichBubble.svelte',
  'src/components/whatsapp/conversation/SplitView.svelte',
  'src/components/whatsapp/conversation/WaitingMessage.svelte',
]);

/**
 * Para cada componente con datos personales, expresiones que los pintan.
 * La prueba exige que TODAS estén dentro de un elemento con `data-private`
 * (en el mismo elemento o en un ancestro) y que el archivo tenga al menos una marca.
 */
const PERSONAL_PATTERNS: Record<string, RegExp[]> = {
  'src/components/whatsapp/ChatRow.svelte': [/chat\.name|initials|avatar|previewText|typingBy|formatUnread|\btime\b/],
  'src/components/whatsapp/NewChatContactRow.svelte': [
    /contact\.name/, /contact\.phone/, /\bphoto\b/, /initialsFor\(contact\.name\)/,
  ],
  'src/components/whatsapp/NewChatPane.svelte': [
    /value=\{input\}/, /Buscar \{result\.phone\}/, /result\.name/, /result\.phone/, /result\.avatar/, /result\.own/,
  ],
  'src/components/whatsapp/ContactResults.svelte': [/contact\.name|initialsFor/],
  'src/components/whatsapp/ArchivedPane.svelte': [/chats\.length/],
  'src/components/whatsapp/ChatListPane.svelte': [/formatUnread|lists\.archived\.length/],
  'src/components/whatsapp/channels/ChannelsPane.svelte': [/store\.channelsUnreadTotal/],
  'src/components/whatsapp/communities/CommunitiesList.svelte': [
    /community\.name|communityActivityTime|communityListSummary|communities\.length/,
  ],
  'src/components/whatsapp/calls/CallsListPane.svelte': [
    /group\.name|formatCallListTime|callSummary|\bmissed\b/,
  ],
  'src/components/whatsapp/calls/CallAvatar.svelte': [/avatar|initialsFor\(name\)/],
  'src/components/whatsapp/calls/CallDetail.svelte': [
    /group\.name|\bfirst\b|callTitle|callSubtitle|formatCallDuration|\berror\b|\bstatus\b/,
  ],
  'src/components/whatsapp/calls/IncomingCallAlert.svelte': [/incoming\.name|\berror\b/],
  'src/components/whatsapp/ChatMenuHost.svelte': [/\bnotice\b/],
  'src/components/whatsapp/HistoryBanner.svelte': [/searchResult/],
  'src/components/whatsapp/gallery/FolderAvatar.svelte': [/avatar|initialsFor\(name\)/],
  'src/components/whatsapp/gallery/GalleryCard.svelte': [
    /chatName|\btime\b|preview|duration|audioLabel|formatFileSize|photoStatus/,
  ],
  'src/components/whatsapp/gallery/GalleryDocCard.svelte': [/fileName|chatName|extension/],
  'src/components/whatsapp/gallery/GalleryFolders.svelte': [/folder\.name|folder\.summary|totalCount/],
  'src/components/whatsapp/gallery/GalleryLightbox.svelte': [
    /\btitle\b|chatName|\btime\b|caption|feedback/,
  ],
  'src/components/whatsapp/gallery/GalleryLightboxMedia.svelte': [
    /visual|preview|messagePreviewText|fileName|fileExtension|caption|downloadPercent|\bsize\b/,
  ],
  'src/components/whatsapp/gallery/GalleryMediaPanel.svelte': [/\btitle\b|row\.label|row\.meta/],
  'src/components/whatsapp/starred/StarredCard.svelte': [
    /senderName|\btarget\b|\btime\b|preview|\btext\b|docMeta/,
  ],
  'src/components/whatsapp/starred/StarredView.svelte': [/item\.name|item\.summary|activeSummary/],
  'src/components/whatsapp/profile/ProfileAside.svelte': [/profile\.name/],
  'src/components/whatsapp/profile/ProfileAvatar.svelte': [/\bavatar\b/],
  'src/components/whatsapp/profile/ProfileInfo.svelte': [
    /profile\.name|profile\.about|profile\.phone_formatted|\berror\b|\bstatus\b/,
  ],
  'src/components/whatsapp/profile/ProfileQrDialog.svelte': [/\bpng\b/],
  'src/components/whatsapp/info/ChatInfoPanel.svelte': [
    /photo|initialsFor\(chat\.name\)|chat\.name|\bsubtitle\b|current\.about|pinned\.preview/,
  ],
  'src/components/whatsapp/info/CommonGroups.svelte': [/group\.name/],
  'src/components/whatsapp/info/GroupSections.svelte': [/group\.description|\bcreated\b|group\.community\.name/],
  'src/components/whatsapp/info/HeaderIdentity.svelte': [
    /avatar|initialsFor\(chat\.name\)|chat\.name|\bstatus\b/,
  ],
  'src/components/whatsapp/info/InfoFiles.svelte': [/item\.label/],
  'src/components/whatsapp/info/InfoRows.svelte': [/starredPreview\(message\)/],
  'src/components/whatsapp/info/InfoThumb.svelte': [/\{src\}/],
  'src/components/whatsapp/info/MemberRow.svelte': [/photo|initialsFor\(name\)|\bname\b|\bphone\b|\brole\b/],
  'src/components/whatsapp/info/PersonCard.svelte': [
    /photo|initialsFor\(name\)|\bname\b|\bphone\b|\brole\b|info\??\.about/,
  ],
  'src/components/whatsapp/info/SenderMessages.svelte': [/result\.snippet|formatChatTime\(result\.timestamp/],
  'src/components/whatsapp/status/StatusRow.svelte': [/avatar|initialsFor\(group\.name\)|group\.name|\bsummary\b/],
  'src/components/whatsapp/status/StatusListPane.svelte': [/newCount/],
  'src/components/whatsapp/status/StatusView.svelte': [/\bnotice\b/],
  'src/components/whatsapp/status/StatusViewer.svelte': [
    /avatar|initialsFor\(group\.name\)|group\.name|\bmeta\b|\bcaption\b|imageSource|demoPreview|mediaThumb|mediaUrl|statusTime\(item\.timestamp\)|shortName\(group\.name\)/,
  ],
  'src/components/whatsapp/status/StatusPhotoDialog.svelte': [/preview\.url/],
  'src/components/whatsapp/conversation/StickerPanel.svelte': [/sources\[sticker\.id\]/, /sticker\.saved/],
  'src/components/whatsapp/conversation/PollCard.svelte': [/shown\.question|option\.name|option\.votes|shown\.voters/],
  'src/components/whatsapp/conversation/LocationDialog.svelte': [/parsed\.name|coordinates/],
  'src/components/whatsapp/conversation/LocationCard.svelte': [/title|address|coordinates/],
  'src/components/whatsapp/conversation/ContactPicker.svelte': [/candidate\.name|item\.name|preview\.phone/],
  'src/components/whatsapp/conversation/ContactCard.svelte': [/card\.name|phone\.number|initialsFor\(card\.name\)/],
  'src/components/whatsapp/conversation/QuotedPreview.svelte': [/\bthumb\b|content\.sender|shownText/],
  'src/components/whatsapp/conversation/LinkCard.svelte': [/thumb|link\.title|link\.description|link\.domain/],
  'src/components/whatsapp/conversation/LinkPreviewComposer.svelte': [
    /preview\.thumb|preview\.title|preview\.description|preview\.domain/,
  ],
  'src/components/whatsapp/conversation/EditingBar.svelte': [/\bpreview\b/],
  'src/components/whatsapp/conversation/DropOverlay.svelte': [/\bname\b/],
  'src/components/whatsapp/conversation/AttachmentCard.svelte': [
    /file\.name|file\.preview|duration|file\.error|\bsize\b/,
  ],
  'src/components/whatsapp/conversation/AudioMedia.svelte': [
    /\bclock\b|formatClock\(message\.timestamp\)|progress\?\.percent|speedLabel|message\.from_me/,
  ],
  'src/components/whatsapp/conversation/AuthorAvatar.svelte': [/photo|initialsFor\(name\)/],
  'src/components/whatsapp/conversation/CallRow.svelte': [/callLabel\(call\)|formatClock\(call\.timestamp\)/],
  'src/components/whatsapp/conversation/RichText.svelte': [/node\.text|person\.name/],
  'src/components/whatsapp/conversation/MessageBubble.svelte': [
    /senderName|formatClock\(message\.timestamp\)|message\.quoted|caption|message\.text/,
  ],
  'src/components/whatsapp/conversation/TypingRow.svelte': [/\btext\b/],
  'src/components/whatsapp/conversation/SystemMessageRow.svelte': [/\btext\b/],
  'src/components/whatsapp/conversation/MessageListRows.svelte': [/row\.label/],
  'src/components/whatsapp/conversation/MessageListOverlay.svelte': [/\bnotice\b/],
  'src/components/whatsapp/conversation/ForwardTargets.svelte': [/chat\.name/],
  'src/components/whatsapp/conversation/ForwardDialog.svelte': [/chat\.name/],
  'src/components/whatsapp/conversation/MentionList.svelte': [/\bname\b|\bsecondary\b|initialsFor\(name\)/],
  'src/components/whatsapp/conversation/QuickReplyList.svelte': [/item\.text/, /item\.shortcut/],
  'src/components/whatsapp/conversation/ReactionBar.svelte': [/reaction\.emoji|reaction\.count/],
  'src/components/whatsapp/conversation/MediaViewer.svelte': [/mediaUi\.viewer\.(url|alt)/],
  'src/components/whatsapp/conversation/ImageMedia.svelte': [/\bshown\b/],
  'src/components/whatsapp/conversation/VideoMedia.svelte': [/\burl\b|\bthumb\b/],
  'src/components/whatsapp/conversation/StickerMedia.svelte': [/\bimage\b/],
  'src/components/whatsapp/conversation/DocumentMedia.svelte': [
    /nameParts|fileSize|progress\?\.percent|\bsize\b|\bname\b/,
  ],
  'src/components/whatsapp/conversation/ConversationSearch.svelte': [
    /result\.(id|from_me|sender_name|timestamp|snippet)|searchExcerpt|parts\[/,
  ],
  'src/components/whatsapp/conversation/InfoDialog.svelte': [/infoTime\(info\.sent_at\)|row\.name|row\.at/],
  'src/components/whatsapp/conversation/MessageActionsLayer.svelte': [/forwarding\.notice\.text/],
  'src/components/whatsapp/conversation/ComposerAlerts.svelte': [/pasteError|voice\.errorMessage/],
  'src/components/whatsapp/conversation/ConversationPane.svelte': [/pinned\.preview|callError|actionError/],
  'src/components/whatsapp/command/CommandPalette.svelte': [/result\.title/],
  // Añadido por otro agente durante la ronda 3; ya trae data-private en la raíz.
  'src/components/whatsapp/export/ExportPrintZone.svelte': [
    /doc\.chatName|doc\.exportedAt|day\.label|entry\.author|entry\.forwarded|entry\.clock|entry\.quoted|entry\.photo|entry\.mediaLine|entry\.text|entry\.caption|entry\.link|entry\.reactions/,
  ],
};

const ASTRO_PERSONAL = new Set(['src/components/ui/Avatar.astro']);

const ASTRO_NON_PERSONAL = new Set([
  'src/components/ui/Badge.astro',
  'src/components/ui/Chip.astro',
  'src/components/ui/IconButton.astro',
  'src/components/ui/ListRow.astro',
  'src/components/ui/PinPad.astro',
  'src/components/ui/SectionCard.astro',
  'src/components/ui/Toggle.astro',
  'src/components/whatsapp/ComingSoon.astro',
  'src/components/whatsapp/EmptyConversation.astro',
  'src/components/whatsapp/LinkDevice.astro',
  'src/components/whatsapp/LockScreen.astro',
  'src/components/whatsapp/NavRail.astro',
  'src/components/whatsapp/NavRailItem.astro',
  'src/components/whatsapp/SettingsPanel.astro',
  'src/components/whatsapp/settings/GlassExtremeToggle.astro',
  'src/components/whatsapp/settings/SettingsAbout.astro',
  'src/components/whatsapp/settings/SettingsAccent.astro',
  'src/components/whatsapp/settings/SettingsAppearance.astro',
  'src/components/whatsapp/settings/SettingsCard.astro',
  'src/components/whatsapp/settings/SettingsCategoryList.astro',
  'src/components/whatsapp/settings/SettingsFailureReport.astro',
  'src/components/whatsapp/settings/SettingsChats.astro',
  'src/components/whatsapp/settings/SettingsGraphics.astro',
  'src/components/whatsapp/settings/SettingsGraphicsReport.astro',
  'src/components/whatsapp/settings/SettingsIdentity.astro',
  'src/components/whatsapp/settings/SettingsNotifications.astro',
  'src/components/whatsapp/settings/SettingsPerfTest.astro',
  'src/components/whatsapp/settings/SettingsPinDialog.astro',
  'src/components/whatsapp/settings/SettingsPrivacy.astro',
  'src/components/whatsapp/settings/SettingsShortcuts.astro',
  'src/components/whatsapp/settings/SettingsStorage.astro',
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith('.svelte') || full.endsWith('.astro')) out.push(relative(ROOT, full));
  }
  return out;
}

interface Tag {
  raw: string;
  line: number;
  kind: 'text' | 'attr' | 'media';
}

interface Violation {
  line: number;
  raw: string;
  pattern: string;
}

/** Recorre el AST de Svelte y devuelve las expresiones personales sin `data-private`. */
export function checkSvelte(source: string, patterns: RegExp[]): Violation[] {
  const ast = parse(source, { modern: true });
  const violations: Violation[] = [];
  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length;
  const rawOf = (node: { start: number; end: number }) => source.slice(node.start, node.end);

  function marks(node: any): boolean {
    return (
      Array.isArray(node.attributes) &&
      node.attributes.some((attr: any) => attr.type === 'Attribute' && attr.name === 'data-private')
    );
  }

  function visit(node: any, insidePrivate: boolean): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, insidePrivate);
      return;
    }
    if (node.type === 'RegularElement' || node.type === 'Component' || node.type === 'SvelteElement') {
      const selfMarked = marks(node);
      const marked = insidePrivate || selfMarked;
      if (node.type !== 'Component' && Array.isArray(node.attributes)) {
        for (const attr of node.attributes) {
          if (attr.type !== 'Attribute') continue;
          const raw = rawOf(attr);
          if (attr.name === 'src' && /ExpressionTag/.test(JSON.stringify(attr.value)) &&
              /^(img|video|audio)$/.test(node.name)) {
            if (!marked) {
              violations.push({ line: lineOf(attr.start), raw, pattern: 'media sin marcar' });
            }
          }
          if (!['src', 'alt', 'title', 'placeholder', 'style'].includes(attr.name)) continue;
          for (const pattern of patterns) {
            pattern.lastIndex = 0;
            if (pattern.test(raw) && !marked) {
              violations.push({ line: lineOf(attr.start), raw, pattern: pattern.source });
            }
          }
        }
      }
      visit(node.fragment, marked);
      return;
    }
    if (node.type === 'ExpressionTag') {
      const raw = rawOf(node);
      for (const pattern of patterns) {
        pattern.lastIndex = 0;
        if (pattern.test(raw) && !insidePrivate) {
          violations.push({ line: lineOf(node.start), raw, pattern: pattern.source });
        }
      }
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'parent' || key === 'metadata') continue;
      if (Array.isArray(value)) visit(value, insidePrivate);
      else if (value && typeof value === 'object') visit(value, insidePrivate);
    }
  }

  visit(ast.fragment, false);
  return violations;
}

function countExpressionMatches(source: string, patterns: RegExp[]): number {
  const ast = parse(source, { modern: true });
  let count = 0;
  function visit(node: any): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (node.type === 'ExpressionTag' || node.type === 'Attribute') {
      const raw = source.slice(node.start, node.end);
      for (const pattern of patterns) {
        pattern.lastIndex = 0;
        if (pattern.test(raw)) count += 1;
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'parent' || key === 'metadata') continue;
      if (Array.isArray(value)) visit(value);
      else if (value && typeof value === 'object') visit(value);
    }
  }
  visit(ast.fragment);
  return count;
}

describe('P6: los componentes marcan los datos personales con data-private', () => {
  const svelteFiles = walk(join(ROOT, 'src/components')).filter((file) => file.endsWith('.svelte'));
  const astroFiles = walk(join(ROOT, 'src/components')).filter((file) => file.endsWith('.astro'));

  test('todos los componentes están clasificados (uno nuevo sin clasificar falla)', () => {
    for (const file of svelteFiles) {
      expect(
        PERSONAL_PATTERNS[file] || NO_PERSONAL_DATA.has(file) || OWN_READABLE_TEXT.has(file),
        `${file} no está en el inventario P6`,
      ).toBeTruthy();
    }
    for (const file of astroFiles) {
      expect(
        ASTRO_PERSONAL.has(file) || ASTRO_NON_PERSONAL.has(file),
        `${file} no está clasificado en el inventario P6`,
      ).toBe(true);
    }
  });

  test('cada componente con datos personales tiene todas sus expresiones marcadas', () => {
    for (const [file, patterns] of Object.entries(PERSONAL_PATTERNS)) {
      const source = readFileSync(join(ROOT, file), 'utf8');
      expect(countExpressionMatches(source, patterns), `${file}: el patrón no encuentra datos`).toBeGreaterThan(0);
      const violations = checkSvelte(source, patterns);
      expect(violations, `${file}: ${JSON.stringify(violations)}`).toEqual([]);
    }
  });

  test('NewChatContactRow oculta nombre, teléfono, foto e iniciales', () => {
    const file = 'src/components/whatsapp/NewChatContactRow.svelte';
    const source = readFileSync(join(ROOT, file), 'utf8');
    const patterns = PERSONAL_PATTERNS[file]!;
    expect(source).toMatch(/<button[^>]*\bdata-private\b/);
    for (const sample of ['contact.name', 'contact.phone', 'photo', 'initialsFor(contact.name)']) {
      expect(
        patterns.some((pattern) => pattern.test(sample)),
        `${file}: falta cubrir ${sample}`,
      ).toBe(true);
    }
    expect(checkSvelte(source, patterns)).toEqual([]);
    expect(checkSvelte('<span>{photo}</span>', patterns)).toHaveLength(1);
    expect(checkSvelte('<span>{initialsFor(contact.name)}</span>', patterns).length).toBeGreaterThan(0);
  });

  test('NewChatPane oculta el texto del buscador y el resultado de número', () => {
    const file = 'src/components/whatsapp/NewChatPane.svelte';
    const source = readFileSync(join(ROOT, file), 'utf8');
    const patterns = PERSONAL_PATTERNS[file]!;
    for (const sample of ['value={input}', 'Buscar {result.phone}', 'result.name', 'result.phone', 'result.avatar', 'result.own']) {
      expect(
        patterns.some((pattern) => pattern.test(sample)),
        `${file}: falta cubrir ${sample}`,
      ).toBe(true);
    }
    expect(source).toMatch(/<input[^>]*data-private[^>]*value=\{input\}/);
    expect(source).toMatch(/<div data-private[\s\S]*result\.name[\s\S]*result\.avatar[\s\S]*result\.phone/);
    expect(checkSvelte(source, patterns)).toEqual([]);
    expect(checkSvelte('<span>{result.name}</span><img src={result.avatar} alt="" />', patterns).length).toBeGreaterThan(0);
  });

  test('ninguna foto o vídeo con src dinámico queda sin marcar', () => {
    for (const file of svelteFiles) {
      if (OWN_READABLE_TEXT.has(file) || NO_PERSONAL_DATA.has(file)) continue;
      const source = readFileSync(join(ROOT, file), 'utf8');
      const media = checkSvelte(source, []);
      expect(media, `${file}: ${JSON.stringify(media)}`).toEqual([]);
    }
  });

  test('Avatar.astro marca su inicial personal', () => {
    const source = readFileSync(join(ROOT, 'src/components/ui/Avatar.astro'), 'utf8');
    expect(source).toMatch(/<span[^>]*data-private/);
  });

  test('el verificador sí falla si un dato personal aparece sin data-private', () => {
    const patterns = [/chat\.name/];
    const unmarked = '<button type="button">{chat.name}</button>';
    expect(checkSvelte(unmarked, patterns)).toHaveLength(1);
    const marked = '<button type="button" data-private>{chat.name}</button>';
    expect(checkSvelte(marked, patterns)).toEqual([]);
    const inherited = '<div data-private><span>{chat.name}</span></div>';
    expect(checkSvelte(inherited, patterns)).toEqual([]);
    const unmarkedImage = '<div><img src={chat.avatar} alt="" /></div>';
    expect(checkSvelte(unmarkedImage, [])).toHaveLength(1);
    const markedImage = '<div><img data-private src={chat.avatar} alt="" /></div>';
    expect(checkSvelte(markedImage, [])).toEqual([]);
  });

  test('marca de placeholder solo tapa el placeholder, no el texto escrito', () => {
    const css = readFileSync(join(ROOT, 'src/styles/presentation.css'), 'utf8');
    expect(css).toContain("[data-private='placeholder']::placeholder");
    expect(css).toMatch(/\[data-private\]:not\(\[data-private='placeholder'\]\)/);
  });
});

describe('el indicador de modo presentación compila con Svelte', () => {
  test('PresentationIndicator.svelte compila sin errores', () => {
    const file = join(ROOT, 'src/components/whatsapp/presentation/PresentationIndicator.svelte');
    const source = readFileSync(file, 'utf8');
    const compiled = compile(source, { filename: file, generate: 'client' });
    expect(compiled.js.code.length).toBeGreaterThan(0);
    expect(source).toContain('data-presentation-indicator');
    expect(source).toContain('Modo presentación');
  });
});
