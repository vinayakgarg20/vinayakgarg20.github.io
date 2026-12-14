// The open-source section. A workflow refreshes its numbers every few hours on the repository's
// `stats` branch; the copy in data/ is the fallback when that can't be read. The one-line notes on
// each fix are written by hand in data/oss-notes.json.
import { day, mountBoard, plural } from "./board.js";
import { describe } from "./day.js";
import { mountFixes } from "./fixes.js";

const LIVE = "https://raw.githubusercontent.com/vinayakgarg20/vinayakgarg20.github.io/stats";
const num = new Intl.NumberFormat("en-GB");

async function read(base) {
  const res = await fetch(`${base}/github.json`);
  if (!res.ok) throw new Error(`${base} answered ${res.status}`);
  const data = await res.json();
  const days = data.calendar?.days;
  if (!Array.isArray(data.prs) || !Array.isArray(days) || !days.length || days[0].length < 4 || typeof data.public !== "object") throw new Error(`${base}: unexpected shape`);
  return data;
}

async function notes() {
  const res = await fetch("data/oss-notes.json");
  if (!res.ok) throw new Error(`notes answered ${res.status}`);
  const all = (await res.json()).notes;
  return Object.fromEntries(Object.entries(all && typeof all === "object" ? all : {}).filter(([, v]) => typeof v === "string"));
}

function ago(iso) {
  const h = Math.max(0, (Date.now() - new Date(iso)) / 36e5);
  if (h < 1) return "in the last hour";
  if (h < 24) return `${plural(Math.round(h), "hour")} ago`;
  return `on ${day(iso)}`;
}

export async function mountStats(root) {
  // without notes every fix still shows, under its own title
  const [data, lines] = await Promise.all([read(LIVE).catch(() => read("data")), notes().catch(() => ({}))]);
  const merged = data.prs.filter((p) => p.state === "merged").length;
  const projects = mountFixes(root.querySelector(".fixes"), data.prs, lines);
  root.querySelector('[data-oss="sum"]').textContent =
    `So far ${num.format(merged)} ${merged === 1 ? "fix" : "fixes"} merged and ${num.format(data.prs.length - merged)} in review, across ${plural(projects, "project")}.`;

  const oss = data.calendar.days.reduce((s, d) => s + d[2], 0);
  root.querySelector(".year figcaption").textContent =
    `${num.format(data.calendar.total)} contributions on GitHub in the past year. The ${num.format(oss)} in open source are on the pink days, and most of the rest is private work. Updated ${ago(data.fetched)}.`;
  root.querySelector(".day-hint").hidden = false;

  const panel = root.querySelector(".day");
  const board = mountBoard(root.querySelector(".year-chart"), data.calendar, {
    onShow: (shown) => describe(panel, shown, shown?.date && data.public[shown.date]),
  });
  // start on the latest day with open-source work, so the panel isn't empty
  const latest = data.calendar.days.findLast((d) => d[2] > 0);
  if (latest) board.choose(latest[0]);
  return board;
}
