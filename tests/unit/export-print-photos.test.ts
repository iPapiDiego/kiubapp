import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  DELAYS,
  deferred,
  h,
  installExportGlobals,
  msg,
  photoMsg,
  resetBetween,
  restoreExportGlobals,
  select,
  sleep,
  store,
  waitFor,
} from '../fixtures/export-print-harness';

beforeAll(installExportGlobals);
afterAll(restoreExportGlobals);
beforeEach(resetBetween);

describe('exportar a PDF: estado reactivo y ciclo de vida', () => {
  test('prepara en orden, usa la foto local si existe y la miniatura solo como respaldo', async () => {
    const pending = deferred<void>();
    h().printImpl = () => pending.promise;
    h().localPhotos.set('foto', { url: 'asset://localhost/wa-media/preview.jpg', kind: 'preview' });
    h().thumbs.set('foto', 'data:image/jpeg;base64,AAA');
    h().thumbs.set('foto2', 'data:image/jpeg;base64,BBB');
    const now = new Date(2026, 11, 26, 14, 5);
    select([
      msg('b', 200, { text: 'Segundo' }),
      msg('a', 100, { text: 'Primero' }),
      photoMsg('foto', 150),
      photoMsg('foto2', 160),
      photoMsg('foto3', 170),
    ]);
    const before = [...h().items.keys()];
    const run = store.startExportPdf(now);
    await waitFor(() => h().printCalls === 1, 'llamada a impresión');
    expect(store.exportState.phase).toBe('printing');
    expect(store.exportState.document?.chatName).toBe('Familia Ejemplo');
    expect(store.exportState.document?.exportedAt).toBe('26 de diciembre de 2026, 14:05');
    expect(store.exportState.document?.days.flatMap((day) => day.entries.map((entry) => entry.id)))
      .toEqual(['a', 'foto', 'foto2', 'foto3', 'b']);
    const entries = store.exportState.document?.days[0]?.entries ?? [];
    const photo = (id: string) => entries.find((entry) => entry.id === id)?.photo;
    expect(photo('foto')).toEqual({ url: 'asset://localhost/wa-media/preview.jpg', alt: 'Pie foto', source: 'local' });
    expect(photo('foto2')).toEqual({ url: 'data:image/jpeg;base64,BBB', alt: 'Pie foto2', source: 'thumb' });
    expect(photo('foto3')).toBeNull();
    expect(entries.find((entry) => entry.id === 'foto3')?.mediaLine).toBe('Foto · foto3.jpg');
    // La local no se pide como miniatura; la miniatura sí se pide cuando no hay local.
    expect(h().localCalls).toEqual(['foto', 'foto2', 'foto3']);
    expect(h().prepareCalls).toEqual(['preview']);
    expect(h().thumbCalls).toEqual(['foto2', 'foto3']);
    expect(h().predecodeCalls.sort()).toEqual([
      'asset://localhost/wa-media/preview.jpg', 'data:image/jpeg;base64,BBB',
    ].sort());
    expect(h().windowPrintCalls).toBe(0);
    expect([...h().items.keys()]).toEqual(before);
    pending.resolve();
    await run;
    expect(store.exportState.phase).toBe('printing');
    expect(store.exportState.document).not.toBeNull();
    expect(store.exportState.notice).toBeNull();
  });

  test('original local se reduce; si el archivo se borró a mitad se usa la miniatura', async () => {
    const pending = deferred<void>();
    h().printImpl = () => pending.promise;
    h().localPhotos.set('reducida', { url: 'asset://localhost/wa-media/orig.jpg', kind: 'original' });
    h().localPhotos.set('borrada', { url: 'asset://localhost/wa-media/borrada.jpg', kind: 'preview' });
    h().localPhotos.set('sin-canvas', { url: 'asset://localhost/wa-media/sin-canvas.jpg', kind: 'original' });
    h().thumbs.set('borrada', 'data:image/jpeg;base64,THUMB');
    h().prepareImpl = async (local) => {
      if (local.url.includes('orig.jpg')) return { status: 'ok', url: 'data:image/jpeg;base64,REDUCIDA' };
      if (local.url.includes('borrada.jpg')) return { status: 'load-failed' };
      return { status: 'reduce-failed', url: local.url };
    };
    select([photoMsg('reducida', 100), photoMsg('borrada', 101), photoMsg('sin-canvas', 102)]);
    const run = store.startExportPdf();
    await waitFor(() => h().printCalls === 1, 'impresión');
    const entries = store.exportState.document?.days[0]?.entries ?? [];
    const photo = (id: string) => entries.find((entry) => entry.id === id)?.photo;
    expect(photo('reducida')).toEqual({
      url: 'data:image/jpeg;base64,REDUCIDA', alt: 'Pie reducida', source: 'local',
    });
    expect(photo('borrada')).toEqual({
      url: 'data:image/jpeg;base64,THUMB', alt: 'Pie borrada', source: 'thumb',
    });
    expect(h().thumbCalls).toEqual(['borrada']);
    expect(photo('sin-canvas')).toEqual({
      url: 'asset://localhost/wa-media/sin-canvas.jpg', alt: 'Pie sin-canvas', source: 'local',
    });
    pending.resolve();
    await run;
  });

  test('los mensajes para ver una sola vez no se consultan ni se exportan', async () => {
    const onlyViewOnce = msg('vista', 100, {
      kind: 'image', view_once: true, media: { mime: 'image/jpeg', size: 10, duration_s: 0, file_name: 'x.jpg', has_thumb: true },
    });
    select([onlyViewOnce]);
    await store.startExportPdf();
    expect(h().printCalls).toBe(0);
    expect(h().localCalls).toEqual([]);
    expect(h().thumbCalls).toEqual([]);
    expect(store.exportState.notice?.text).toContain('No hay mensajes');

    resetBetween();
    const pending = deferred<void>();
    h().printImpl = () => pending.promise;
    select([onlyViewOnce, msg('normal', 101, { text: 'Visible' })]);
    const run = store.startExportPdf();
    await waitFor(() => h().printCalls === 1, 'impresión');
    expect(h().localCalls).toEqual([]);
    expect(store.exportState.document?.days[0]?.entries.map((entry) => entry.id)).toEqual(['normal']);
    pending.resolve();
    await run;
  });

  test('con 100 fotos, como mucho unas pocas se consultan/decodifican a la vez', async () => {
    const pending = deferred<void>();
    h().printImpl = () => pending.promise;
    const slow = async (id: string) => {
      await sleep(2);
      return { url: `asset://localhost/wa-media/${id}.jpg`, kind: 'original' as const };
    };
    h().localImpl = (chat, id) => slow(id);
    h().predecodeImpl = () => sleep(2);
    const photos = Array.from({ length: 100 }, (_, index) => photoMsg(`f${index}`, 100 + index));
    select(photos);
    const run = store.startExportPdf();
    await waitFor(() => h().printCalls === 1, 'impresión con 100 fotos');
    expect(h().localCalls).toHaveLength(100);
    expect(h().predecodeCalls).toHaveLength(100);
    expect(h().localMax).toBeLessThanOrEqual(3);
    expect(h().decodeMax).toBeLessThanOrEqual(3);
    expect(h().decodeMax).toBeGreaterThanOrEqual(1);
    expect(store.exportState.document?.days[0]?.entries).toHaveLength(100);
    pending.resolve();
    await run;
  });
});
