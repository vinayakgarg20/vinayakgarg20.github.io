// The format race: the same cells stored five ways, read by this browser, timed with the cache off.
// Each layout answers three questions a viewer asks all day:
//   view    the outlines in the part of the slide on screen
//   column  one measurement for every cell (to colour or filter by it)
//   all     every outline (to draw the whole slide)
// Time runs from the first request to typed arrays ready to draw; drawing isn't counted. Bytes are
// what the network delivered, from the browser's Resource Timing entries.
import * as zarr from "./vendor/zarrita/zarrita.js";
import { parquetMetadataAsync, parquetRead } from "./vendor/hyparquet.js";
import { rangeFile } from "./slide/remote-file.js";

const NO_CACHE = { cache: "no-store" };

const inRect = (r, x0, y0, x1, y1) => !(r[2] < x0 || r[0] > x1 || r[3] < y0 || r[1] > y1);

// ---------- GeoJSON ----------
function ringBox(ring) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of ring) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return [a, b, c, d];
}
function packFeatures(features, keep) {
  let n = 0, v = 0;
  for (const f of features) { const ring = f.geometry.coordinates[0]; if (keep(ring)) { n++; v += ring.length - 1; } }
  const off = new Int32Array(n + 1), xy = new Float32Array(v * 2);
  let i = 0, k = 0;
  for (const f of features) {
    const ring = f.geometry.coordinates[0];
    if (!keep(ring)) continue;
    for (let j = 0; j < ring.length - 1; j++) { xy[k++] = ring[j][0]; xy[k++] = ring[j][1]; }
    off[++i] = k / 2;
  }
  return { n, off, xy };
}

const geojson = {
  id: "geojson", name: "GeoJSON", note: "one file",
  async load(base) { const r = await fetch(`${base}/cells.geojson`, NO_CACHE); return (await r.json()).features; },
  async view(base, M, box) { const f = await this.load(base); return packFeatures(f, (ring) => inRect(ringBox(ring), ...box)).n; },
  async column(base, M, name) { const f = await this.load(base); return Float32Array.from(f, (x) => x.properties[name]).length; },
  async all(base) { const f = await this.load(base); return packFeatures(f, () => true).n; },
};

const geojsonTiles = {
  id: "geojson-tiles", name: "Tiled GeoJSON", note: "1024 px tiles",
  async tiles(base, M, list) {
    const parts = await Promise.all(list.map(([i, j]) => fetch(`${base}/geojson-tiles/${i}_${j}.json`, NO_CACHE).then((r) => r.json())));
    return parts.flatMap((p) => p.features);
  },
  every(M) { const [c, r] = M.geojson_tiles, out = []; for (let j = 0; j < r; j++) for (let i = 0; i < c; i++) out.push([i, j]); return out; },
  async view(base, M, box) {
    // tiles are cut by cell centre, so look one tile-margin of cells beyond the view
    const T = M.geojson_tile, [c, r] = M.geojson_tiles, pad = 40, list = [];
    for (let j = Math.max(0, Math.floor((box[1] - pad) / T)); j <= Math.min(r - 1, Math.floor((box[3] + pad) / T)); j++)
      for (let i = Math.max(0, Math.floor((box[0] - pad) / T)); i <= Math.min(c - 1, Math.floor((box[2] + pad) / T)); i++) list.push([i, j]);
    const f = await this.tiles(base, M, list);
    return packFeatures(f, (ring) => inRect(ringBox(ring), ...box)).n;
  },
  async column(base, M, name) { const f = await this.tiles(base, M, this.every(M)); return Float32Array.from(f, (x) => x.properties[name]).length; },
  async all(base, M) { const f = await this.tiles(base, M, this.every(M)); return packFeatures(f, () => true).n; },
};

// ---------- GeoParquet ----------
function wkbPolygonInto(bytes, out, o) {
  // little-endian WKB Polygon: byte order, type, ring count, then per ring a point count and doubles
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = dv.getUint8(0) === 1;
  const n = dv.getUint32(9, le);
  let p = 13;
  for (let i = 0; i < n - 1; i++) { out[o++] = dv.getFloat64(p, le); out[o++] = dv.getFloat64(p + 8, le); p += 16; }
  return o;
}
async function pqFile(url) {
  const file = await rangeFile(url, NO_CACHE);
  const metadata = await parquetMetadataAsync(file, { initialFetchSize: 1 << 16 });   // the footer is a few kB; the default prefetch is 512 kB
  return { file, metadata };
}
async function pqColumns(F, columns, rowStart, rowEnd) {
  let rows;
  await parquetRead({ ...F, columns, rowStart, rowEnd, onComplete: (r) => { rows = r; } });
  return rows;
}
// hyparquet decodes a GeoParquet geometry column to GeoJSON objects as it reads; raw WKB bytes are
// handled too, for readers that leave them alone
function ringOf(g) {
  if (!(g instanceof Uint8Array)) return g.coordinates[0];
  const xy = new Float64Array(2 * (new DataView(g.buffer, g.byteOffset).getUint32(9, true) - 1));   // drop the closing point
  wkbPolygonInto(g, xy, 0);
  const ring = [];
  for (let i = 0; i < xy.length; i += 2) ring.push([xy[i], xy[i + 1]]);
  ring.push(ring[0]);
  return ring;
}
function packGeo(rows, keep) {
  const feats = [];
  for (const r of rows) if (keep(r)) feats.push({ geometry: { coordinates: [ringOf(r[0])] } });
  return packFeatures(feats, () => true);
}
const geoparquet = {
  id: "geoparquet", name: "GeoParquet", note: "WKB + bbox, row groups",
  async view(base, M, box) {
    const F = await pqFile(`${base}/cells.parquet`);
    // row-group statistics of the bbox covering columns say which groups can hold cells in view
    const path = (k) => ["bbox", k].join(".");
    let start = 0, hits = [];
    for (const rg of F.metadata.row_groups) {
      const st = {};
      for (const c of rg.columns) st[c.meta_data.path_in_schema.join(".")] = c.meta_data.statistics;
      const g = [st[path("xmin")]?.min_value, st[path("ymin")]?.min_value, st[path("xmax")]?.max_value, st[path("ymax")]?.max_value];
      const n = Number(rg.num_rows);
      if (inRect(g, ...box)) hits.push([start, start + n]);
      start += n;
    }
    let found = 0;
    for (const [a, b] of hits) {
      const rows = await pqColumns(F, ["geometry", "bbox"], a, b);
      found += packGeo(rows, (r) => inRect([r[1].xmin, r[1].ymin, r[1].xmax, r[1].ymax], ...box)).n;
    }
    return found;
  },
  async column(base, M, name) { const F = await pqFile(`${base}/cells.parquet`); return (await pqColumns(F, [name])).length; },
  async all(base) { const F = await pqFile(`${base}/cells.parquet`); return packGeo(await pqColumns(F, ["geometry"]), () => true).n; },
};

