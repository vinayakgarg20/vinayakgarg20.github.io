// The pipelines page: a sketch of one channel image as a grid of compressed tiles, with the model's
// window walking across it. In "tiles it needs" mode only the tiles under the window are decoded;
// in "whole image" mode every window decodes all of them. The grid is made up and only keeps the
// slide's shape (78,417 × 57,360 is close to 26 × 19); the real numbers are in the charts below.

const COLS = 26, ROWS = 19, T = 20, GAP = 2, WIN = 2, STEP_MS = 110, REST_MS = 1400;
const SHIFT = 2.5, LAYERS = 18;                    // the other 18 channels, drawn as outlines behind
const NS = "http://www.w3.org/2000/svg";

function windowStarts() {
  const at = (n) => { const s = []; for (let i = 0; i + WIN <= n; i += WIN) s.push(i); if (s.at(-1) + WIN < n) s.push(n - WIN); return s; };
  const out = []; for (const r of at(ROWS)) for (const c of at(COLS)) out.push([c, r]);
  return out;
}

function mount(fig) {
  const svg = fig.querySelector("svg"), readout = fig.querySelector(".pl-readout");
  const modeButtons = fig.querySelectorAll("[data-mode]"), pause = fig.querySelector(".pl-pause");
  const top = SHIFT * LAYERS, w = COLS * (T + GAP) - GAP, h = ROWS * (T + GAP) - GAP;
  svg.setAttribute("viewBox", `0 0 ${w + top + 2} ${h + top + 2}`);
  const el = (name, attrs, parent = svg) => { const e = document.createElementNS(NS, name); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; };

  for (let i = LAYERS; i >= 1; i--) el("rect", { class: "ch", x: i * SHIFT + 0.5, y: top - i * SHIFT + 0.5, width: w, height: h });
  const plane = el("g", { transform: `translate(0 ${top})` });
  el("rect", { class: "bg", x: -1, y: -1, width: w + 2, height: h + 2 }, plane);   // hides the layers behind the gaps
  const tiles = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) tiles.push(el("rect", { class: "t", x: c * (T + GAP), y: r * (T + GAP), width: T, height: T }, plane));
  const win = el("rect", { class: "win", width: WIN * (T + GAP) - GAP + 4, height: WIN * (T + GAP) - GAP + 4 }, plane);

  const starts = windowStarts();
  let mode = "stream", step = 0, playing = !matchMedia("(prefers-reduced-motion: reduce)").matches, seen = false, timer = 0;

  function draw() {
    const [c0, r0] = starts[step];
    const under = (c, r) => c >= c0 && c < c0 + WIN && r >= r0 && r < r0 + WIN;
    const before = (c, r) => { const k = starts.findIndex(([c1, r1]) => c >= c1 && c < c1 + WIN && r >= r1 && r < r1 + WIN); return k < step; };
    tiles.forEach((t, i) => {
      const c = i % COLS, r = (i / COLS) | 0;
      t.setAttribute("class", under(c, r) ? "t now" : mode === "whole" ? "t extra" : before(c, r) ? "t done" : "t");
    });
    win.setAttribute("x", c0 * (T + GAP) - 2); win.setAttribute("y", r0 * (T + GAP) - 2);
    const need = WIN * WIN;
    readout.textContent = mode === "stream"
      ? `Window ${step + 1} of ${starts.length}. It needs ${need} tiles, and ${need} are decoded.`
      : `Window ${step + 1} of ${starts.length}. It needs ${need} tiles, and all ${tiles.length} are decoded.`;
  }

  function tick() {
    timer = 0;
    if (!playing || !seen) return;
    const last = step === starts.length - 1;
    step = last ? 0 : step + 1;
    draw();
    timer = setTimeout(tick, step === starts.length - 1 ? REST_MS : STEP_MS);
  }
  const run = () => { clearTimeout(timer); timer = 0; if (playing && seen) timer = setTimeout(tick, STEP_MS); };

  modeButtons.forEach((b) => b.addEventListener("click", () => {
    mode = b.dataset.mode;
    modeButtons.forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
    draw();
  }));
  const label = () => { pause.textContent = playing ? "Pause" : "Play"; };
  pause.addEventListener("click", () => { playing = !playing; label(); run(); });

  if (!playing) step = Math.floor(starts.length * 0.45);   // a still frame partway through
  label(); draw();
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; run(); }).observe(fig);
}

document.querySelectorAll(".pl-sketch").forEach(mount);
