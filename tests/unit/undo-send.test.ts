/** D1–D8 de «Deshacer envío» sobre el controlador real; cada escenario en su proceso. */
import { expect, test } from 'bun:test';

const scenarios = [
  'd1-pendiente', 'd2-deshacer-con-mencion-cita-y-enlace', 'envio-completo-menciones-cita-enlace',
  'd2-texto-nuevo-durante-la-espera', 'texto-nuevo-se-queda-al-enviar', 'd3-apagado-como-hoy',
  'd3-diez-y-veinte-segundos', 'd4-dos-seguidos', 'd4-archivo-reenvio-y-nota', 'd4-otro-chat-no-libera',
  'd5-cambiar-de-chat-y-volver', 'd5-bloquear-a-mano', 'd5-bloqueo-desde-rust', 'd5-sin-conexion',
  'd6-caida-sin-aviso', 'd6-cerrar-la-app', 'd6-se-borra-solo-al-entregar', 'd7-cambio-de-cuenta',
  'd7-nunca-dos-veces', 'borde-deshacer-al-vencer', 'borde-reloj-atrasado',
  'd8-reintentar-y-reaccionar-sin-espera', 'd8-reintentar-libera-el-retenido',
];

for (const name of scenarios) {
  test(`deshacer envío: ${name}`, () => {
    const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/undo-send-scenarios.ts', name], {
      cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 15_000,
    });
    expect(result.stderr.toString()).toBe('');
    expect(result.stdout.toString()).toContain(`ok ${name}`);
  }, 20_000);
}
