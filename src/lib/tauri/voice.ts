import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Message } from '../../types/wa';
import type { VoiceStatus } from '../../types/voice';

/** Captura y envío nativos; el chat se fija al iniciar y no se exponen rutas. */
export const waVoiceStart = (chatJid: string): Promise<VoiceStatus> => invoke('wa_voice_start', { chatJid });
export const waVoicePause = (): Promise<VoiceStatus> => invoke('wa_voice_pause');
export const waVoiceResume = (): Promise<VoiceStatus> => invoke('wa_voice_resume');
export const waVoiceCancel = (): Promise<VoiceStatus> => invoke('wa_voice_cancel');
export const waVoiceStatus = (): Promise<VoiceStatus> => invoke('wa_voice_status');
export const waVoiceSend = (clientId: string, replyTo: string | null): Promise<{ message: Message }> =>
  invoke('wa_voice_send', { clientId, replyTo });
/** El llamador debe liberar el listener al desmontar la vista. */
export const listenVoice = (callback: (status: VoiceStatus) => void): Promise<UnlistenFn> =>
  listen<VoiceStatus>('wa://voice', (event) => callback(event.payload));
