/** Estado compartido de los ajustes por tipo entre Ajustes, la lista y la info. */
import { isTauriRuntime } from '../lib/platform';
import {
  getNotificationDetails,
  importNotificationSound,
  previewNotificationSound,
  removeNotificationSound,
  setChatNotificationSound,
  setNotificationDetails,
} from '../lib/tauri/notifications';
import type {
  NotificationDetails,
  NotificationDetailsView,
  NotificationKind,
  SoundChoice,
} from '../types/notifications';
import { toInput } from './notification-details';

/** Vista de ejemplo para el navegador, donde no hay nada que guardar. */
function demoView(): NotificationDetailsView {
  const on = { enabled: true, sound: 'default' };
  return {
    systemSounds: ['Glass', 'Ping'],
    details: {
      direct: on, groups: on, calls: on, reactions: on, update: on,
      missed: { enabled: true, sound: 'none' },
      statuses: { enabled: false, sound: 'default' },
      groupsMentionsOnly: false, dndUntil: null, dndSchedule: null,
      chatSounds: {}, custom: [], readReceipts: false,
    },
  };
}

class DetailsStore {
  readonly native = isTauriRuntime();
  view = $state<NotificationDetailsView | null>(null);
  error = $state('');
  #loading = false;
  #listening = false;

  /** Carga una vez y recarga al desbloquear. */
  load(): void {
    if (!this.#listening && typeof window !== 'undefined') {
      this.#listening = true;
      window.addEventListener('shell-lock-changed', (event) => {
        if (!(event as CustomEvent<{ locked?: boolean }>).detail?.locked) void this.#fetch();
      });
    }
    if (!this.view) void this.#fetch();
  }

  async #fetch(): Promise<void> {
    if (!this.native) {
      this.view ??= demoView();
      return;
    }
    if (this.#loading) return;
    this.#loading = true;
    try {
      this.view = await getNotificationDetails();
      this.error = '';
    } catch {
      // Bloqueada o arrancando: se reintenta al desbloquear.
    } finally {
      this.#loading = false;
    }
  }

  async #apply(
    action: () => Promise<NotificationDetailsView | null>,
    failure: string,
  ): Promise<NotificationDetailsView | null> {
    this.error = '';
    try {
      const next = await action();
      if (next) this.view = next;
      return next;
    } catch (reason) {
      const detail = (reason as { message?: unknown })?.message;
      this.error = typeof detail === 'string' ? detail : failure;
      return null;
    }
  }

  async save(details: NotificationDetails): Promise<void> {
    if (!this.view) return;
    const previous = this.view;
    this.view = { ...previous, details };
    if (!this.native) return;
    const saved = await this.#apply(
      () => setNotificationDetails(toInput(details)),
      'No se pudo guardar la preferencia.',
    );
    if (!saved) this.view = previous;
  }

  async setChatSound(jid: string, sound: SoundChoice | null): Promise<void> {
    if (!this.view) return;
    if (!this.native) {
      const chatSounds = { ...this.view.details.chatSounds };
      if (sound) chatSounds[jid] = sound;
      else delete chatSounds[jid];
      this.view = { ...this.view, details: { ...this.view.details, chatSounds } };
      return;
    }
    await this.#apply(() => setChatNotificationSound(jid, sound), 'No se pudo guardar el sonido.');
  }

  async preview(sound: SoundChoice, kind: NotificationKind): Promise<void> {
    if (!this.native) return;
    this.error = '';
    await previewNotificationSound(sound, kind).catch(() => {
      this.error = 'No se pudo reproducir el sonido.';
    });
  }

  /** Importa un archivo y devuelve su elección, o `null` si se cancela. */
  async pickFile(): Promise<SoundChoice | null> {
    if (!this.native) return null;
    const known = new Set(this.view?.details.custom.map((c) => c.id));
    const next = await this.#apply(importNotificationSound, 'No se pudo añadir el sonido.');
    const added = next?.details.custom.find((c) => !known.has(c.id));
    return added ? `custom:${added.id}` : null;
  }

  async removeSound(id: string): Promise<void> {
    await this.#apply(() => removeNotificationSound(id), 'No se pudo quitar el sonido.');
  }
}

export const detailsStore = new DetailsStore();
