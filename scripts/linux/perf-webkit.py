#!/usr/bin/env python3
"""Mide en WebKitGTK real los fotogramas al desplazar la conversación de demo,
con y sin las reglas de Linux. Uso: python3 scripts/linux/perf-webkit.py dist salida [dist-anterior]
Arranca weston sin pantalla (backend headless) en una sesión Wayland privada; no usa X11.
Sin GPU las cifras comparan entre sí, no son las del equipo real."""

import functools
import http.server
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time

SOCKET = "kiub"
MEASURE = """
(async () => {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  document.querySelector('.chat-row')?.click();
  await wait(1500);
  const box = [...document.querySelectorAll('#conversation-slot *')]
    .find((e) => e.scrollHeight > e.clientHeight + 100 && getComputedStyle(e).overflowY !== 'visible');
  const times = [];
  let last = performance.now();
  for (let i = 0; i < 120; i++) {
    await new Promise((done) => requestAnimationFrame(done));
    if (box) box.scrollTop = (i % 40) * 20;
    const now = performance.now();
    times.push(now - last);
    last = now;
  }
  times.sort((a, b) => a - b);
  document.title = 'RESULT ' + JSON.stringify({
    scrolled: Boolean(box), medianMs: times[60], p95Ms: times[114],
  });
})();
"""


def start_weston(runtime):
    """Arranca weston sin pantalla; devuelve el proceso o falla mostrando su registro."""
    weston = shutil.which("weston")
    if not weston:
        raise SystemExit("Falta weston: instala el paquete weston.")
    socket = os.path.join(runtime, SOCKET)
    log_path = os.path.join(runtime, "weston.log")
    for backend in ("headless-backend.so", "headless"):
        for path in (socket, f"{socket}.lock"):
            try:
                os.unlink(path)
            except FileNotFoundError:
                pass
        with open(log_path, "w") as log:
            process = subprocess.Popen(
                [
                    weston, "--no-config", f"--backend={backend}", f"--socket={SOCKET}",
                    "--width=1280", "--height=900", "--idle-time=0",
                ],
                stdout=log, stderr=subprocess.STDOUT,
            )
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if os.path.exists(socket) and stat.S_ISSOCK(os.stat(socket).st_mode):
                return process
            if process.poll() is not None:
                break
            time.sleep(0.1)
        stop_weston(process)
    with open(log_path, errors="replace") as log:
        print(log.read()[-4000:], file=sys.stderr)
    raise SystemExit("weston sin pantalla no arrancó")


def stop_weston(process):
    if process.poll() is not None:
        process.wait()
        return
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def serve(directory):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=directory)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def run(theme, linux, source, label, out, Gtk, WebKit2, GLib):
    content = WebKit2.UserContentManager()
    classes = "document.documentElement.classList.add('platform-linux');" if linux else ""
    content.add_script(WebKit2.UserScript.new(
        f"localStorage.setItem('theme','{theme}');"
        f"addEventListener('DOMContentLoaded',()=>{{{classes}}});",
        WebKit2.UserContentInjectedFrames.TOP_FRAME,
        WebKit2.UserScriptInjectionTime.START, None, None))
    view = WebKit2.WebView.new_with_user_content_manager(content)
    window = Gtk.Window()
    window.set_default_size(1200, 800)
    window.add(view)
    window.show_all()
    loop = GLib.MainLoop()
    result = {}

    def loaded(_view, event):
        if event == WebKit2.LoadEvent.FINISHED:
            view.run_javascript(MEASURE, None, None, None)

    def titled(_view, _spec):
        title = view.get_title() or ""
        if title.startswith("RESULT "):
            result.update(json.loads(title[7:]))
            view.get_snapshot(WebKit2.SnapshotRegion.VISIBLE, WebKit2.SnapshotOptions.NONE, None, saved, None)

    def saved(_view, task, _data):
        name = f"{out}/{theme}-{label}.png"
        view.get_snapshot_finish(task).write_to_png(name)
        loop.quit()

    view.connect("load-changed", loaded)
    view.connect("notify::title", titled)
    view.load_uri(f"http://127.0.0.1:{source.server_port}/")
    GLib.timeout_add_seconds(60, loop.quit)
    loop.run()
    window.destroy()
    return result


def main():
    if len(sys.argv) not in (3, 4):
        raise SystemExit("Uso: perf-webkit.py dist salida [dist-anterior]")
    dist, out = sys.argv[1], sys.argv[2]
    previous = sys.argv[3] if len(sys.argv) > 3 else None
    os.makedirs(out, exist_ok=True)
    runtime = tempfile.mkdtemp(prefix="kiub-perf-")
    os.chmod(runtime, 0o700)
    os.environ["XDG_RUNTIME_DIR"] = runtime
    os.environ["WAYLAND_DISPLAY"] = SOCKET
    os.environ["GDK_BACKEND"] = "wayland"
    os.environ.pop("DISPLAY", None)
    os.environ.pop("WAYLAND_SOCKET", None)
    os.environ.setdefault("LIBGL_ALWAYS_SOFTWARE", "1")
    os.environ.setdefault("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
    os.environ.setdefault("WEBKIT_DISABLE_COMPOSITING_MODE", "1")
    weston = start_weston(runtime)
    try:
        # El entorno Wayland queda listo antes de cargar GTK y WebKit.
        import gi
        gi.require_version("Gtk", "3.0")
        gi.require_version("WebKit2", "4.1")
        from gi.repository import GLib, Gtk, WebKit2  # noqa: E402
        server = serve(dist)
        old_server = serve(previous) if previous else None
        for name in ["light", "dark", "oled", "macos"]:
            cases = [("sin-reglas-linux", False, server), ("rama", True, server)]
            if old_server:
                cases.insert(1, ("commit-anterior", True, old_server))
            for label, linux, source in cases:
                print(name, label, json.dumps(run(name, linux, source, label, out, Gtk, WebKit2, GLib)), flush=True)
    finally:
        stop_weston(weston)
        shutil.rmtree(runtime, ignore_errors=True)


if __name__ == "__main__":
    main()
