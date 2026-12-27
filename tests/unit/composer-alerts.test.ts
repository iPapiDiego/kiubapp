import { describe, expect, test } from 'bun:test';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import type { VoiceRecorderController } from '../../src/scripts/voice-recorder.svelte';

Bun.plugin({
  name: 'svelte-ssr-composer-alerts',
  setup(build) {
    build.onLoad({ filter: /(ComposerAlerts|Icon)\.svelte$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const compiled = compile(source, { filename: path, generate: 'server' });
      return { contents: compiled.js.code, loader: 'js' };
    });
  },
});

const ComposerAlerts = (await import('../../src/components/whatsapp/conversation/ComposerAlerts.svelte')).default;

function voice(errorMessage = '', canDismissError = false) {
  return {
    errorMessage,
    canDismissError,
    dismissError: () => {},
  };
}

function renderAlerts(pasteError: string, voiceValue: ReturnType<typeof voice>): string {
  return render(ComposerAlerts, {
    props: {
      pasteError,
      voice: voiceValue as unknown as VoiceRecorderController,
      ondismisspaste: () => {},
    },
  }).body;
}

describe('avisos del compositor', () => {
  test('sin errores no pinta ningún aviso', () => {
    const html = renderAlerts('', voice());
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('Descartar aviso');
  });

  test('el error de pegado sale como alerta descartable', () => {
    const html = renderAlerts('No se pudo añadir el archivo: formato no admitido.', voice());
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).toContain('No se pudo añadir el archivo: formato no admitido.');
    expect(html).toContain('aria-label="Descartar aviso"');
    expect(html).toContain('text-pretty');
  });

  test('el error de voz muestra su botón solo cuando se puede descartar', () => {
    const html = renderAlerts('', voice('No se pudo enviar la nota de voz.', true));
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).toContain('No se pudo enviar la nota de voz.');
    expect(html).toContain('title="Descartar aviso"');
    expect(html).toContain('aria-label="Descartar aviso"');

    const withoutDismiss = renderAlerts('', voice('No se pudo enviar la nota de voz.', false));
    expect(withoutDismiss.match(/role="alert"/g)).toHaveLength(1);
    expect(withoutDismiss).toContain('No se pudo enviar la nota de voz.');
    expect(withoutDismiss).not.toContain('Descartar aviso');
  });

  test('los dos avisos conviven en orden cuando hay pegado y voz', () => {
    const html = renderAlerts('Error de pegado', voice('Error de voz', true));
    expect(html.match(/role="alert"/g)).toHaveLength(2);
    expect(html.indexOf('Error de pegado')).toBeLessThan(html.indexOf('Error de voz'));
    expect(html.match(/Descartar aviso/g)).toHaveLength(3);
  });
});
