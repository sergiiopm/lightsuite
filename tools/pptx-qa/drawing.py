"""DOM against canvas for one slide, as a ratio. `python drawing.py slide.html...`

The same slide drawn by us (`qa.py look` leaves it in `.work/look/*/html`) is put on
the page and one of its shapes dragged for 60 frames: as HTML and SVG, and as a
canvas that redraws paths, pictures and already broken lines of text. The canvas
gets its line breaks for free, so it is favoured. Main-thread time, medians of
alternating runs; only the ratio means something.
"""

import statistics
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

PREPARE = """() => {
  const s = document.querySelector('section'), box = s.getBoundingClientRect(), ops = [];
  for (const p of s.querySelectorAll('svg path')) {
    if (p.closest('defs')) continue;
    const m = p.getScreenCTM(), c = getComputedStyle(p);
    ops.push({t: 'path', m: [m.a, m.b, m.c, m.d, m.e, m.f], d: new Path2D(p.getAttribute('d')),
              fill: c.fill, stroke: c.stroke, w: parseFloat(c.strokeWidth)});
  }
  const walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT);
  for (let n; n = walk.nextNode();) {
    if (n.parentElement.closest('svg') || !n.data.trim()) continue;
    const r = document.createRange(), c = getComputedStyle(n.parentElement);
    let from = 0, top = null;
    const flush = to => { r.setStart(n, from); r.setEnd(n, to); const b = r.getBoundingClientRect();
      ops.push({t: 'text', s: n.data.slice(from, to), x: b.x, y: b.bottom - b.height * .25, font: `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`, fill: c.color}); };
    for (let i = 0; i < n.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); const y = r.getBoundingClientRect().top;
      if (top !== null && Math.abs(y - top) > 3) { flush(i); from = i; } top = y; }
    flush(n.length);
  }
  window.ops = ops; window.html = s.innerHTML; window.size = [box.width, box.height];
}"""
DOM = """() => new Promise(done => {
  const s = document.createElement('section'); s.style.cssText = `width:${size[0]}px;height:${size[1]}px`;
  document.body.replaceChildren(s); s.innerHTML = html;
  const shapes = s.querySelectorAll('.s'), e = shapes[shapes.length - 1]; let i = 0;
  const step = () => { if (i++ == FRAMES) return done(); if (i > 1) e.style.left = 100 + i + 'px'; requestAnimationFrame(step); };
  requestAnimationFrame(step); })"""
CANVAS = """() => new Promise(done => {
  const c = document.createElement('canvas'); [c.width, c.height] = size; document.body.replaceChildren(c);
  const g = c.getContext('2d'); let i = 0;
  const step = () => { if (i++ == FRAMES) return done();
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, ...size);
    for (const o of ops) {
      if (o.t == 'path') { g.setTransform(...o.m); if (o.fill != 'none') { g.fillStyle = o.fill; g.fill(o.d); }
        if (o.stroke != 'none') { g.strokeStyle = o.stroke; g.lineWidth = o.w; g.stroke(o.d); } }
      else { g.setTransform(1, 0, 0, 1, 0, 0); g.font = o.font; g.fillStyle = o.fill; g.fillText(o.s, o.x + i, o.y); } }
    requestAnimationFrame(step); };
  requestAnimationFrame(step); })"""


def main():
    with sync_playwright() as play:
        browser = play.chromium.launch(channel="msedge", headless=True)
        for f in sys.argv[1:]:
            page = browser.new_page(viewport={"width": 1280, "height": 720})
            page.goto(Path(f).resolve().as_uri())
            page.evaluate(PREPARE)
            cdp = page.context.new_cdp_session(page)
            cdp.send("Performance.enable")
            task = lambda: next(m["value"] for m in cdp.send("Performance.getMetrics")["metrics"] if m["name"] == "TaskDuration") * 1000
            cost = {}
            for _ in range(7):
                for name, code in (("DOM", DOM), ("canvas", CANVAS)):
                    for frames in (1, 61):
                        before = task()
                        page.evaluate(code.replace("FRAMES", str(frames)))
                        cost.setdefault((name, frames), []).append(task() - before)
            m = {k: statistics.median(v) for k, v in cost.items()}
            put = m["DOM", 1] / m["canvas", 1]
            drag = (m["DOM", 61] - m["DOM", 1]) / max(m["canvas", 61] - m["canvas", 1], 0.01)
            print(f"{Path(f).parent.parent.name}/{Path(f).name}: DOM costs {put:.1f}x canvas to put the slide, {drag:.2f}x per dragged frame"
                  f"  (raw ms {', '.join(f'{k[0]}/{k[1]} {v:.0f}' for k, v in m.items())})")
            page.close()
        browser.close()


if __name__ == "__main__":
    main()
