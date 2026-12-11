// Mount the slide viewer into a figure.viewer: the WebGL slide, the cell layer, the stain chips,
// the zoom and magnifier buttons, and the chapter modes. Used by the home page and the case pages.
import { createViewer } from "./viewer.js";
import { openCells } from "./cells.js";
import { makeModes } from "../chapters.js";

export async function mountViewer(host, { reduce, controls } = {}) {
  const status = host.querySelector(".v-status");
  try {
    const viewer = await createViewer(host.querySelector(".v-canvas"), { base: host.dataset.base, reduce });
    const cells = await openCells(host.dataset.cells);
    cells.onLoad = () => viewer.redraw();
    status.hidden = true;
    host.classList.add("ready");

    // stain chips: a click turns a stain on or off; the accent follows the last one turned on
    const chips = host.querySelector(".chips");
    const sync = () => [...chips.children].forEach((b, i) => {
      b.setAttribute("aria-pressed", String(viewer.state.channels[i].on));
      b.classList.toggle("accent", i === viewer.state.accent);
    });
    viewer.P.channels.forEach((c, i) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "chip"; b.textContent = c.name;
      b.addEventListener("click", () => {
        const on = !viewer.state.channels[i].on;
        if (!on && viewer.state.channels.filter((x) => x.on).length === 1) return;   // keep one stain on
        viewer.setChannel(i, on);
        if (on && i !== 0) viewer.setAccent(i);
        sync();
      });
      chips.appendChild(b);
    });
    sync();
    host.querySelectorAll("[data-zoom]").forEach((b) => b.addEventListener("click", () => viewer.zoomBy(Number(b.dataset.zoom))));
    const lens = host.querySelector("[data-lens]");
    lens.addEventListener("click", () => {
      const on = lens.getAttribute("aria-pressed") !== "true";
      lens.setAttribute("aria-pressed", String(on));
      viewer.setLens(on);
    });

    const noop = { show() {}, hide() {} };
    const modes = makeModes({ viewer, cells, readout: host.querySelector(".v-readout"), controls: controls || noop });
    // frame a fraction of the slide: "x,y,w,h" in 0..1
    const frame = (spec) => {
      const [fx, fy, fw, fh] = spec.split(",").map(Number), P = viewer.P;
      viewer.show(fx * P.width, fy * P.height, fw * P.width, fh * P.height);
    };
    return { viewer, cells, modes, frame };
  } catch (err) {
    console.error("slide viewer:", err);
    host.classList.add("failed");
    status.hidden = false;
    status.textContent = /WebGL/.test(String(err)) ? "This browser has no WebGL 2, so the live slide can't run here." : "The slide didn't load.";
    throw err;
  }
}
