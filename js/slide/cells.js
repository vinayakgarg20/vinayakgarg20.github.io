// The cell layer, read from the same Zarr + Parquet store the format race measures: outlines and
// centres from Zarr, one 512 px tile at a time, and attribute columns from Parquet only when a
// chapter colours by one. Drawing follows one render budget: zoomed out it draws a fair sample of
// centres, zoomed in every outline in view, and never more than the budget per frame.
import * as zarr from "../vendor/zarrita/zarrita.js";
import { parquetMetadataAsync, parquetRead } from "../vendor/hyparquet.js";
import { rangeFile } from "./remote-file.js";

export async function openCells(base) {
  const store = new zarr.FetchStore(new URL(`${base}/cells.zarr`, location.href).href);
  const grp = await zarr.open.v3(store, { kind: "group" });
  const meta = grp.attrs;
  const arr = (name) => zarr.open.v3(grp.resolve(name), { kind: "array" });
  const [coords, ringOff, centres, tStart, tEnd] = await Promise.all(["coords", "ring_offsets", "centres", "tile_start", "tile_end"].map(arr));
  const [ts, te] = await Promise.all([zarr.get(tStart), zarr.get(tEnd)]);
  const S = meta.coordinate_scale;
  const tiles = new Map();     // tile id -> { n, cx, cy, off, xy } once loaded
  const loading = new Map();
  const stats = { tiles: 0, bytes: 0 };
  const attrCache = new Map();
  let attrMeta = null;
  let reads = new AbortController();   // cancel() aborts the tile reads in flight; they retry when next drawn

  async function loadTile(t) {
    const a = ts.data[t], b = te.data[t];
    if (b <= a) return { n: 0 };
    const opts = { signal: reads.signal };
    const [cen, off] = await Promise.all([zarr.get(centres, [zarr.slice(a, b), null], opts), zarr.get(ringOff, [zarr.slice(a, b + 1)], opts)]);
    const v0 = off.data[0], v1 = off.data[b - a];
    const xy = await zarr.get(coords, [zarr.slice(v0, v1), null], opts);
    const n = b - a;
    const cx = new Float32Array(n), cy = new Float32Array(n);
    for (let i = 0; i < n; i++) { cx[i] = cen.data[2 * i] / S; cy[i] = cen.data[2 * i + 1] / S; }
    const o = new Int32Array(n + 1);
    for (let i = 0; i <= n; i++) o[i] = off.data[i] - v0;
    const pts = new Float32Array(xy.data.length);
    for (let i = 0; i < pts.length; i++) pts[i] = xy.data[i] / S;
    stats.tiles++;
    return { n, row0: a, cx, cy, off: o, xy: pts };
  }

  // a tile's cells if loaded, else null, starting the load; whenLoaded(t) waits for it instead
  function whenLoaded(t) {
    if (tiles.has(t)) return Promise.resolve(tiles.get(t));
    if (!loading.has(t)) {
      loading.set(t, loadTile(t).then((v) => { tiles.set(t, v); loading.delete(t); api.onLoad?.(); return v; },
        (err) => { loading.delete(t); throw err; }));
    }
    return loading.get(t);
  }
  function tile(t) {
    if (tiles.has(t)) return tiles.get(t);
    if (!api.hold) whenLoaded(t).catch(() => {});   // a failed tile is tried again the next time it is drawn
    return null;
  }

  // one attribute column for every row, from the Parquet table: only that column's pages are read
  async function attribute(name) {
    if (attrCache.has(name)) return attrCache.get(name);
    const p = (async () => {
      const file = await rangeFile(`${base}/cells-attrs.parquet`);
      attrMeta = attrMeta || (await parquetMetadataAsync(file, { initialFetchSize: 1 << 16 }));
      let out;
      await parquetRead({ file, metadata: attrMeta, columns: [name], onComplete: (rows) => { out = Float32Array.from(rows, (r) => r[0]); } });
      return out;
    })();
    attrCache.set(name, p);
    return p;
  }

  const api = {
    meta, stats, tile, whenLoaded, attribute, onLoad: null,
    // while hold is set, drawing starts no new reads (the format race times its own requests alone)
    hold: false,
    // settles once every read already started has finished, failed ones included
    idle: () => Promise.allSettled([...loading.values(), ...attrCache.values()]),
    cancel() { reads.abort(); reads = new AbortController(); },
    tileIds(x0, y0, x1, y1) {
      const T = meta.tile, out = [];
      const q0 = Math.max(0, Math.floor(x0 / T)), q1 = Math.min(meta.tiles_x - 1, Math.floor(x1 / T));
      const r0 = Math.max(0, Math.floor(y0 / T)), r1 = Math.min(meta.tiles_y - 1, Math.floor(y1 / T));
      for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) out.push(r * meta.tiles_x + q);
      return out;
    },
    rowsIn(t) { return te.data[t] - ts.data[t]; },
    total: meta.rows,
  };
  return api;
}

// Draw the cells in view within a budget. opts: { budget (cells per frame), colour(row) -> css or
// null, stroke, fill, highlight: Set of rows }. Returns { inView, drawn, outlines }.
export function drawCells(C, view, opts) {
  const { ctx, s, ox, oy, W, H } = view;
  const x0 = -ox / s, y0 = -oy / s, x1 = (W - ox) / s, y1 = (H - oy) / s;
  const ids = C.tileIds(x0 - 20, y0 - 20, x1 + 20, y1 + 20);
  let inView = 0;
  for (const t of ids) inView += C.rowsIn(t);
  const cellPx = (C.meta.cell_px || 14) * s;    // median cell diameter on screen
  const outlines = cellPx >= 5;
  const budget = opts.budget;
  // share of each tile's rows we can afford; rows in a tile are shuffled, so a prefix is fair
  const share = Math.min(1, budget / Math.max(1, inView));
  let drawn = 0;
  const dot = Math.max(1, Math.min(3, cellPx * 0.35));
  ctx.save();
  ctx.lineWidth = opts.stroke || 0.9;
  ctx.lineJoin = "round";
  for (const t of ids) {
    const T = C.tile(t);
    if (!T || !T.n) continue;
    const k = Math.ceil(T.n * share);
    for (let i = 0; i < k; i++) {
      const X = ox + T.cx[i] * s, Y = oy + T.cy[i] * s;
      if (X < -40 || Y < -40 || X > W + 40 || Y > H + 40) continue;
      const row = T.row0 + i;
      const col = opts.colour ? opts.colour(row) : null;
      if (opts.colour && !col) continue;
      drawn++;
      if (!outlines) {
        ctx.fillStyle = col || opts.ink;
        ctx.fillRect(X - dot / 2, Y - dot / 2, dot, dot);
        continue;
      }
      ctx.beginPath();
      const a = T.off[i], b = T.off[i + 1];
      ctx.moveTo(ox + T.xy[2 * a] * s, oy + T.xy[2 * a + 1] * s);
      for (let v = a + 1; v < b; v++) ctx.lineTo(ox + T.xy[2 * v] * s, oy + T.xy[2 * v + 1] * s);
      ctx.closePath();
      if (opts.fill && col) { ctx.globalAlpha = opts.fill; ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = 1; }
      ctx.strokeStyle = (opts.highlight && opts.highlight.has(row)) ? opts.accent : col || opts.ink;
      ctx.stroke();
    }
  }
  ctx.restore();
  return { inView, drawn, outlines };
}
