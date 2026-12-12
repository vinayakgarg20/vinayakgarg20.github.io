// The format race as a table: press the button and this browser reads the same cells from each layout.
import { FORMATS, TASKS, runOne } from "./race.js";

const fmt = new Intl.NumberFormat("en-GB");
const mb = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);
const VIEW = [0.3, 0.35, 0.6, 0.65];     // the part of the slide "one view" asks for: x0, y0, x1, y1
const COLUMN = "PTPRC";                  // the measurement every layout is asked for, an immune marker

export async function mountRace(box) {
  const base = box.dataset.base;
  const res = await fetch(`${base}/formats.json`);
  if (!res.ok) throw new Error(`formats.json answered ${res.status}`);
  const M = await res.json();
  const fact = (k, v) => document.querySelectorAll(`[data-fact="${k}"]`).forEach((e) => { e.textContent = v; });
  fact("rows", `${fmt.format(M.rows)} cells`);
  // worst case: GeoJSON read three times, tiled GeoJSON twice whole, the rest at most twice
  const B = M.bytes;
  fact("total", mb(3 * B.geojson + 2 * B["geojson-tiles"] + 2 * B.geoparquet + 2 * B.zarr + B.hybrid));
  const view = [VIEW[0] * M.width, VIEW[1] * M.height, VIEW[2] * M.width, VIEW[3] * M.height];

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
    const results = {};
    for (const t of TASKS) {
      for (const f of FORMATS) {
        const td = cells.get(`${f.id}/${t.id}`);
        td.classList.add("running");
        note.textContent = `Reading ${f.name}: ${t.name.toLowerCase()}`;
        try {
          const r = await runOne(base, M, f, t.id, t.id === "view" ? view : t.id === "column" ? COLUMN : undefined);
          results[`${f.id}/${t.id}`] = r;
          td.querySelector(".ms").textContent = r.ms >= 1000 ? `${(r.ms / 1000).toFixed(2)} s` : `${Math.round(r.ms)} ms`;
          td.querySelector(".by").textContent = mb(r.bytes);
          td.title = `${fmt.format(r.rows)} rows, ${r.requests} requests`;
        } catch (err) {
          td.querySelector(".ms").textContent = "failed";
          console.warn(`${f.name}, ${t.name}:`, err instanceof Error ? err.message : String(err));
        }
        td.classList.remove("running");
        await new Promise((r) => setTimeout(r, 30));   // let the page breathe between runs
      }
      // bars: time relative to the slowest layout on this task
      const times = FORMATS.map((f) => results[`${f.id}/${t.id}`]?.ms).filter((ms) => ms !== undefined);
      for (const f of FORMATS) {
        const r = results[`${f.id}/${t.id}`], td = cells.get(`${f.id}/${t.id}`);
        if (r) td.style.setProperty("--w", (r.ms / Math.max(...times)).toFixed(3));
        td.classList.toggle("best", !!r && r.ms === Math.min(...times));
      }
    }
    note.textContent = "Done. These times are from your browser and connection, so they move a little each run.";
    btn.disabled = false;
    btn.textContent = "Run it again";
  });
  btn.disabled = false;   // the page ships it disabled until it can run
}
