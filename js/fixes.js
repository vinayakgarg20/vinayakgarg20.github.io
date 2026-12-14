// The list of fixes sent to other people's projects, grouped by project. Each one is a plain line from
// data/oss-notes.json, or its title until a line is written, with its pull request and where it stands.
import { plural } from "./board.js";

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

function group(prs, notes) {
  const repo = prs[0].url.split("/pull/")[0], merged = prs.filter((p) => p.state === "merged").length, open = prs.length - merged;
  const state = [merged && `${merged} merged`, open && `${open} in review`].filter(Boolean).join(", ");
  const rows = prs.map((p) => el("li", { className: p.state }, `${notes[p.url] || p.title} `,
    el("span", { className: "meta" }, el("a", { href: p.url, textContent: `pull request #${p.url.split("/pull/")[1]}` }), " ",
      el("b", { textContent: p.state === "merged" ? "merged" : "in review" }))));
  return el("section", { className: merged ? "fix" : "fix later" },
    el("h3", {}, el("a", { href: repo, textContent: prs[0].repo }), " ", el("span", { textContent: state })),
    el("ul", {}, ...rows));
}

export function mountFixes(host, prs, notes) {
  const by = new Map();
  for (const p of prs) {
    const repo = p.url.split("/pull/")[0];
    if (!by.has(repo)) by.set(repo, []);
    by.get(repo).push(p);
  }
  const merged = (g) => g.filter((p) => p.state === "merged").length;
  const groups = [...by.values()].map((g) => g.sort((a, b) => (a.state === b.state ? 0 : a.state === "merged" ? -1 : 1) || b.opened.localeCompare(a.opened)));
  groups.sort((a, b) => merged(b) - merged(a) || b.length - a.length || a[0].repo.localeCompare(b[0].repo, "en", { sensitivity: "base" }));
  host.replaceChildren(...groups.map((g) => group(g, notes)));
  host.setAttribute("aria-label", `Fixes sent to ${plural(groups.length, "project")}`);
  // the merged fixes show first; the ones still in review open with a button, so the list stays short
  const waiting = prs.filter((p) => p.state !== "merged").length;
  host.nextElementSibling?.classList.contains("more-fixes") && host.nextElementSibling.remove();
  if (waiting && waiting < prs.length) {
    const label = (all) => (all ? "Show only the merged ones" : `Show the ${waiting} still in review`);
    const more = el("button", { type: "button", className: "more-fixes", textContent: label(false) });
    more.setAttribute("aria-expanded", "false");
    more.addEventListener("click", () => {
      const all = host.classList.toggle("all");
      more.textContent = label(all); more.setAttribute("aria-expanded", String(all));
    });
    host.classList.add("short"); host.after(more);
  }
  return groups.length;
}
