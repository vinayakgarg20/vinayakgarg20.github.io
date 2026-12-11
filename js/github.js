// The open-source section: a year of GitHub contributions drawn as ink on the page, a month-by-month
// chart, and the outside projects with merged or open pull requests. Everything comes from
// data/github.json, a snapshot made by tools/fetch_github.py, so the page makes no GitHub requests.
const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const fmt = new Intl.NumberFormat("en-GB");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDate = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

// ink density for a day's count; quartiles of the non-zero days, like GitHub's levels, but as ink
function levels(days) {
  const nz = days.map((d) => d[1]).filter((n) => n > 0).sort((a, b) => a - b);
  const q = (p) => nz[Math.min(nz.length - 1, Math.floor(p * nz.length))] || 1;
  const cuts = [q(0.25), q(0.5), q(0.75)];
  return (n) => (n === 0 ? 0 : n <= cuts[0] ? 1 : n <= cuts[1] ? 2 : n <= cuts[2] ? 3 : 4);
}

function heatmap(host, cal, readout) {
  const days = cal.days;
  const level = levels(days);
  const first = new Date(days[0][0] + "T00:00:00Z").getUTCDay();
  const weeks = Math.ceil((days.length + first) / 7);
  const svgNS = "http://www.w3.org/2000/svg";
  const cell = 11, gap = 3, left = 26, top = 18;
  const W = left + weeks * (cell + gap), H = top + 7 * (cell + gap);
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${fmt.format(cal.total)} GitHub contributions in the last year`);
  const ink = [0, 0.18, 0.4, 0.66, 0.92];
  let lastMonth = -1;
  days.forEach(([date, n], i) => {
    const k = i + first, w = Math.floor(k / 7), d = k % 7;
    const x = left + w * (cell + gap), y = top + d * (cell + gap);
    const m = new Date(date + "T00:00:00Z").getUTCMonth();
    if (d === 0 && m !== lastMonth && w < weeks - 2) {
      const t = document.createElementNS(svgNS, "text");
      t.setAttribute("x", x); t.setAttribute("y", 11); t.setAttribute("class", "hm-m");
      t.textContent = MONTHS[m];
      svg.appendChild(t);
      lastMonth = m;
    }
    const r = document.createElementNS(svgNS, "rect");
    r.setAttribute("x", x); r.setAttribute("y", y);
    r.setAttribute("width", cell); r.setAttribute("height", cell);
    const lv = level(n);
    r.setAttribute("class", `hm-d l${lv}`);
    r.style.setProperty("--a", ink[lv]);
    r.dataset.date = date; r.dataset.n = n;
    svg.appendChild(r);
  });
  ["Mon", "Wed", "Fri"].forEach((name, i) => {
    const t = document.createElementNS(svgNS, "text");
    t.setAttribute("x", 0); t.setAttribute("y", top + (1 + i * 2) * (cell + gap) + cell - 2);
    t.setAttribute("class", "hm-m");
    t.textContent = name;
    svg.appendChild(t);
  });
  const idle = readout.textContent;
  svg.addEventListener("pointerover", (e) => {
    const r = e.target.closest("rect");
    if (!r) return;
    const n = Number(r.dataset.n);
    readout.textContent = `${n === 0 ? "No" : fmt.format(n)} contribution${n === 1 ? "" : "s"} on ${longDate(r.dataset.date)}`;
  });
  svg.addEventListener("pointerleave", () => { readout.textContent = idle; });
  host.appendChild(svg);
}

function monthly(host, cal) {
  const sums = new Map();
  for (const [date, n] of cal.days) {
    const key = date.slice(0, 7);
    sums.set(key, (sums.get(key) || 0) + n);
  }
  const months = [...sums.entries()];
  const max = Math.max(...months.map((m) => m[1]));
  const list = el("ol", "months");
  for (const [key, n] of months) {
    const li = el("li");
    const bar = el("span", "bar");
    bar.style.setProperty("--h", (n / max).toFixed(3));
    bar.title = `${fmt.format(n)} in ${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`;
    li.append(el("span", "n", fmt.format(n)), bar, el("span", "m", MONTHS[Number(key.slice(5)) - 1].slice(0, 1)));
    list.appendChild(li);
  }
  host.appendChild(list);
}

function projects(host, projs) {
  for (const p of projs) {
    const card = el("li", "org");
    const img = el("img");
    img.src = `data/orgs/${p.owner}.png`; img.alt = ""; img.width = 40; img.height = 40; img.loading = "lazy";
    const head = el("div", "org-head");
    head.append(img, el("b", "", p.name));
    const counts = el("span", "org-n");
    counts.textContent = [p.merged && `${p.merged} merged`, p.open && `${p.open} open`].filter(Boolean).join(" · ");
    head.appendChild(counts);
    card.appendChild(head);
    // the projects first; the pull requests stay folded for anyone who wants the detail
    card.appendChild(el("p", "org-repos", p.repos.map((r) => r.repo).join(" · ")));
    const fold = el("details", "org-fold");
    const n = p.merged + p.open;
    fold.appendChild(el("summary", "", `${n} pull request${n === 1 ? "" : "s"}`));
    const prs = el("ul", "org-prs");
    for (const r of p.repos) {
      for (const [state, items] of [["merged", r.merged], ["open", r.open]]) {
        for (const pr of items) {
          const li = el("li");
          const a = el("a", "", pr.title);
          a.href = pr.url;
          li.append(el("span", `st ${state}`, state), a, el("span", "repo", r.repo));
          prs.appendChild(li);
        }
      }
    }
    fold.appendChild(prs);
    card.appendChild(fold);
    host.appendChild(card);
  }
}

export async function mountGithub(root) {
  const res = await fetch(root.dataset.src);
  if (!res.ok) throw new Error(`github.json ${res.status}`);
  const data = await res.json();
  const cal = data.calendar;
  const readout = $(".hm-readout", root);
  const merged = data.projects.reduce((s, p) => s + p.merged, 0);
  const open = data.projects.reduce((s, p) => s + p.open, 0);
  const repos = data.projects.reduce((s, p) => s + p.repos.length, 0);
  readout.textContent = `${fmt.format(cal.total)} contributions in the year to ${longDate(cal.days[cal.days.length - 1][0])}, work and open source`;
  heatmap($(".hm", root), cal, readout);
  monthly($(".hm-months", root), cal);
  $(".org-sum", root).textContent = `${merged} pull requests merged and ${open} in review across ${repos} projects. Snapshot from ${longDate(data.fetched)}.`;
  projects($(".orgs", root), data.projects);
}
