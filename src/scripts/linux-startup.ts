/** Linux: vigía de arranque, aviso de modo seguro y señal para la prueba de pintado de CI. */
import { confirmStartup } from '../lib/tauri/graphics';

/** Tiempo que la interfaz tiene que seguir viva tras pintarse. */
export const CONFIRM_AFTER_MS = 6000;

const SAFE_TEXT = {
  manual: 'Modo seguro: barra del sistema, ventana opaca y aceleración reducida.',
  auto: 'El arranque anterior no terminó bien: abierta en modo seguro (barra del sistema, ventana opaca y aceleración reducida). Sal y vuelve a abrir para probar lo normal.',
};

function confirmWhenPainted(): void {
  // Dos fotogramas seguidos: el primero ya se entregó.
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      window.setTimeout(() => void confirmStartup().catch(() => {}), CONFIRM_AFTER_MS);
    });
  });
}

function showNotice(text: string): void {
  const notice = document.createElement('div');
  notice.id = 'linux-safe-notice';
  notice.setAttribute('role', 'status');
  const message = document.createElement('p');
  message.textContent = text;
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Entendido';
  close.addEventListener('click', () => notice.remove());
  notice.append(message, close);
  document.body.append(notice);
}

/**
 * Fondo liso y, más tarde, un cambio pequeño: si el motor solo entrega la zona dañada, el
 * resto de la captura deja de ser de ese color (scripts/linux/paint-test.sh).
 */
function paintTest(): void {
  const sheet = document.createElement('div');
  sheet.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#00c853';
  const mark = document.createElement('div');
  mark.style.cssText = 'position:absolute;left:40px;top:40px;width:120px;height:40px;background:#00c853';
  sheet.append(mark);
  document.body.append(sheet);
  window.setInterval(() => {
    mark.style.background = mark.style.background.includes('0, 0, 0') ? '#00c853' : '#000000';
  }, 1500);
}

function start(): void {
  const graphics = window.__KIUB_GRAPHICS__;
  if (!graphics) return;
  confirmWhenPainted();
  if (graphics.safeMode) showNotice(SAFE_TEXT[graphics.safeMode]);
  if (graphics.paintTest) window.setTimeout(paintTest, 4000);
}

start();
