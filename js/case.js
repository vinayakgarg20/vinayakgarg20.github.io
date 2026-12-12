// Case pages: the small live slide or the format race, whichever the page has, started only when it
// scrolls near.
import { mountViewer } from "./slide/mount.js";
import { mountRace } from "./race-table.js";

const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

async function startSlide(host) {
  const { viewer, modes, frame } = await mountViewer(host, { reduce });
  viewer.setMode(modes[host.dataset.mode]);
  frame(host.dataset.view);
  Object.assign(viewer.state.cam, viewer.state.goal);      // open on the view, without flying to it
  const input = host.querySelector(".budget input");
  input?.addEventListener("input", () => {
    modes.budget.value = Number(input.value);
    host.querySelector(".budget output").textContent = Number(input.value).toLocaleString("en-GB");
    viewer.redraw();
  });
}

const warn = (err) => console.warn("demo:", err instanceof Error ? err.message : String(err));
const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    io.unobserve(e.target);
    (e.target.matches(".viewer") ? startSlide : mountRace)(e.target).catch(warn);
  }
}, { rootMargin: "600px" });
document.querySelectorAll("figure.viewer, .race").forEach((e) => io.observe(e));
