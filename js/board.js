// The contribution board: a dot a day with its area set by that day's contributions, weeks left to
// right, and above each week a bar for its total. Days with open-source work are pink, and so is the
// open-source part of each bar. Pointing at a day previews it; tapping, clicking or the arrow keys
// choose one, and onShow is told what to describe.
const SVG = "http://www.w3.org/2000/svg";
const num = new Intl.NumberFormat("en-GB");
export const day = (iso, opts = { day: "numeric", month: "long", year: "numeric" }) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });
export const plural = (n, word) => `${num.format(n)} ${word}${n === 1 ? "" : "s"}`;
export const svg = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };

const STEP = 20, TOP = 120, R = 8.6;     // chart units
const MOVES = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1, PageUp: -28, PageDown: 28 };

// days are [date, contributions, open source, public]; older copies of the data carry only the first two
export function mountBoard(host, cal, { onShow }) {
  const first = new Date(`${cal.days[0][0]}T00:00:00Z`).getUTCDay();
  const sorted = cal.days.map((d) => d[1]).filter(Boolean).sort((a, b) => a - b);
  const cap = sorted[Math.floor(sorted.length * 0.95)] || 1;      // a few huge days would shrink the rest
  const weeks = [], days = [], dots = new Map();
  cal.days.forEach(([date, n, oss = 0, pub = 0], i) => {
    const w = Math.floor((i + first) / 7), d = { date, n, oss, pub, row: (i + first) % 7, i, w };
    (weeks[w] ||= { n: 0, oss: 0, from: date, days: [], i: w }).days.push(d);
    weeks[w].n += n; weeks[w].oss += oss;
    days.push(d);
  });
  const most = Math.max(1, ...weeks.map((w) => w.n)), W = weeks.length * STEP, H = TOP + 7 * STEP;
  const root = svg("svg", { viewBox: `0 0 ${W} ${H + 24}`, role: "img", "aria-label": `${num.format(cal.total)} GitHub contributions in the last year, a dot for each day and a bar for each week` });
  weeks.forEach((w, i) => {
    const x = i * STEP + STEP / 2, h = (w.n / most) * (TOP - 14);
    w.x = x;
    if (h) {
      w.bar = svg("rect", { class: "bar", x: x - 5, width: 10, y: TOP - 8 - h, height: h });
      root.append(w.bar);
      // the open-source part sits at the foot of the bar, next to its days
      if (w.oss) root.append(svg("rect", { class: "bar os", x: x - 5, width: 10, y: TOP - 8 - (w.oss / most) * (TOP - 14), height: (w.oss / most) * (TOP - 14) }));
    }
    for (const d of w.days) {
      const r = d.n ? Math.max(1.9, R * Math.sqrt(Math.min(1, d.n / cap))) : 1.3, y = TOP + d.row * STEP + STEP / 2;
      const c = svg("circle", { class: `dot${d.n ? "" : " none"}${d.oss ? " os" : ""}`, cx: x, cy: y, r });
      root.append(c);
      Object.assign(d, { c, x, y, r });
      dots.set(d.date, d);
    }
  });
  // a label where each month begins. The month a year ago is left out when it's also this month, and so
  // is one with only its last days in the first week.
  const months = [];
  weeks.forEach((w, i) => w.days.forEach((d) => { if (d.date.slice(0, 7) !== months.at(-1)?.date.slice(0, 7)) months.push({ date: d.date, i }); }));
  const name = (m) => day(m.date, { month: "short" });
  months.forEach((m, k) => {
    const last = k === months.length - 1;
    if (!last && (months[k + 1].i === m.i || name(m) === name(months.at(-1)))) return;
    const edge = last && W - m.i * STEP < 30, t = svg("text", { x: edge ? W : m.i * STEP + 5, y: H + 18, "text-anchor": edge ? "end" : "start" });
    t.textContent = name(m);
    root.append(t);
  });
  const ring = svg("circle", { class: "ring", r: R + 2.6, cx: -99, cy: -99 });
  const hit = svg("rect", { class: "hit", x: 0, y: 0, width: W, height: H });
  root.append(ring, hit);
  host.append(root);
  host.tabIndex = 0;
  host.setAttribute("aria-label", "Contribution board. The arrow keys move from day to day.");
  host.scrollLeft = host.scrollWidth;      // on a phone the chart scrolls; start at today

  // what's described: a day or a week. The pointer's preview wins over the chosen one while it lasts.
  let chosen = null, hover = null, lit = null;
  const show = () => {
    const now = hover || chosen;
    const d = now?.date ? now : null;
    ring.setAttribute("cx", d ? d.x : -99); ring.setAttribute("cy", d ? d.y : -99);
    ring.setAttribute("r", d ? Math.max(d.r + 2.6, 5) : 0);
    const bar = now && !now.date ? now.bar : null;
    if (bar !== lit) { lit?.classList.remove("lit"); bar?.classList.add("lit"); lit = bar; }
    onShow(now);
  };
  const at = (e) => {
    const b = root.getBoundingClientRect(), k = W / b.width;
    const x = (e.clientX - b.left) * k, y = (e.clientY - b.top) * k;
    const w = weeks[Math.min(weeks.length - 1, Math.max(0, Math.floor(x / STEP)))];
    return (y >= TOP && w.days.find((v) => v.row === Math.floor((y - TOP) / STEP))) || w;
  };
  // keep a chosen day in sight when the board scrolls sideways
  const reveal = (d) => {
    if (host.scrollWidth <= host.clientWidth) return;
    const b = root.getBoundingClientRect(), h = host.getBoundingClientRect(), px = b.left + (d.x / W) * b.width;
    if (px < h.left + 24 || px > h.right - 24) host.scrollLeft += px - (h.left + h.width / 2);
  };
  const choose = (d, opts = {}) => { chosen = d; if (opts.reveal) reveal(d); show(); };

  hit.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;      // a finger scrolls the board; it chooses by tapping
    const now = at(e);
    if (now !== hover) { hover = now; show(); }
  });
  hit.addEventListener("pointerleave", () => { if (hover) { hover = null; show(); } });
  hit.addEventListener("click", (e) => { hover = null; choose(at(e)); });
  host.addEventListener("keydown", (e) => {
    let to = null;
    const from = chosen?.date ? chosen.i : chosen ? chosen.days.at(-1).i : days.length - 1;
    if (e.key in MOVES) to = Math.min(days.length - 1, Math.max(0, from + MOVES[e.key]));
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = days.length - 1;
    if (to === null) return;
    e.preventDefault();
    hover = null;
    choose(days[to], { reveal: true });
  });

  return {
    root,
    dot: (date) => dots.get(date)?.c,
    choose: (date) => { const d = dots.get(date); if (d) choose(d); },
    // every day with something on it, as fractions of the drawing
    days: () => [...dots.values()].filter((d) => d.r > 1.5).map((d) => ({ x: d.x / W, y: d.y / (H + 24), r: d.r / W, aspect: W / (H + 24) })),
  };
}
