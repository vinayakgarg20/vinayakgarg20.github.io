// Ties the dots to the page: which two arrangements the scroll offset sits between, and the line of
// each headline that changes with them.
import { openDots } from "./dots.js";

const clamp = (v) => Math.min(1, Math.max(0, v));
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const ease = (v) => v * v * (3 - 2 * v);

// When the reader stops on a work, the dots play it out in two labelled halves: the usual way, then
// mine. The loop owns the picture while it plays, so it never animates a frame caught halfway through a
// scroll. Seconds per half for each work, in page order.
const HALF = [5, 5.5, 5.5, 5, 4];
const REST = 650;                                    // ms without scrolling before a loop starts
const MOVE = 0.15;                                   // the share of a half spent moving between the two pictures
// the view's path over the tiles while "storing" plays: column and row of its top left tile
const PATH = [[4, 1], [6, 2], [6, 0], [3, 0], [1, 1], [2, 2], [4, 1]];
const HOME = [4, 1, 2, 2];
function walk(play) {
  const f = play * (PATH.length - 1), j = Math.min(PATH.length - 2, Math.floor(f)), g = ease(clamp((f - j) / 0.4));
  return [PATH[j][0] + (PATH[j + 1][0] - PATH[j][0]) * g, PATH[j][1] + (PATH[j + 1][1] - PATH[j][1]) * g, 2, 2];
}

// The same hash and region as kinds 6 and 7 in dots.js, so the counting work can say how many cells
// each way tests in the picture on screen.
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function hash(x) {
  f32[0] = Math.fround(x + 1);
  let v = (Math.imul(u32[0], 747796405) + 2891336453) >>> 0;
  v = Math.imul(((v >>> ((v >>> 28) + 4)) ^ v) >>> 0, 277803737) >>> 0;
  return (((v >>> 22) ^ v) >>> 0) / 4294967295;
}
const reach = (a) => 1 + 0.16 * Math.sin(2 * a + 0.6) + 0.1 * Math.sin(3 * a + 1.9) + 0.04 * Math.sin(5 * a);
function tested(dots, [, , W, H]) {
  const w = Math.max(W * 5, H * 5.6), R = 0.33 * Math.min(W, H), g = R / 6.5, inside = (x, y) => Math.hypot(x + 1e-3, y + 1e-3) < R * reach(Math.atan2(y + 1e-3, x + 1e-3));
  let every = 0, edge = 0;
  for (let i = 0; i < dots.N; i++) {
    if (hash(Math.fround(i + Math.fround(0.7))) < 0.04) continue;          // these dots draw the line itself
    const x = (dots.cells[2 * i] / 65535 - 0.565) * w, y = (dots.cells[2 * i + 1] / 65535 - 0.56) * (w / dots.aspect);
    if (Math.abs(x) > W * 0.43 || Math.abs(y) > H * 0.43) continue;        // faded out at the edge of the picture
    every++;
    const sx = Math.floor(x / g), sy = Math.floor(y / g);
    let corners = 0;
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) corners += inside((sx + a * 0.5) * g, (sy + b * 0.5) * g) ? 1 : 0;
    if (corners > 0 && corners < 9) edge++;
  }
  return [every, edge];
}

export async function mountStory({ canvas, base, hero, works, board }) {
  const dots = await openDots(canvas, base, { small: innerWidth < 760 });
  if (!dots) return null;
  let frame = 0, opened = still ? 1 : 0;
  let live = 0, aim = 0, on = -1, t0 = 0, last = 0, quiet = 0;   // the loop: strength, where it's heading, which work
  for (const el of document.querySelectorAll("[data-dots]")) el.textContent = dots.N.toLocaleString("en-GB");
  const stops = works.map((el) => ({
    el, stage: el.querySelector(".stage"), n: Number(el.dataset.n), many: el.dataset.many, one: el.dataset.one,
    times: el.querySelector(".times"), words: [el.querySelector(".times").dataset.many, el.querySelector(".times").dataset.one],
    playing: el.querySelector(".playing"), said: "",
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

  // the caption for each half: which way it is, what it does, and the number that shows the difference
  function show(w, mine, strength) {
    if (!w.playing) return;
    if (strength <= 0) { w.playing.style.opacity = "0"; return; }
    const d = w.playing.dataset, side = mine ? "mine" : "usual";
    let stat = d[`${side}Stat`] || "";
    if (stat.includes("{n}")) { w.counts ||= tested(dots, box(w.stage)); stat = stat.replace("{n}", w.counts[mine ? 1 : 0].toLocaleString("en-GB")); }
    const key = side + stat;
    if (w.said !== key) {
      w.said = key; w.playing.classList.toggle("mine", mine);
      w.playing.replaceChildren(Object.assign(document.createElement("b"), { textContent: mine ? "My way:" : "The usual way:" }), Object.assign(document.createElement("i"), { textContent: ` ${d[side]} ` }), Object.assign(document.createElement("span"), { textContent: stat }));
    }
    w.playing.style.opacity = strength.toFixed(3);
  }

  function draw(now = performance.now()) {
    frame = 0;
    const dt = Math.min(0.1, last ? (now - last) / 1000 : 0); last = now;
    const s = scene();
    if (on !== s.i || !s.folding) { aim = 0; live = 0; on = -1; }   // moved on: the loop stops at once
    live = aim ? Math.min(1, live + dt / 0.5) : Math.max(0, live - dt / 0.25);
    let mine = false, edges = 0;
    if (live > 0) {
      const el = (now - t0) / 1000 / HALF[on], n = Math.floor(el), hp = el - n, move = ease(clamp(hp / MOVE)), L = ease(live);
      mine = n % 2 === 1;
      const play = clamp((hp - MOVE) / (1 - MOVE));      // each half's own clock starts once the picture has moved
      // the usual way is the work's first picture, mine its second; the very first half starts from wherever the reader stopped
      let t = mine ? move : n === 0 ? 0 : 1 - move, thin = 0;
      if (on === 2) {                                     // mine zooms in from the fair sample to exact outlines
        thin = mine ? 1 - move : n === 0 ? 1 : move;
        t = mine ? ease(clamp((play - 0.2) / 0.35)) : n === 0 ? 0 : 1 - move;
      }
      s.t += (t - s.t) * L; s.k += (t - s.k) * L;
      Object.assign(s, { play, live: L, thin: thin * L, lit: on === 1 && mine ? walk(play) : HOME });
      edges = L * clamp(Math.min((hp - MOVE) / 0.05, (1 - hp) / 0.05));   // the caption waits until the picture has arrived
    }
    if (still) s.t = s.t < 0.5 ? 0 : 1;
    dots.draw(s);
    stops.forEach((w, i) => { say(w, i < s.i ? 1 : i > s.i ? 0 : s.k); show(w, mine, i === on ? edges : 0); });
    board.el.style.setProperty("--board", still ? 1 : s.board);
    if (live > 0 || aim) wake();
  }
  const wake = () => { if (!frame) frame = requestAnimationFrame(draw); };

  // a pause on a work starts its loop; any scroll eases it out
  function rest() {
    const s = scene();
    if (still || !s.folding || s.i < 0) return;
    if (on !== s.i || live === 0) { on = s.i; t0 = performance.now(); }
    aim = 1; last = 0; wake();
  }
  const moved = () => { aim = 0; clearTimeout(quiet); quiet = setTimeout(rest, REST); wake(); };

  const size = () => { stops.forEach((w) => { w.counts = null; w.said = ""; }); dots.size(); board.place?.(dots); wake(); };
  addEventListener("scroll", moved, { passive: true });
  quiet = setTimeout(rest, REST);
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
