import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../lib/platform';
import { shellReady } from './data-state';
import {
  waCallReject,
  waCallsChat,
  waCallsList,
  waCommunitiesList,
  waCommunitiesLocal,
  waMediaOpen,
  waMessageThumb,
  waOpenOfficialCall,
  waProfileGet,
  waProfileQr,
  waProfileQrRevoke,
  waProfileSetAbout,
  waProfileSetName,
  waStatusesList,
  waStatusPostText,
  waStatusReply,
  waStatusSeen,
} from '../lib/tauri/wa';
import type {
  LocalCommunities,
  WaCall,
  WaCallEnded,
  WaCallLog,
  WaCommunity,
  WaIncomingCall,
  WaProfile,
  WaStatusGroup,
  WaStatusPost,
  WaStatusReply,
} from '../types/wa';
import { demoQrDataUrl, type ProfileField } from './profile-logic';

const EMPTY_PROFILE: WaProfile = { name: '', about: '', phone_formatted: '', avatar: null };

let demoProfile: WaProfile | null = null;
let demoQrSeed = 7;

function parseProfile(raw: unknown): WaProfile {
  if (typeof raw !== 'string') return { ...EMPTY_PROFILE };
  try {
    const parsed = JSON.parse(raw) as Partial<WaProfile>;
    return {
      name: typeof parsed.name === 'string' ? parsed.name : '',
      about: typeof parsed.about === 'string' ? parsed.about : '',
      phone_formatted: typeof parsed.phone_formatted === 'string' ? parsed.phone_formatted : '',
      avatar: typeof parsed.avatar === 'string' ? parsed.avatar : null,
    };
  } catch {
    return { ...EMPTY_PROFILE };
  }
}

async function demoProfileFixture(): Promise<WaProfile> {
  if (demoProfile) return { ...demoProfile };
  const mod = await import('../../tests/fixtures/f5-profile.json?raw');
  demoProfile = parseProfile((mod as { default?: unknown }).default ?? mod);
  return { ...demoProfile };
}

/** Perfil propio; en demo usa un fixture local y en nativo el wrapper real. */
export async function loadProfile(force = false): Promise<WaProfile> {
  if (!isTauriRuntime()) {
    if (force) demoProfile = null;
    return demoProfileFixture();
  }
  return waProfileGet();
}

/** Guarda un campo del perfil; false si el usuario cancela la confirmación nativa. */
export async function saveProfileField(field: ProfileField, value: string): Promise<boolean> {
  if (!isTauriRuntime()) {
    const current = await demoProfileFixture();
    demoProfile = field === 'name' ? { ...current, name: value } : { ...current, about: value };
    return true;
  }
  const result = field === 'name' ? await waProfileSetName(value) : await waProfileSetAbout(value);
  return result !== null;
}

export async function loadProfileQr(revoke = false): Promise<string> {
  if (!isTauriRuntime()) {
    if (revoke) demoQrSeed += 1;
    return demoQrDataUrl(demoQrSeed);
  }
  const result = revoke ? await waProfileQrRevoke() : await waProfileQr();
  if (!result) throw new Error('cancelled');
  return result.png;
}

/** Escucha actualizaciones de perfil; devuelve la función para desuscribirse. */
export function onProfileUpdate(callback: () => void): () => void {
  if (!isTauriRuntime()) return () => {};
  let active = true;
  let unlisten: UnlistenFn | undefined;
  void listen('wa://profile-update', () => callback())
    .then((fn) => {
      if (active) unlisten = fn;
      else fn();
    })
    .catch(() => {});
  return () => {
    active = false;
    unlisten?.();
  };
}

/** Ejecuta la carga cada vez que el shell pasa a desbloqueado con datos visibles. */
export function whenShellReady(load: () => void): () => void {
  if (!isTauriRuntime()) {
    load();
    return () => {};
  }
  const ready = (): boolean => {
    const data = document.documentElement.dataset;
    return shellReady(data.locked, data.waState);
  };
  let wasReady = ready();
  if (wasReady) load();
  const onReady = (): void => {
    const next = ready();
    if (next && !wasReady) load();
    wasReady = next;
  };
  window.addEventListener('shell-lock-changed', onReady);
  window.addEventListener('wa-state-change', onReady);
  return () => {
    window.removeEventListener('shell-lock-changed', onReady);
    window.removeEventListener('wa-state-change', onReady);
  };
}

let demoCalls: WaCall[] | null = null;

async function demoCallsFixture(): Promise<WaCall[]> {
  if (demoCalls) return [...demoCalls];
  const mod = await import('../../tests/fixtures/f5-calls.json?raw');
  const raw = (mod as { default?: unknown }).default ?? mod;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    demoCalls = Array.isArray(parsed) ? (parsed as WaCall[]) : [];
  } catch {
    demoCalls = [];
  }
  return [...demoCalls];
}

/** Historial de llamadas; una página del sidecar o fixture local en demo. */
export async function loadCalls(force = false): Promise<WaCall[]> {
  if (!isTauriRuntime()) {
    if (force) demoCalls = null;
    return demoCallsFixture();
  }
  return waCallsList({ before: null, limit: 100 });
}

/** Llamadas de una conversación; fixture local en demo. */
export async function loadChatCalls(jid: string): Promise<WaCall[]> {
  if (!isTauriRuntime()) return (await demoCallsFixture()).filter((call) => call.chat_jid === jid);
  return waCallsChat(jid);
}

