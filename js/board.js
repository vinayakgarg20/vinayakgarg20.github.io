// The contribution board: a dot a day with its area set by that day's contributions, weeks left to
// right, and above each week a bar for its total.
const SVG = "http://www.w3.org/2000/svg";
const num = new Intl.NumberFormat("en-GB");
export const day = (iso, opts = { day: "numeric", month: "long", year: "numeric" }) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });
export const plural = (n, word) => `${num.format(n)} ${word}${n === 1 ? "" : "s"}`;
export const svg = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };

const STEP = 20, TOP = 120, R = 8.6;     // chart units

export function mountBoard(host, cal, { onDay }) {
  const first = new Date(`${cal.days[0][0]}T00:00:00Z`).getUTCDay();
  const sorted = cal.days.map((d) => d[1]).filter(Boolean).sort((a, b) => a - b);
  const cap = sorted[Math.floor(sorted.length * 0.95)] || 1;      // a few huge days would shrink the rest
  const weeks = [], dots = new Map();
  cal.days.forEach(([date, n], i) => {
    const w = Math.floor((i + first) / 7);
    (weeks[w] ||= { n: 0, from: date, days: [] }).days.push({ date, n, row: (i + first) % 7 });
    weeks[w].n += n;
  });
  const most = Math.max(1, ...weeks.map((w) => w.n)), W = weeks.length * STEP, H = TOP + 7 * STEP;
  const root = svg("svg", { viewBox: `0 0 ${W} ${H + 24}`, role: "img", "aria-label": `${num.format(cal.total)} GitHub contributions in the last year, a dot for each day and a bar for each week` });
  let month = "";
  weeks.forEach((w, i) => {
    const x = i * STEP + STEP / 2, h = (w.n / most) * (TOP - 14);
    if (h) { w.bar = svg("rect", { class: "bar", x: x - 5, width: 10, y: TOP - 8 - h, height: h, style: `--i:${i}` }); root.append(w.bar); }
    for (const d of w.days) {
      const r = d.n ? Math.max(1.9, R * Math.sqrt(Math.min(1, d.n / cap))) : 1.3, y = TOP + d.row * STEP + STEP / 2;
      const c = svg("circle", { class: d.n ? "dot" : "dot none", cx: x, cy: y, r, style: `--i:${i + d.row * 0.5}` });
      root.append(c);
      dots.set(d.date, { c, x, y, r });
    }
    const m = w.from.slice(0, 7);
    if (m !== month && i < weeks.length - 2 && (i > 1 || w.from.slice(8) < "08")) {
      const t = svg("text", { x: x - 5, y: H + 18 });
      t.textContent = day(w.from, { month: "short" });
      root.append(t);
      month = m;
    } else if (i === 0) month = m;
  });
  const hit = svg("rect", { class: "hit", x: 0, y: 0, width: W, height: H });
  root.append(hit);
  host.append(root);
  host.scrollLeft = host.scrollWidth;      // on a phone the chart scrolls; start at today

  let lit = null;
  hit.addEventListener("pointermove", (e) => {
    const b = root.getBoundingClientRect(), k = W / b.width;
    const to = { x: (e.clientX - b.left) * k, y: (e.clientY - b.top) * k };
    const w = weeks[Math.min(weeks.length - 1, Math.max(0, Math.floor(to.x / STEP)))];
    const d = to.y >= TOP && w.days.find((v) => v.row === Math.floor((to.y - TOP) / STEP));
    const now = d ? dots.get(d.date).c : w.bar;
    if (now !== lit) {
      lit?.classList.remove("lit"); now?.classList.add("lit"); lit = now;
      onDay(d ? { date: d.date, text: `${plural(d.n, "contribution")} on ${day(d.date)}` } : { text: `${plural(w.n, "contribution")} in the week of ${day(w.from)}` });
    }
  });
  hit.addEventListener("pointerleave", () => { lit?.classList.remove("lit"); lit = null; onDay(null); });

  return {
    root,
    dot: (date) => dots.get(date)?.c,
    // every day with something on it, as fractions of the drawing
    days: () => [...dots.values()].filter((d) => d.r > 1.5).map((d) => ({ x: d.x / W, y: d.y / (H + 24), r: d.r / W, aspect: W / (H + 24) })),
  };
}
