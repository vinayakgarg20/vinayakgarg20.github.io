// The Xenium page: two charts of the frames the reader's own browser draws in the live slide. Each
// frame the budget mode writes one readout line ("3,000 of 37,302 cells drawn as points · 1.2 ms");
// this reads those lines, so the charts show exactly what the demo measured and nothing else.

const LINE = /([\d,]+) of ([\d,]+) cells drawn as \w+ · ([\d.]+) ms/;
const KEEP = 600;                       // frames kept; older ones drop off
const FRAME_MS = 1000 / 60;
const W = 320, H = 190, M = { l: 40, r: 12, t: 24, b: 30 };
const X0 = 10, X1 = 100000;             // cells, log scale, for both charts
const fmt = new Intl.NumberFormat("en-GB");
const num = (s) => Number(s.replace(/,/g, ""));

const host = document.querySelector("figure.viewer");
const live = document.querySelector("[data-live]");
if (host && live) start(host, live);

function start(host, live) {
  const readout = host.querySelector(".v-readout");
  const input = host.querySelector(".budget input");
  const sum = live.querySelector(".xv-live-sum");
  const charts = [...live.querySelectorAll("svg[data-chart]")].map((svg) => ({ svg, kind: svg.dataset.chart, pts: [] }));
  const frames = [];
  let queued = false;

  new MutationObserver(() => {
    const m = LINE.exec(readout.textContent);
    if (!m) return;
    frames.push({ drawn: num(m[1]), inView: num(m[2]), ms: Number(m[3]), budget: Number(input?.value) || 0 });
    if (frames.length > KEEP) frames.shift();
    if (live.hidden) live.hidden = false;
    if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; render(); }); }
  }).observe(readout, { childList: true, characterData: true, subtree: true });

  function render() {
    for (const c of charts) draw(c);
    const slow = Math.max(...frames.map((f) => f.ms));
    sum.textContent = `${fmt.format(frames.length)} frame${frames.length === 1 ? "" : "s"} so far. The slowest took ${slow.toFixed(1)} ms to draw its cells.`;
  }

  function draw(c) {
    const { svg, kind } = c;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const pw = W - M.l - M.r, ph = H - M.t - M.b;
    const lx = (v) => M.l + (Math.log10(Math.min(X1, Math.max(X0, v))) - 1) / 4 * pw;
    const ms = kind === "ms";
    const yTop = ms ? Math.max(20, Math.ceil(Math.max(...frames.map((f) => f.ms)) * 1.15 / 5) * 5) : X1;
    const ly = ms ? (v) => M.t + ph - Math.min(1, v / yTop) * ph : (v) => M.t + ph - (Math.log10(Math.min(X1, Math.max(X0, v))) - 1) / 4 * ph;

    const out = [];
    const xTicks = [10, 100, 1000, 10000, 100000];
    const yTicks = ms ? ticksTo(yTop) : xTicks;
    for (const t of xTicks) out.push(`<line class="grid" x1="${lx(t)}" x2="${lx(t)}" y1="${M.t}" y2="${M.t + ph}"/><text class="axis" x="${lx(t)}" y="${H - 14}" text-anchor="middle">${short(t)}</text>`);
    for (const t of yTicks) out.push(`<line class="grid" x1="${M.l}" x2="${M.l + pw}" y1="${ly(t)}" y2="${ly(t)}"/><text class="axis" x="${M.l - 6}" y="${ly(t) + 4}" text-anchor="end">${ms ? t : short(t)}</text>`);
    out.push(`<text class="axis" x="${M.l + pw}" y="${H - 1}" text-anchor="end">cells in view</text>`);
    out.push(`<text class="axis" x="${M.l - 6}" y="${M.t - 12}" text-anchor="end">${ms ? "ms" : "drawn"}</text>`);

    if (ms) {
      out.push(`<line class="ref" x1="${M.l}" x2="${M.l + pw}" y1="${ly(FRAME_MS)}" y2="${ly(FRAME_MS)}"/><text class="ref-label" x="${M.l + 4}" y="${ly(FRAME_MS) - 5}">one frame, 16.7 ms</text>`);
    } else {
      const b = frames[frames.length - 1].budget;
      out.push(`<line class="ref" x1="${lx(X0)}" y1="${ly(X0)}" x2="${lx(X1)}" y2="${ly(X1)}"/><text class="ref-label" x="${lx(1500) - 8}" y="${ly(1500)}" text-anchor="end">every cell</text>`);
      // the label goes where the dashed line can't cross it: past the corner for a low limit, in the
      // empty triangle left of the corner for a high one
      const lab = b > 5000 ? `x="${lx(b) - 10}" y="${ly(b) + 4}"` : `x="${M.l + pw}" y="${ly(b) - 9}"`;
      if (b) out.push(`<line class="limit" x1="${lx(b)}" x2="${M.l + pw}" y1="${ly(b)}" y2="${ly(b)}"/><text class="limit-label" ${lab} text-anchor="end">your limit, ${fmt.format(b)}</text>`);
    }

    // frames drawn under an earlier limit go grey and underneath, so the pink ones match the line
    const now = frames[frames.length - 1].budget;
    c.pts = frames.map((f) => ({ f, x: lx(f.inView), y: ly(ms ? f.ms : f.drawn) }));
    const last = c.pts.length - 1;
    const cls = (p, i) => (i === last ? "dot now" : p.f.budget === now ? "dot" : "dot old");
    const order = c.pts.map((p, i) => i).sort((a, b) => (c.pts[a].f.budget === now) - (c.pts[b].f.budget === now) || a - b);
    for (const i of order) { const p = c.pts[i]; out.push(`<circle class="${cls(p, i)}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${i === last ? 4.5 : 3}"/>`); }
    svg.innerHTML = out.join("");
    if (!c.tip) hover(c);
  }

  // the nearest frame to the pointer, in words
  function hover(c) {
    const tip = document.createElement("div");
    tip.className = "xv-tip"; tip.hidden = true;
    c.svg.parentElement.append(tip);
    c.tip = tip;
    c.svg.addEventListener("pointermove", (e) => {
      const r = c.svg.getBoundingClientRect(), k = W / r.width;
      const x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
      let best = null, bd = 24 * k;
      for (const p of c.pts) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } }
      if (!best) { tip.hidden = true; return; }
      const f = best.f;
      tip.textContent = `${fmt.format(f.drawn)} of ${fmt.format(f.inView)} drawn · ${f.ms.toFixed(1)} ms`;
      tip.hidden = false;
      const left = Math.min(r.width - tip.offsetWidth, Math.max(0, best.x / k - tip.offsetWidth / 2));
      tip.style.transform = `translate(${left}px, ${Math.max(0, best.y / k - tip.offsetHeight - 10)}px)`;
    });
    c.svg.addEventListener("pointerleave", () => { tip.hidden = true; });
  }
}

const short = (v) => (v >= 1000 ? `${v / 1000}k` : String(v));
function ticksTo(top) {
  const step = top <= 20 ? 5 : top <= 50 ? 10 : top <= 100 ? 25 : 50;
  const out = [];
  for (let t = 0; t <= top; t += step) out.push(t);
  return out;
}
