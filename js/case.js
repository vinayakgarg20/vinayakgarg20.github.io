// Case pages: the same slide viewer as the home page, fixed in the mode of that piece of work.
import "./site.js";
import { mountViewer } from "./slide/mount.js";

const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const host = document.querySelector("figure.viewer[data-mode]");
if (host) {
  mountViewer(host, { reduce }).then(({ viewer, modes, frame }) => {
    viewer.setMode(modes[host.dataset.mode]);
    frame(host.dataset.view || "0,0,1,1");
    const budget = host.querySelector('[data-control="budget"] input');
    if (budget) {
      const out = host.querySelector('[data-control="budget"] output');
      budget.addEventListener("input", () => {
        modes.budget.value = Number(budget.value);
        out.textContent = Number(budget.value).toLocaleString("en-GB");
        viewer.redraw();
      });
    }
  }, () => {});
}
