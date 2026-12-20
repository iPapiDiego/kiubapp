import { describe, expect, test } from 'bun:test';
import * as tauriApi from '../../src/lib/tauri';

describe('wrappers IPC de Tauri', () => {
  test('exporta wrappers tipados para comandos de app y WhatsApp', () => {
    expect(typeof tauriApi.getAppInfo).toBe('function');
    expect(typeof tauriApi.clearAppCache).toBe('function');
    expect(typeof tauriApi.getWhatsAppConfig).toBe('function');
    expect(typeof tauriApi.isAllowedWhatsAppUrl).toBe('function');
  });
});
