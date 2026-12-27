import { tick } from 'svelte';

interface Options {
  getArea: () => HTMLTextAreaElement | null;
  voiceActive: () => boolean;
  closeMenus: () => void;
}

/** Al terminar una nota de voz cierra menús y devuelve el foco al cuadro. */
export function watchVoiceFocus(options: Options): void {
  let wasVoiceActive = false;
  $effect(() => {
    const active = options.voiceActive();
    if (wasVoiceActive && !active) {
      wasVoiceActive = false;
      options.closeMenus();
      void tick().then(() => {
        if (!options.voiceActive()) options.getArea()?.focus();
      });
      return;
    }
    wasVoiceActive = active;
  });
}
