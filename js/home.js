// Home page: the dots and the open-source numbers.
import { mountStory } from "./story.js";
import { mountStats } from "./stats.js";
import { mountCount } from "./count.js";

const warn = (what) => (err) => console.warn(`${what}:`, err instanceof Error ? err.message : String(err));
const oss = document.querySelector("#open-source");
let stats = null;
const ready = mountStats(oss).then((s) => { stats = s; });
ready.catch(warn("open-source numbers"));

const board = {
  el: oss, ready,
  anchor: () => oss.querySelector(".year-chart svg") || oss.querySelector(".year-chart"),
  // share the dots out over the year, a day's share set by its contributions
  place(dots) {
    if (!stats) return;
    const spots = stats.days(), total = spots.reduce((s, d) => s + d.r * d.r, 0), out = new Float32Array(3 * dots.N);
    const shown = Math.min(dots.N, 26000);
    let k = 0;
    for (const d of spots) {
      for (let m = Math.round(shown * d.r * d.r / total); m > 0 && k < shown; m--, k++) {
        const a = 2.39996 * m, q = Math.sqrt((m * total) / (shown * d.r * d.r));
        out.set([d.x + d.r * q * Math.cos(a), d.y + d.r * d.aspect * q * Math.sin(a), 1], 3 * k);
      }
    }
    for (; k < dots.N; k++) { const d = spots[k % spots.length]; out.set([d.x, d.y, 0], 3 * k); }
    dots.setDays(out);
  },
};
mountStory({ canvas: document.querySelector("canvas.dots"), base: "data/cells", hero: document.querySelector(".hero .stage"), works: [...document.querySelectorAll(".work")], board })
  .then((d) => { if (!d) document.documentElement.classList.add("plain"); })
  .catch((err) => { document.documentElement.classList.add("plain"); warn("dots")(err); });

// the counting at the foot of the page, loaded when it's nearly in sight
const contact = document.querySelector("#contact");
new IntersectionObserver((seen, watch) => {
  if (!seen.some((e) => e.isIntersecting)) return;
  watch.disconnect();
  mountCount(contact, "data/cells").catch(warn("counting"));
}, { rootMargin: "120% 0px" }).observe(contact);

const copy = contact.querySelector(".copy"), mail = contact.querySelector(".mail").textContent;
copy.addEventListener("click", () => {
  navigator.clipboard.writeText(mail).then(() => { copy.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy address"; }, 1600); }, warn("copy"));
});
const clock = contact.querySelector(".clock-in"), tick = () => {
  clock.textContent = `It's ${new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true })} where I am, in India.`;
};
tick(); clock.hidden = false; setInterval(tick, 20000);
