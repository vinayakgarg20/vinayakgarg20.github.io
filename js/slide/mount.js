// Mount the slide viewer into a figure.viewer: the WebGL slide, the cell layer, the zoom buttons and
// the figure's mode.
import { createViewer } from "./viewer.js";
import { openCells } from "./cells.js";
import { makeModes } from "../modes.js";

export async function mountViewer(host, { reduce } = {}) {
  const status = host.querySelector(".v-status");
  try {
    const viewer = await createViewer(host.querySelector(".v-canvas"), { base: host.dataset.base, reduce });
    const cells = await openCells(host.dataset.cells);
    cells.onLoad = () => viewer.redraw();
    status.hidden = true;
    host.classList.add("ready");

    host.querySelectorAll("[data-zoom]").forEach((b) => b.addEventListener("click", () => viewer.zoomBy(Number(b.dataset.zoom))));
    const modes = makeModes({ viewer, cells, readout: host.querySelector(".v-readout") });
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
