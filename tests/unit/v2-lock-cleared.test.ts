import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import { ConversationCache } from '../../src/scripts/conversation-cache';
import { MediaPager } from '../../src/scripts/media-pagination';

function msg(id: string, timestamp: number): Message {
  return {
    id, chat_jid: 'chat@s.whatsapp.net', sender_jid: 'peer@s.whatsapp.net', sender_name: 'Ana',
    from_me: false, timestamp, kind: 'text', text: id, caption: null, media: null,
    quoted: null, reactions: [], status: null, edited: false, starred: false,
  };
}

describe('contrato 2.0.0: vaciado con la app bloqueada y desbloqueo', () => {
  test('la memoria se suelta al bloquear y al desbloquear se recarga desde el disco', async () => {
    const cache = new ConversationCache();
    cache.set('chat@s.whatsapp.net', { messages: [msg('viejo', 1)], nextBefore: null });
    cache.clear();
    expect(cache.size).toBe(0);

    let stored = [msg('viejo', 1), msg('otro-viejo', 2)];
    const pager = new MediaPager(async () => ({
      items: stored.map((message) => ({ message })), next_before: null,
    }));
    await pager.loadFirst();
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['viejo', 'otro-viejo']);
    // Bloqueo: la sección suelta el paginador; el disco del sidecar ya no tiene los viejos.
    pager.reset();
    expect(pager.snapshot.messages).toEqual([]);
    stored = [msg('nuevo', 9)];
    await pager.loadFirst();
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['nuevo']);

    const lifecycle = await Bun.file('src/scripts/conversation-controller-lifecycle.ts').text();
    expect(lifecycle).toContain('host.cache.clear()');
    expect(lifecycle).toContain('host.clearConversation()');
    expect(lifecycle).toContain('clearHeights()');
    expect(lifecycle).toContain('host.outbox.clear()');
    expect(lifecycle).toContain('host.locked || host.chat?.jid !== event.chat_jid');

    const section = await Bun.file('src/scripts/section-lifecycle.ts').text();
    expect(section).toContain('options.release()');

    const gallery = await Bun.file('src/components/whatsapp/gallery/GalleryView.svelte').text();
    expect(gallery).toContain('pager.reset()');
    expect(gallery).toContain('loadData(true, true)');
    expect(gallery).toContain('loadData(false)');
    const starred = await Bun.file('src/components/whatsapp/starred/StarredView.svelte').text();
    expect(starred).toContain('pager.reset()');
    expect(starred).toContain('loadData(true, true)');

    const chatsStore = await Bun.file('src/scripts/chats-store.svelte.ts').text();
    expect(chatsStore).toContain('clearData()');
    expect(chatsStore).toContain('void refresh()');
    const mediaData = await Bun.file('src/scripts/media-data.ts').text();
    expect(mediaData).toContain("window.addEventListener('shell-lock-changed'");
    expect(mediaData).toContain('clearMediaCaches()');
    const infoPanel = await Bun.file('src/scripts/chat-info-panel.svelte.ts').text();
    expect(infoPanel).toContain("window.addEventListener('shell-lock-changed'");
    expect(infoPanel).toContain('closeChatInfo()');
  });
});
