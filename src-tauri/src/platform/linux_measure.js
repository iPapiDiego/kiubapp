// Panel de medida (KIUB_MEDIR=1). Solo cuenta: no lee texto, nombres ni identificadores.
(() => {
  if (window.__kiubMedir) return;
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483647;pointer-events:none;'
    + 'padding:4px 8px;border-radius:8px;background:#000c;color:#fff;font:12px sans-serif';
  document.documentElement.append(panel);
  const say = (text) => { panel.textContent = 'Medida: ' + text; };
  let data = null, box = null, position = 0, last = 0, saved = 0;
  const visible = (selector) => [...document.querySelectorAll(selector)]
    .filter((el) => el.getClientRects().length);
  const sample = () => {
    if (!data) return;
    const inChat = data.container === 2;
    const rows = inChat ? visible('[role="log"] .shrink-0.pb-\\[4px\\]') : visible('.chat-row');
    data.rows.push(rows.length);
    data.images.push(box ? box.getElementsByTagName('img').length : 0);
    data.nodes.push(document.getElementsByTagName('*').length);
  };
  const frame = (now) => {
    if (!data) return;
    if (last) data.raf_ms.push(now - last);
    last = now;
    if (box && box.scrollTop !== position) { position = box.scrollTop; data.changes_ms.push(now); }
    requestAnimationFrame(frame);
  };
  document.addEventListener('scroll', (event) => {
    if (!data || !(event.target instanceof Element) || event.target === box) return;
    box = event.target;
    position = box.scrollTop;
    data.container = box.getAttribute('role') === 'log' ? 2 : box.querySelector('.chat-row') ? 1 : 0;
  }, true);
  window.addEventListener('wheel', (event) => {
    if (!data) return;
    const current = data;
    current.wheels += 1;
    setTimeout(() => { if (event.defaultPrevented) current.wheels_animated += 1; }, 0);
  }, { capture: true, passive: true });
  let timer = 0;
  window.__kiubMedir = {
    start() {
      data = { raf_ms: [], changes_ms: [], wheels: 0, wheels_animated: 0, container: 0, rows: [], images: [], nodes: [] };
      box = null; last = 0;
      say('midiendo, siga desplazando…');
      requestAnimationFrame(frame);
      timer = setInterval(sample, 500);
    },
    stop() {
      const done = data;
      data = null;
      clearInterval(timer);
      saved += 1;
      say('guardada ' + saved + '. Desplace otra vez para medir de nuevo.');
      return JSON.stringify(done);
    },
  };
  say('desplácese 10 s para medir');
})();
