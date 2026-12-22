import { subscribeMediaMeasures } from './conversation-media-size';

let version = $state(0);

subscribeMediaMeasures(() => {
  version += 1;
});

/** Versión reactiva de la caché de medidas; leerla dentro de `$derived`. */
export function mediaMeasureVersion(): number {
  return version;
}
