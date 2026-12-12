// Ties the dots to the page: which two arrangements the scroll offset sits between, and the line of
// each headline that changes with them.
import { openDots } from "./dots.js";

const clamp = (v) => Math.min(1, Math.max(0, v));
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

export async function mountStory({ canvas, base, hero, works, board }) {
  const dots = await openDots(canvas, base, { small: innerWidth < 760 });
  if (!dots) return null;
  let frame = 0, opened = still ? 1 : 0;
  for (const el of document.querySelectorAll("[data-dots]")) el.textContent = dots.N.toLocaleString("en-GB");
  const stops = works.map((el) => ({
    el, stage: el.querySelector(".stage"), n: Number(el.dataset.n), many: el.dataset.many, one: el.dataset.one,
    times: el.querySelector(".times"), words: [el.querySelector(".times").dataset.many, el.querySelector(".times").dataset.one],
  }));

  const box = (el) => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; };
  const tissue = (el) => { const [x, y, w, h] = box(el), H = w / dots.aspect; return [x, y + (h - H) / 2, w, H]; };
  const wide = (b) => [b[0], b[1] - b[3] * 0.17, b[2] * 1.34, b[3] * 1.34];      // the single slice runs off the page
  const at = (s, kind) => ({ kind, n: s.n, box: kind === "tissue" || kind === "slide" ? wide(tissue(s.stage)) : box(s.stage) });

  // how far through a work the page is: 0 as its copies are complete, 1 when they've become one
  const through = (s) => { const b = s.el.getBoundingClientRect(), room = b.height - innerHeight; return clamp((-b.top / room - 0.16) / 0.58); };
  // how far the next section has come up the screen
  const arriving = (el) => clamp((innerHeight * 0.96 - el.getBoundingClientRect().top) / (innerHeight * 0.96));

  function scene() {
    const last = stops.length - 1;
    const b = arriving(board.el);
    if (b > 0) return { from: at(stops[last], stops[last].one), to: { kind: "days", box: box(board.anchor()) }, t: clamp(b * 1.25), fade: 1 - clamp((b - 0.86) / 0.12), i: last, k: 1, board: clamp((b - 0.8) / 0.16) };
    for (let i = last; i >= 0; i--) {
      const s = stops[i], a = arriving(s.el);
      if (a <= 0) continue;
      if (a < 1) return { from: i ? at(stops[i - 1], stops[i - 1].one) : { kind: "tissue", box: tissue(hero) }, to: at(s, s.many), t: a, fade: 1, i, k: 0, board: 0 };
      const k = through(s);
      return { from: at(s, s.many), to: at(s, s.one), folding: true, t: k, fade: 1, i, k, board: 0 };
    }
    const h = tissue(hero);
    return { from: { kind: "tissue", box: h }, to: { kind: "tissue", box: h }, t: 0, fade: opened, i: -1, k: 0, board: 0 };
  }

  function say(s, k) {
    const done = k >= 0.55, v = s.words[done ? 1 : 0];
    if (s.times.textContent !== v) { s.times.textContent = v; s.times.classList.toggle("once", done); }
  }

  function draw() {
    frame = 0;
    const s = scene();
    if (still) s.t = s.t < 0.5 ? 0 : 1;
    dots.draw(s);
    stops.forEach((w, i) => say(w, i < s.i ? 1 : i > s.i ? 0 : s.k));
    board.el.style.setProperty("--board", still ? 1 : s.board);
  }
  const wake = () => { if (!frame) frame = requestAnimationFrame(draw); };

  const size = () => { dots.size(); board.place?.(dots); wake(); };
  addEventListener("scroll", wake, { passive: true });
  new ResizeObserver(size).observe(canvas);
  board.ready.then(() => { board.place(dots); wake(); }, () => {});
  size();
  dots.loadOutlines().then(wake, (e) => console.warn(e.message));
  if (!still) {
    const t0 = performance.now();
    const open = (now) => { opened = clamp((now - t0) / 900); wake(); if (opened < 1) requestAnimationFrame(open); };
    requestAnimationFrame(open);
  }
  return dots;
}
