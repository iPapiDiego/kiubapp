/** Estado del único grabador nativo de notas de voz. */
export type VoiceState = 'idle' | 'recording' | 'paused' | 'sending';
export type VoiceError = 'mic_denied' | 'mic_missing' | 'limit' | 'failed';
export interface VoiceStatus {
  state: VoiceState;
  elapsed_ms: number;
  level: number;
  error?: VoiceError;
}
