// RUTA FINAL: tests/unit/location-parse.test.ts
// Al colocar: copiar sin el sufijo .txt. Contrato en .pipeline/logs/v160-t3g-pruebas.md
import { describe, expect, test } from 'bun:test';
import { parseLocation } from '../../src/scripts/location-parse';

const ok = (latitude: number, longitude: number) => expect.objectContaining({ ok: true, latitude, longitude });

describe('ubicación pegada', () => {
  test('coordenadas y enlaces conocidos, sin usar la red', () => {
    const fetch = globalThis.fetch;
    globalThis.fetch = (() => { throw new Error('no debe pedir nada'); }) as unknown as typeof fetch;
    try {
      for (const input of [
        '19.4326, -99.1332',
        '19.4326 -99.1332',
        'geo:19.4326,-99.1332',
        'https://www.google.com/maps?q=19.4326,-99.1332',
        'https://www.google.com/maps/search/?api=1&query=19.4326%2C-99.1332',
        'https://www.google.com/maps/@19.4326,-99.1332,17z',
        'https://maps.apple.com/?ll=19.4326,-99.1332',
        'https://www.openstreetmap.org/?mlat=19.4326&mlon=-99.1332#map=16/1/1',
        'https://www.openstreetmap.org/#map=16/19.4326/-99.1332',
      ]) expect(parseLocation(input)).toEqual(ok(19.4326, -99.1332));
    } finally { globalThis.fetch = fetch; }
  });
  test('manda el punto marcado, no el centro del mapa', () => {
    expect(parseLocation('https://www.google.com/maps/place/X/@1,2,17z/data=!4m2!3d19.4326!4d-99.1332')).toEqual(ok(19.4326, -99.1332));
  });
  test('enlaces cortos, rango y sitios ajenos', () => {
    for (const short of ['https://maps.app.goo.gl/abc', 'https://goo.gl/maps/abc']) expect(parseLocation(short)).toEqual({ ok: false, reason: 'short_link' });
    for (const far of ['91, 0', '0, 180.5', 'geo:-90.01,0']) expect(parseLocation(far)).toEqual({ ok: false, reason: 'out_of_range' });
    for (const bad of ['', 'hola', '19.4326', 'NaN, 1', 'javascript:alert(1)', 'https://google.com.evil.test/maps?q=1,2', 'https://evil.test/?q=1,2', '1,2 y algo más', `https://www.google.com/maps?q=1,2&x=${'a'.repeat(5000)}`]) {
      expect(parseLocation(bad)).toEqual({ ok: false, reason: 'not_found' });
    }
  });
});
