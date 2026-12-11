// What the pinned viewer does in each chapter. A mode draws on the overlay, may react to a click,
// and writes its own readout line.
import { drawCells } from "./slide/cells.js";
import { outlineAt } from "./outline.js";

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const fmt = new Intl.NumberFormat("en-GB");
const mb = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);

// cells inside the lens, drawn with the lens camera and clipped to the circle
function lensCells(C, view) {
  const L = view.lens;
  if (!L || !L.cam) return;
  const { ctx } = view;
  ctx.save();
  // wipe what the main view drew under the lens, then draw the cells at the lens scale
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath(); ctx.arc(L.x, L.y, L.r, 0, Math.PI * 2); ctx.fill();
  ctx.globalCompositeOperation = "source-over";
  ctx.clip();
  drawCells(C, { ...view, s: L.cam.s, ox: L.cam.ox, oy: L.cam.oy }, { budget: 20000, ink: css("--ink"), stroke: 0.8 });
  ctx.restore();
}

export function makeModes({ viewer, cells, readout, controls }) {
  const say = (t) => { readout.textContent = t; };
  const ink = () => css("--ink"), stain = () => css("--stain");

  const explore = {
    name: "explore",
    draw(view) {
      // outlines join the image once cells are big enough to read
      if (cells.meta.cell_px * view.s >= 8) drawCells(cells, view, { budget: 30000, ink: ink(), stroke: 0.7 });
      lensCells(cells, view);
      const v = viewer.toSlide(0, 0), w = viewer.toSlide(view.W, view.H);
      const um = viewer.P.pixel_size_um * (w.x - v.x);
      say(`${um >= 1000 ? (um / 1000).toFixed(2) + " mm" : Math.round(um) + " µm"} across · ${cells.total.toLocaleString("en-GB")} cells outlined by 10x`);
    },
  };

  // 1. one render budget for every zoom level
  const budget = {
    name: "budget", value: 3000,
    enter() { controls.show("budget"); },
    exit() { controls.hide("budget"); },
    draw(view) {
      const t0 = performance.now();
      const r = drawCells(cells, view, { budget: this.value, ink: ink(), stroke: 0.8 });
      const ms = performance.now() - t0;
      lensCells(cells, view);
      say(`${fmt.format(r.drawn)} of ${fmt.format(r.inView)} cells drawn as ${r.outlines ? "outlines" : "points"} · ${ms.toFixed(1)} ms`);
    },
  };

  // 2. the format race: the view rectangle is the one the "cells in this view" test reads
  const formats = {
    name: "formats", colourBy: null, values: null, range: null,
    enter() { controls.show("race"); },
    exit() { controls.hide("race"); },
    async colour(name) {
      this.colourBy = name;
      this.values = await cells.attribute(name);
      let lo = Infinity, hi = -Infinity;
      for (const v of this.values) { if (v < lo) lo = v; if (v > hi) hi = v; }
      const sorted = Float32Array.from(this.values).sort();
      this.range = [sorted[Math.floor(sorted.length * 0.02)], sorted[Math.floor(sorted.length * 0.98)] || hi];
      viewer.redraw();
    },
    draw(view) {
      const V = this.values, R = this.range, st = stain();
      const colour = V ? (row) => {
        const u = Math.max(0, Math.min(1, (V[row] - R[0]) / Math.max(1e-6, R[1] - R[0])));
        return u < 0.15 ? null : `color-mix(in srgb, ${st} ${Math.round(u * 70)}%, transparent)`;
      } : null;
      const r = drawCells(cells, view, { budget: 40000, ink: ink(), colour, fill: V ? 0.7 : 0, stroke: 0.6 });
      lensCells(cells, view);
      say(V ? `Coloured by ${this.colourBy.replace(/^stain_/, "")}, one column read from Parquet · ${fmt.format(r.drawn)} cells lit in view` : "Reading the measurement");
    },
  };

  // 3. one click, one outline: a classical method in the browser, checked against 10x's outline
  const outline = {
    name: "outline", result: null, busy: false,
    noLens: true,          // the click needs the real view under the cursor, not a magnified one
    enter() { say("Click any cell. Your browser outlines it from the DAPI stain."); },
    async click(pt) {
      if (this.busy) return;
      this.busy = true; viewer.redraw();
      try {
        this.result = await outlineAt(viewer, cells, pt);
        const r = this.result;
        say(r.ring ? `Outlined in ${r.ms.toFixed(0)} ms · ${fmt.format(Math.round(r.areaUm))} µm²${r.iou != null ? ` · overlap with 10x's outline ${(r.iou * 100).toFixed(0)}%` : ""}` : "Nothing to outline there. Try the middle of a cell.");
      } catch (err) {
        // a tile that didn't arrive: say so instead of leaving the old text up
        this.result = null;
        say("Couldn't read the image there. Click again.");
        console.warn("outline failed:", err instanceof Error ? err.message : String(err));
      } finally { this.busy = false; viewer.redraw(); }
    },
    draw(view) {
      lensCells(cells, view);
      const r = this.result;
      if (!r || !r.ring) return;
      const { ctx } = view;
      const path = (ring) => {
        ctx.beginPath();
        ring.forEach(([x, y], i) => { const p = view.toScreen(x, y); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
        ctx.closePath();
      };
      if (r.ref) { path(r.ref); ctx.setLineDash([3, 3]); ctx.strokeStyle = ink(); ctx.lineWidth = 1.2; ctx.stroke(); ctx.setLineDash([]); }
      path(r.ring);
      ctx.fillStyle = `color-mix(in srgb, ${stain()} 22%, transparent)`; ctx.fill();
      ctx.strokeStyle = stain(); ctx.lineWidth = 2; ctx.stroke();
    },
  };

  // 4. read only what you need: the tiles this view pulled, against the whole plane
  const tiles = {
    name: "tiles", base: null,
    enter() { this.base = { ...viewer.loader.stats }; },
    draw(view) {
      lensCells(cells, view);
      const P = viewer.P, { ctx } = view;
      const z = Math.max(0, Math.min(P.levels.length - 1, Math.floor(Math.log2(Math.max(1, 1 / (view.s * viewer.state.dpr))))));
      const span = 2 ** z * P.tile;
      const L = P.levels[z];
      let n = 0;
      ctx.save();
      ctx.strokeStyle = stain(); ctx.lineWidth = 1;
      for (let r = 0; r < L.rows; r++) for (let q = 0; q < L.cols; q++) {
        const a = view.toScreen(q * span, r * span), b = view.toScreen(Math.min(P.width, (q + 1) * span), Math.min(P.height, (r + 1) * span));
        if (b.x < 0 || b.y < 0 || a.x > view.W || a.y > view.H) continue;
        n++;
        ctx.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, Math.round(b.x - a.x), Math.round(b.y - a.y));
      }
      ctx.restore();
      const per = P.channels.filter((c, i) => viewer.state.channels[i].on).length;
      const s = viewer.loader.stats;
      say(`This view needs ${fmt.format(n * per)} tiles of ${fmt.format(L.cols * L.rows * per)} at this level · fetched so far ${fmt.format(s.requests)} tiles, ${mb(s.bytes)}`);
    },
  };

  return { explore, budget, formats, outline, tiles };
}
