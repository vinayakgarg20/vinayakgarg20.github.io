// What the live slide on a case page does: show one drawing limit across every zoom, or outline the
// cell you click. A mode draws on the overlay, may react to a click, and writes its own readout line.
import { drawCells } from "./slide/cells.js";
import { outlineAt } from "./outline.js";

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const fmt = new Intl.NumberFormat("en-GB");

export function makeModes({ viewer, cells, readout }) {
  const say = (t) => { readout.textContent = t; };
  const ink = () => css("--ink"), mark = () => css("--mark");

  // one drawing limit for every zoom level
  const budget = {
    name: "budget", value: 3000,
    draw(view) {
      const t0 = performance.now();
      const r = drawCells(cells, view, { budget: this.value, ink: mark(), stroke: 0.8 });   // the slide is pale, so the site's white ink would vanish on it
      const ms = performance.now() - t0;
      say(`${fmt.format(r.drawn)} of ${fmt.format(r.inView)} cells drawn as ${r.outlines ? "outlines" : "points"} · ${ms.toFixed(1)} ms`);
    },
  };

  // one click, one outline: a classical method in the browser, checked against 10x's outline
  const outline = {
    name: "outline", result: null, busy: false,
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
      const r = this.result;
      if (!r || !r.ring) return;
      const { ctx } = view;
      const path = (ring) => {
        ctx.beginPath();
        ring.forEach(([x, y], i) => { const p = view.toScreen(x, y); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
        ctx.closePath();
      };
      // 10x's outline: dark dashes over a white line, so it shows on pale glass and on dark nuclei alike
      if (r.ref) {
        path(r.ref); ctx.strokeStyle = ink(); ctx.lineWidth = 2; ctx.stroke();
        ctx.setLineDash([4, 3]); ctx.strokeStyle = css("--ground"); ctx.lineWidth = 2; ctx.stroke(); ctx.setLineDash([]);
      }
      path(r.ring);
      ctx.fillStyle = `color-mix(in srgb, ${mark()} 22%, transparent)`; ctx.fill();
      ctx.strokeStyle = mark(); ctx.lineWidth = 2; ctx.stroke();
    },
  };

  return { budget, outline };
}
