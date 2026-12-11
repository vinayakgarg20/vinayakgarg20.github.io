// Home page: the pinned slide viewer, the chapters that take it over as you scroll, the format race
// and the open-source section.
import "./site.js";
import { mountViewer } from "./slide/mount.js";
import { FORMATS, TASKS, runOne } from "./race.js";
import { mountGithub } from "./github.js";

const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const fmt = new Intl.NumberFormat("en-GB");
const mb = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);

const oss = document.querySelector("#open-source");
if (oss) mountGithub(oss).catch(() => { oss.querySelector(".hm-readout").textContent = "Contributions didn't load."; });

const host = document.querySelector("#viewer");
if (host) start(host).catch(() => {});

async function start(host) {
  const controls = {
    show(name) { document.querySelectorAll(`[data-control="${name}"]`).forEach((e) => e.classList.add("live")); },
    hide(name) { document.querySelectorAll(`[data-control="${name}"]`).forEach((e) => e.classList.remove("live")); },
  };
  const { viewer, cells: layer, modes, frame } = await mountViewer(host, { reduce, controls });

  // render budget control
  const budget = document.querySelector('[data-control="budget"] input');
  const budgetOut = document.querySelector('[data-control="budget"] output');
  budget.addEventListener("input", () => {
    modes.budget.value = Number(budget.value);
    budgetOut.textContent = fmt.format(modes.budget.value);
    viewer.redraw();
  });

  // chapters take the viewer over when they reach the middle of the screen
  const chapters = [...document.querySelectorAll(".chapter")];
  let current = null;
  const activate = (ch) => {
    if (current === ch) return;
    current = ch;
    chapters.forEach((c) => c.classList.toggle("on", c === ch));
    viewer.setMode(modes[ch.dataset.mode]);
    frame(ch.dataset.view);
  };
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) activate(e.target);
  }, { rootMargin: "-45% 0px -45% 0px" });
  chapters.forEach((c) => io.observe(c));
  activate(chapters[0]);

  setupRace(viewer, layer, modes);
}

// layer is the viewer's cell layer; inside, `cells` is the table's cells by format and task
async function setupRace(viewer, layer, modes) {
  const box = document.querySelector('[data-control="race"]');
  const base = document.querySelector("#viewer").dataset.cells;
  const M = await (await fetch(`${base}/formats.json`)).json();
  const fact = (k, v) => box.querySelectorAll(`[data-fact="${k}"]`).forEach((e) => { e.textContent = v; });
  fact("rows", `${fmt.format(M.rows)} cells`);
  fact("columns", String(M.attributes.length));
  // worst case: GeoJSON read three times, tiled GeoJSON twice whole, the rest at most twice
  const B = M.bytes;
  fact("total", mb(3 * B.geojson + 2 * B["geojson-tiles"] + 2 * B.geoparquet + 2 * B.zarr + B.hybrid));
  const select = box.querySelector("[data-column]");
  for (const a of M.attributes) {
    const o = document.createElement("option");
    o.value = a; o.textContent = a.replace(/^stain_/, "").replace(/_/g, " ");
    select.appendChild(o);
  }
  // the immune marker: it lights up the immune cluster against the tumour around it
  select.value = M.attributes.includes("PTPRC") ? "PTPRC" : M.attributes[0];
  select.addEventListener("change", () => modes.formats.colour(select.value));
  modes.formats.colour(select.value);

  const tbody = box.querySelector("tbody");
  const cells = new Map();
  for (const f of FORMATS) {
    const tr = document.createElement("tr");
    tr.dataset.format = f.id;
    const th = document.createElement("th");
    th.scope = "row";
    th.innerHTML = `<b></b><span></span>`;
    th.querySelector("b").textContent = f.name;
    th.querySelector("span").textContent = f.note;
    tr.appendChild(th);
    const size = document.createElement("td");
    size.textContent = mb(M.bytes[f.id]);
    tr.appendChild(size);
    for (const t of TASKS) {
      const td = document.createElement("td");
      td.className = "res";
      td.innerHTML = `<span class="ms">—</span><span class="by"></span><i class="bar"></i>`;
      cells.set(`${f.id}/${t.id}`, td);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }

  const btn = box.querySelector("[data-race]");
  const note = box.querySelector(".race-note");
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    viewer.loader.hold = true;
    layer.hold = true;
    // drop the cell layer's reads in flight and let image tiles finish, so the timings count only the
    // race's own requests; the dropped cell tiles load again when the race is done
    layer.cancel();
    await layer.idle();
    while (viewer.loader.pending.size) await new Promise((r) => setTimeout(r, 50));
    const v0 = viewer.toSlide(0, 0), v1 = viewer.toSlide(viewer.state.W, viewer.state.H);
    const view = [Math.max(0, v0.x), Math.max(0, v0.y), Math.min(M.width, v1.x), Math.min(M.height, v1.y)];
    const results = {};
    for (const t of TASKS) {
      for (const f of FORMATS) {
        const td = cells.get(`${f.id}/${t.id}`);
        td.classList.add("running");
        note.textContent = `Reading ${f.name}: ${t.name.toLowerCase()}`;
        try {
          const args = t.id === "view" ? view : t.id === "column" ? select.value : undefined;
          const r = await runOne(base, M, f, t.id, args);
          results[`${f.id}/${t.id}`] = r;
          td.querySelector(".ms").textContent = r.ms >= 1000 ? `${(r.ms / 1000).toFixed(2)} s` : `${Math.round(r.ms)} ms`;
          td.querySelector(".by").textContent = mb(r.bytes);
          td.title = `${fmt.format(r.rows)} rows, ${r.requests} requests`;
        } catch (err) {
          td.querySelector(".ms").textContent = "failed";
        }
        td.classList.remove("running");
        await new Promise((r) => setTimeout(r, 30));   // let the page breathe between runs
      }
      // bars: time relative to the slowest layout on this task
      const max = Math.max(...FORMATS.map((f) => results[`${f.id}/${t.id}`]?.ms || 0));
      for (const f of FORMATS) {
        const r = results[`${f.id}/${t.id}`], td = cells.get(`${f.id}/${t.id}`);
        if (r) td.style.setProperty("--w", (r.ms / max).toFixed(3));
        const best = Math.min(...FORMATS.map((g) => results[`${g.id}/${t.id}`]?.ms ?? Infinity));
        td.classList.toggle("best", !!r && r.ms === best);
      }
    }
    note.textContent = `Done. Times are from this browser on this connection; run it again and they'll move a little.`;
    viewer.loader.hold = false;
    layer.hold = false;
    viewer.redraw();
    modes.formats.colour(select.value);
    btn.disabled = false;
    btn.textContent = "Run it again";
  });
  btn.disabled = false;   // the page ships it disabled until the readers above are ready
}
