// The open-source section. A workflow refreshes its numbers every few hours on the repository's
// `stats` branch; the copy in data/ is the fallback when that can't be read.
import { day, mountBoard, plural } from "./board.js";

const LIVE = "https://raw.githubusercontent.com/vinayakgarg20/vinayakgarg20.github.io/stats";
const LOGIN = "vinayakgarg20";
const num = new Intl.NumberFormat("en-GB");
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

async function read(base) {
  const res = await fetch(`${base}/github.json`);
  if (!res.ok) throw new Error(`${base} answered ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data.projects) || !Array.isArray(data.calendar?.days) || !data.calendar.days.length) throw new Error(`${base}: unexpected shape`);
  return data;
}

// "A, B, C and 9 more"
const some = (names) => new Intl.ListFormat("en-GB").format(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names);

function ago(iso) {
  const h = Math.max(0, (Date.now() - new Date(iso)) / 36e5);
  if (h < 1) return "in the last hour";
  if (h < 24) return `${plural(Math.round(h), "hour")} ago`;
  return `on ${day(iso)}`;
}

function name(p) {
  const q = encodeURIComponent(`author:${LOGIN} user:${p.owner} is:pr`), n = p.merged + p.open;
  const dot = el("i");
  dot.style.setProperty("--n", Math.min(n, 12));
  const a = el("a", { href: `https://github.com/search?type=pullrequests&q=${q}` }, dot, p.name);
  if (n > 1) a.append(el("sup", { textContent: n }));
  return el("li", { className: p.merged ? "" : "open-only" }, a);
}

export async function mountStats(root) {
  const data = await read(LIVE).catch(() => read("data"));
  const sum = (f) => data.projects.reduce((s, p) => s + f(p), 0);
  const merged = sum((p) => p.merged);
  root.querySelector('[data-oss="sum"]').textContent =
    `So far ${num.format(merged)} ${merged === 1 ? "fix" : "fixes"} merged and ${num.format(sum((p) => p.open))} in review, across ${plural(sum((p) => p.repos.length), "project")}.`;

  const list = root.querySelector(".orgs"), say = root.querySelector(".year figcaption");
  const idle = `${num.format(data.calendar.total)} contributions on GitHub in the past year, at work and in open source. Updated ${ago(data.fetched)}.`;
  say.textContent = idle;
  root.querySelector(".key").hidden = false;

  const items = data.projects.map((p) => ({ p, li: name(p) }));
  list.append(...items.map((i) => i.li));

  const focus = (which) => {
    list.classList.toggle("some", which.length > 0);
    for (const i of items) i.li.classList.toggle("is", which.includes(i));
  };
  const board = mountBoard(root.querySelector(".year-chart"), data.calendar, {
    onDay(d) {
      const sent = d?.date ? items.filter((i) => i.p.prs?.some((x) => x.date === d.date)) : [];
      const n = sent.reduce((s, i) => s + i.p.prs.filter((x) => x.date === d.date).length, 0);
      say.textContent = d ? d.text + (n ? `, with ${plural(n, "pull request")} opened for ${some(sent.map((i) => i.p.name))}` : "") : idle;
      focus(sent);
    },
  });

  for (const i of items) {
    const a = i.li.firstChild, prs = i.p.prs || [];
    const days = [...new Set(prs.map((x) => x.date))].map((d) => board.dot(d)).filter(Boolean);
    const set = (on) => {
      const state = [i.p.merged && `${i.p.merged} merged`, i.p.open && `${i.p.open} in review`].filter(Boolean).join(", ");
      say.textContent = on ? `${i.p.repos.join(", ")}: ${prs.length === 1 ? `${prs[0].title} (${prs[0].merged ? "merged" : "in review"})` : state}` : idle;
      for (const d of days) d.classList.toggle("lit", on);
      focus(on ? [i] : []);
    };
    a.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") set(true); });
    a.addEventListener("pointerleave", () => set(false));
    a.addEventListener("focus", () => { if (a.matches(":focus-visible")) set(true); });
    a.addEventListener("blur", () => set(false));
  }
  return board;
}
