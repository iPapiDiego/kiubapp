import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  toggleNotificationPreference,
} from '../../src/scripts/notification-settings';

describe('preferencias de notificaciones', () => {
  test('por defecto son privadas: desactivadas, sin nombre ni texto y con sonido', () => {
    expect(DEFAULT_NOTIFICATION_PREFERENCES).toEqual({
      enabled: false,
      showContent: false,
      sound: true,
    });
  });

  test('cada interruptor cambia solo su preferencia', () => {
    const enabled = toggleNotificationPreference(
      DEFAULT_NOTIFICATION_PREFERENCES,
      'enabled',
      true,
    );
    expect(enabled).toEqual({ enabled: true, showContent: false, sound: true });
    expect(DEFAULT_NOTIFICATION_PREFERENCES.enabled).toBe(false);
    const content = toggleNotificationPreference(enabled, 'showContent', true);
    expect(content).toEqual({ enabled: true, showContent: true, sound: true });
    const silent = toggleNotificationPreference(content, 'sound', false);
    expect(silent).toEqual({ enabled: true, showContent: true, sound: false });
  });
});
