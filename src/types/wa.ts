/** Connection states emitted by the sidecar protocol. */
export type WaState = 'starting' | 'unpaired' | 'pairing' | 'connecting' | 'connected' | 'disconnected' | 'logged_out';
export interface WaStateEvent { state: WaState; reconnecting?: boolean }
export interface WaQrEvent { png: string; expires_in: number }
export interface WaPairCodeEvent { code: string }
