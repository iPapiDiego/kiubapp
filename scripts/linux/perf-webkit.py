#!/usr/bin/env python3
"""Mide en WebKitGTK real los fotogramas al desplazar la conversación de demo,
con y sin las reglas de Linux. Uso: xvfb-run python3 perf-webkit.py dist salida [dist-anterior]
Con Xvfb no hay GPU: las cifras comparan entre sí, no son las del equipo real."""

import functools
import http.server
import json
import sys
import threading

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import GLib, Gtk, WebKit2  # noqa: E402

dist, out = sys.argv[1], sys.argv[2]
previous = sys.argv[3] if len(sys.argv) > 3 else None


def serve(directory):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=directory)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


server = serve(dist)
old_server = serve(previous) if previous else None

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


def run(theme, linux, source, label):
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


for name in ["light", "dark", "oled", "macos"]:
    cases = [("sin-reglas-linux", False, server), ("rama", True, server)]
    if old_server:
        cases.insert(1, ("commit-anterior", True, old_server))
    for label, linux, source in cases:
        print(name, label, json.dumps(run(name, linux, source, label)), flush=True)
