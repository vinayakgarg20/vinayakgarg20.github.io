// What the board says about the day or week it shows: the counts, then what was public that day with
// links. Private work is only ever a number; the data carries nothing else about it.
import { day, plural } from "./board.js";

const num = new Intl.NumberFormat("en-GB");
const list = (parts) => new Intl.ListFormat("en-GB").format(parts);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const STATE = { merged: "merged", open: "in review", closed: "closed" };
const KIND = { pr: "pull request", issue: "issue", review: "review" };
const ORDER = { pr: 0, issue: 1, review: 2, commits: 3, made: 4 };

// "39 contributions: 21 in open source and 18 in private repositories"
function counts(n, parts) {
  const some = parts.filter((p) => p[0]);
  if (!n) return "Nothing on GitHub.";
  if (some.length === 1) {
    const where = some[0][1];
    return `${plural(n, "contribution")}, ${where.startsWith("in ") ? `${n > 1 ? "all " : ""}${where}` : n > 1 ? `all ${where}` : `a ${where}`}.`;
  }
  return `${plural(n, "contribution")}: ${list(some.map(([k, where]) => `${num.format(k)} ${where}`))}.`;
}

function item(x) {
  if (x.kind === "commits") return el("li", { className: x.oss ? "os" : "" }, el("a", { href: x.url, textContent: `${plural(x.n, "commit")} landed in ${x.repo}` }));
  const meta = [x.repo, KIND[x.kind], STATE[x.state]].filter(Boolean).join(" · ");
  return el("li", { className: x.oss ? "os" : "" }, el("a", { href: x.url, textContent: x.title }), el("span", { textContent: meta }));
}

export function describe(panel, shown, items) {
  if (!shown) { panel.replaceChildren(); return; }
  const head = el("p", { className: "day-sum" });
  if (!shown.date) {
    head.append(el("b", { textContent: `Week of ${day(shown.from)}` }), " ",
      shown.n ? `${plural(shown.n, "contribution")}${shown.oss ? `, ${num.format(shown.oss)} of them in open source` : ""}.` : "Nothing on GitHub.");
    panel.replaceChildren(head);
    return;
  }
  const things = (items || []).slice().sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || Number(b.oss) - Number(a.oss));
  // forks of projects to work on are only counted; the pull requests sent from them are listed
  const forks = things.filter((x) => x.kind === "made" && x.fork).length;
  const own = things.filter((x) => !x.oss).reduce((s, x) => s + (x.n || 1), 0) - forks;
  const small = Math.max(0, shown.pub - shown.oss - own - forks), mine = Math.max(0, shown.n - shown.pub);
  head.append(el("b", { textContent: day(shown.date) }), " ", counts(shown.n, [
    [shown.oss, "in open source"], [forks, forks === 1 ? "new fork" : "new forks"], [own, "in my own public repositories"],
    [small, "in other public repositories"], [mine, mine === 1 ? "in a private repository" : "in private repositories"],
  ]));
  const rows = things.filter((x) => !(x.kind === "made" && x.fork)).map((x) =>
    x.kind === "made" ? el("li", {}, el("a", { href: x.url, textContent: `Created ${x.repo}` })) : item(x));
  panel.replaceChildren(head, ...(rows.length ? [el("ul", { className: "day-items" }, ...rows)] : []));
}