// ---------- Zarr, and the hybrid ----------
async function zarrOpen(base) {
  const store = new zarr.FetchStore(new URL(`${base}/cells.zarr`, location.href).href, { overrides: NO_CACHE });
  const grp = await zarr.open.v3(store, { kind: "group" });
  const arr = (n) => zarr.open.v3(grp.resolve(n), { kind: "array" });
  return { grp, arr };
}
async function zarrView(base, M, box) {
  const Z = await zarrOpen(base);
  const [ts, te, ro, co] = await Promise.all(["tile_start", "tile_end", "ring_offsets", "coords"].map(Z.arr));
  const [s, e] = await Promise.all([zarr.get(ts), zarr.get(te)]);
  const T = M.zarr_tile, tx = Math.ceil(M.width / T), pad = 40;
  // tiles of the view are contiguous row ranges; neighbours along a row merge into one read
  const ranges = [];
  for (let r = Math.max(0, Math.floor((box[1] - pad) / T)); r <= Math.floor((box[3] + pad) / T); r++)
    for (let q = Math.max(0, Math.floor((box[0] - pad) / T)); q <= Math.min(tx - 1, Math.floor((box[2] + pad) / T)); q++) {
      const t = r * tx + q;
      if (t < s.data.length && e.data[t] > s.data[t]) ranges.push([s.data[t], e.data[t]]);
    }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const g of ranges) { const l = merged[merged.length - 1]; if (l && g[0] <= l[1]) l[1] = Math.max(l[1], g[1]); else merged.push([...g]); }
  let found = 0;
  await Promise.all(merged.map(async ([a, b]) => {
    const off = await zarr.get(ro, [zarr.slice(a, b + 1)]);
    const xy = await zarr.get(co, [zarr.slice(off.data[0], off.data[b - a]), null]);
    const S = M.coordinate_scale || 4, v0 = off.data[0];
    for (let i = 0; i < b - a; i++) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let v = off.data[i] - v0; v < off.data[i + 1] - v0; v++) {
        const x = xy.data[2 * v] / S, y = xy.data[2 * v + 1] / S;
        if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
      }
      if (inRect([x0, y0, x1, y1], ...box)) found++;
    }
  }));
  return found;
}
async function zarrAll(base) {
  const Z = await zarrOpen(base);
  const [ro, co] = await Promise.all(["ring_offsets", "coords"].map(Z.arr));
  // the uint16 arrays go to the GPU as they are, with the quarter-pixel scale as a uniform
  const [off] = await Promise.all([zarr.get(ro), zarr.get(co)]);
  return off.data.length - 1;
}
const zarrOnly = {
  id: "zarr", name: "Zarr", note: "everything in arrays",
  view: zarrView,
  async column(base, M, name) { const Z = await zarrOpen(base); return (await zarr.get(await Z.arr("attr_" + name))).data.length; },
  all: zarrAll,
};
const hybrid = {
  id: "hybrid", name: "Zarr + Parquet", note: "geometry in Zarr, table in Parquet",
  view: zarrView,
  async column(base, M, name) { const F = await pqFile(`${base}/cells-attrs.parquet`); return (await pqColumns(F, [name])).length; },
  all: zarrAll,
};

export const FORMATS = [geojson, geojsonTiles, geoparquet, zarrOnly, hybrid];
export const TASKS = [
  { id: "view", name: "Cells in this view" },
  { id: "column", name: "One measurement, every cell" },
  { id: "all", name: "Every outline" },
];

// Run one format on one task. Resource Timing is cleared first, so the entries after the run are
// exactly this run's requests.
export async function runOne(base, M, fmt, task, args) {
  performance.clearResourceTimings();
  performance.setResourceTimingBufferSize(2000);
  const t0 = performance.now();
  const rows = await fmt[task](base, M, args);
  const ms = performance.now() - t0;
  const entries = performance.getEntriesByType("resource").filter((e) => e.name.includes("/formats/"));
  const bytes = entries.reduce((s, e) => s + (e.transferSize || e.encodedBodySize || 0), 0);
  return { ms, bytes, requests: entries.length, rows };
}