/** Abre WhatsApp oficial para llamar; false si se cancela la confirmación. */
export async function openOfficialCall(): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  return waOpenOfficialCall();
}

export async function rejectCall(callId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await waCallReject(callId);
}

function listenCall<T>(event: string, callback: (payload: T) => void): () => void {
  if (!isTauriRuntime()) return () => {};
  let active = true;
  let unlisten: UnlistenFn | undefined;
  void listen<T>(event, ({ payload }) => {
    if (payload && typeof (payload as { chat_jid?: unknown }).chat_jid === 'string') {
      callback(payload);
    }
  })
    .then((fn) => {
      if (active) unlisten = fn;
      else fn();
    })
    .catch(() => {});
  return () => {
    active = false;
    unlisten?.();
  };
}

/** Avisos de llamada entrante. */
export const onIncomingCall = (callback: (call: WaIncomingCall) => void): (() => void) =>
  listenCall('wa://call-incoming', callback);
/** La llamada dejó de sonar. */
export const onCallEnded = (callback: (call: WaCallEnded) => void): (() => void) =>
  listenCall('wa://call-ended', callback);
/** Cambió el registro de llamadas de un chat. */
export const onCallLog = (callback: (change: WaCallLog) => void): (() => void) =>
  listenCall('wa://call-log', callback);

let demoStatuses: WaStatusGroup[] | null = null;

async function demoStatusesFixture(): Promise<WaStatusGroup[]> {
  if (demoStatuses) return structuredClone(demoStatuses);
  const mod = await import('../../tests/fixtures/f5-statuses.json?raw');
  const raw = (mod as { default?: unknown }).default ?? mod;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    demoStatuses = Array.isArray(parsed) ? (parsed as WaStatusGroup[]) : [];
  } catch {
    demoStatuses = [];
  }
  return structuredClone(demoStatuses);
}

/** Estados de las últimas 24 h; fixture local en demo. */
export async function loadStatuses(force = false): Promise<WaStatusGroup[]> {
  if (!isTauriRuntime()) {
    if (force) demoStatuses = null;
    return demoStatusesFixture();
  }
  return waStatusesList();
}

export async function markStatusSeen(jid: string, id: string): Promise<void> {
  if (!isTauriRuntime()) {
    if (!demoStatuses) await demoStatusesFixture();
    const group = demoStatuses?.find((entry) => entry.jid === jid);
    const item = group?.items.find((entry) => entry.id === id);
    if (item) item.viewed = true;
    return;
  }
  await waStatusSeen(jid, id);
}

export async function replyStatus(params: WaStatusReply): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  await waStatusReply(params);
  return true;
}

/** Publica texto; false si se cancela la confirmación nativa. */
export async function postTextStatus(params: WaStatusPost): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  const result = await waStatusPostText(params);
  return result !== null;
}

export interface StatusMediaRequest {
  thumb: Promise<string | null>;
  source: Promise<string | null>;
}

/** Pide miniatura y archivo original en paralelo; cada uno resuelve null si falla. */
export function requestStatusMedia(jid: string, id: string): StatusMediaRequest {
  if (!isTauriRuntime()) {
    return { thumb: Promise.resolve(null), source: Promise.resolve(null) };
  }
  const thumb = waMessageThumb(jid, id)
    .then((result) => (typeof result?.png === 'string' && result.png ? result.png : null))
    .catch(() => null);
  const source = waMediaOpen(jid, id)
    .then((result) => (typeof result?.url === 'string' && result.url ? result.url : null))
    .catch(() => null);
  return { thumb, source };
}

/** Escucha cambios de estados; devuelve la función para desuscribirse. */
export function onStatusUpdate(callback: () => void): () => void {
  if (!isTauriRuntime()) return () => {};
  let active = true;
  let unlisten: UnlistenFn | undefined;
  void listen('wa://status-update', () => callback())
    .then((fn) => {
      if (active) unlisten = fn;
      else fn();
    })
    .catch(() => {});
  return () => {
    active = false;
    unlisten?.();
  };
}

let demoCommunities: WaCommunity[] | null = null;

async function demoCommunitiesFixture(): Promise<WaCommunity[]> {
  if (demoCommunities) return structuredClone(demoCommunities);
  const mod = await import('../../tests/fixtures/f5-communities.json?raw');
  const raw = (mod as { default?: unknown }).default ?? mod;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    demoCommunities = Array.isArray(parsed) ? (parsed as WaCommunity[]) : [];
  } catch {
    demoCommunities = [];
  }
  return structuredClone(demoCommunities);
}

/** Comunidades y sus grupos; fixture local en demo. */
export async function loadCommunities(force = false): Promise<WaCommunity[]> {
  if (!isTauriRuntime()) {
    if (force) demoCommunities = null;
    return demoCommunitiesFixture();
  }
  return waCommunitiesList();
}

/** Árbol guardado (sin red): recuentos y foto desconocidos. */
export async function loadCommunitiesLocal(): Promise<LocalCommunities> {
  if (!isTauriRuntime()) {
    const list = await demoCommunitiesFixture();
    return {
      partial: true,
      communities: list.map((community) => ({
        ...community, avatar_available: null, member_count: null,
      })),
    };
  }
  return waCommunitiesLocal();
}
