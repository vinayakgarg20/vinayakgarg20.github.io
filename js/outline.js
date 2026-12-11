// One click, one outline: a classical method that runs in the browser on the full-resolution tiles.
// It is not the model I shipped at work. It finds the nucleus under the click in the DAPI stain,
// splits it from the nuclei touching it, and grows every nucleus outward until it meets the next
// cell, at most 8 px. That is roughly how 10x builds its own cell outlines from nuclei, so the result
// is compared with 10x's outline of the same cell. The membrane stain did not help on this tissue:
// tried on 300 random cells offline, leaving it out matched 10x better.

const WIN = 128;              // window around the click, in full-resolution pixels
const GROW = 8;               // how far a nucleus may grow into a cell, in pixels
const SPLIT = 7;              // nuclei centres closer than this are one nucleus

async function tilePixels(viewer, ch, q, r) {
  const res = await fetch(`${viewer.P.base}/c${ch}/0/${q}_${r}.jpg`);
  if (!res.ok) throw new Error(`tile c${ch}/0/${q}_${r} answered ${res.status}`);
  const bmp = await createImageBitmap(await res.blob());
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(bmp, 0, 0);
  const d = x.getImageData(0, 0, bmp.width, bmp.height).data;
  bmp.close();
  return { w: c.width, h: c.height, d };
}

// one channel's values in the window [x0, x0+WIN) x [y0, y0+WIN), from level-0 tiles
async function windowOf(viewer, ch, x0, y0) {
  const T = viewer.P.tile, out = new Float32Array(WIN * WIN);
  const q0 = Math.floor(x0 / T), q1 = Math.floor((x0 + WIN - 1) / T), r0 = Math.floor(y0 / T), r1 = Math.floor((y0 + WIN - 1) / T);
  const jobs = [];
  for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) {
    if (q * T >= viewer.P.width || r * T >= viewer.P.height) continue;
    jobs.push(tilePixels(viewer, ch, q, r).then((t) => ({ t, q, r })));
  }
  for (const { t, q, r } of await Promise.all(jobs)) {
    for (let y = 0; y < t.h; y++) {
      const wy = r * T + y - y0;
      if (wy < 0 || wy >= WIN) continue;
      for (let x = 0; x < t.w; x++) {
        const wx = q * T + x - x0;
        if (wx >= 0 && wx < WIN) out[wy * WIN + wx] = t.d[(y * t.w + x) * 4];
      }
    }
  }
  return out;
}

// separable Gaussian blur with edges clamped
function gauss(a, sigma) {
  const r = Math.ceil(sigma * 3), k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) s += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(a.length), out = new Float32Array(a.length);
  const at = (v) => Math.max(0, Math.min(WIN - 1, v));
  for (let y = 0; y < WIN; y++) for (let x = 0; x < WIN; x++) {
    let v = 0;
    for (let i = -r; i <= r; i++) v += k[i + r] * a[y * WIN + at(x + i)];
    tmp[y * WIN + x] = v;
  }
  for (let y = 0; y < WIN; y++) for (let x = 0; x < WIN; x++) {
    let v = 0;
    for (let i = -r; i <= r; i++) v += k[i + r] * tmp[at(y + i) * WIN + x];
    out[y * WIN + x] = v;
  }
  return out;
}

// Euclidean distance from every pixel to the nearest pixel where `zero` is set (Felzenszwalb-
// Huttenlocher, one pass per axis)
function edt(zero) {
  const INF = 1e12, f = new Float64Array(WIN * WIN);
  for (let i = 0; i < f.length; i++) f[i] = zero[i] ? 0 : INF;
  const g = new Float64Array(WIN), v = new Int32Array(WIN), z = new Float64Array(WIN + 1), o = new Float64Array(WIN);
  const pass = (base, step) => {
    for (let i = 0; i < WIN; i++) g[i] = f[base + i * step];
    let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < WIN; q++) {
      let s = (g[q] + q * q - (g[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = (g[q] + q * q - (g[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < WIN; q++) { while (z[k + 1] < q) k++; o[q] = (q - v[k]) ** 2 + g[v[k]]; }
    for (let i = 0; i < WIN; i++) f[base + i * step] = o[i];
  };
  for (let y = 0; y < WIN; y++) pass(y * WIN, 1);
  for (let x = 0; x < WIN; x++) pass(x, WIN);
  return Float32Array.from(f, Math.sqrt);
}

function nbrs(p) {
  const x = p % WIN, out = [];
  if (x > 0) out.push(p - 1);
  if (x < WIN - 1) out.push(p + 1);
  if (p >= WIN) out.push(p - WIN);
  if (p < WIN * (WIN - 1)) out.push(p + WIN);
  return out;
}

// marker watershed: labels flood outward from the markers in order of `cost`, inside `mask`
function watershed(cost, markers, mask) {
  const lab = Int32Array.from(markers), heap = [];
  const push = (c, p) => {
    heap.push([c, p]);
    let i = heap.length - 1;
    while (i > 0) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      while (true) {
        const a = 2 * i + 1, b = a + 1;
        let m = i;
        if (a < heap.length && heap[a][0] < heap[m][0]) m = a;
        if (b < heap.length && heap[b][0] < heap[m][0]) m = b;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]]; i = m;
      }
    }
    return top;
  };
  for (let p = 0; p < lab.length; p++) if (lab[p]) for (const n of nbrs(p)) if (!lab[n] && mask[n]) push(cost[n], n);
  while (heap.length) {
    const [, p] = pop();
    if (lab[p]) continue;
    for (const n of nbrs(p)) if (lab[n]) { lab[p] = lab[n]; break; }
    for (const n of nbrs(p)) if (!lab[n] && mask[n]) push(cost[n], n);
  }
  return lab;
}

function fillHoles(m) {
  // flood the background from the window edge; anything not reached is inside
  const seen = new Uint8Array(m.length), st = [];
  for (let i = 0; i < WIN; i++) st.push(i, (WIN - 1) * WIN + i, i * WIN, i * WIN + WIN - 1);
  while (st.length) {
    const p = st.pop();
    if (seen[p] || m[p]) continue;
    seen[p] = 1;
    st.push(...nbrs(p));
  }
  return Uint8Array.from(seen, (s) => (s ? 0 : 1));
}

function opening(m) {
  // 3x3 cross erosion then dilation: drops specks and one-pixel bridges between nuclei
  const erode = new Uint8Array(m.length), out = new Uint8Array(m.length);
  for (let p = 0; p < m.length; p++) { const n = nbrs(p); erode[p] = m[p] && n.length === 4 && n.every((q) => m[q]) ? 1 : 0; }
  for (let p = 0; p < m.length; p++) out[p] = erode[p] || nbrs(p).some((q) => erode[q]) ? 1 : 0;
  return out;
}

// nuclei in the window: a local threshold on DAPI, split where nuclei touch
function nuclei(D) {
  const Ds = gauss(D, 1.5), bg = gauss(Ds, 8.33);
  let m = new Uint8Array(D.length);
  for (let p = 0; p < m.length; p++) m[p] = Ds[p] > bg[p] + 2 && Ds[p] > 25 ? 1 : 0;
  m = fillHoles(opening(m));
  const dist = gauss(edt(Uint8Array.from(m, (v) => 1 - v)), 1);
  // markers: pixels that are the highest within SPLIT px; touching maxima share one label
  const markers = new Int32Array(m.length);
  let next = 0;
  for (let y = 0; y < WIN; y++) for (let x = 0; x < WIN; x++) {
    const p = y * WIN + x;
    if (!m[p] || dist[p] <= 0) continue;
    let top = true;
    for (let dy = -SPLIT; dy <= SPLIT && top; dy++) for (let dx = -SPLIT; dx <= SPLIT; dx++) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= WIN || Y >= WIN || !m[Y * WIN + X]) continue;
      if (dist[Y * WIN + X] > dist[p]) { top = false; break; }
    }
    if (!top) continue;
    const touching = nbrs(p).map((n) => markers[n]).find((l) => l);
    markers[p] = touching || ++next;
  }
  return watershed(Float32Array.from(dist, (v) => -v), markers, m);
}

// the outer border of a mask, walked with marching squares, then simplified
function trace(m) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < WIN && y < WIN ? m[y * WIN + x] : 0);
  let sx = -1, sy = -1;
  for (let y = 0; y < WIN && sx < 0; y++) for (let x = 0; x < WIN; x++) if (at(x, y)) { sx = x; sy = y; break; }
  if (sx < 0) return [];
  const pts = [];
  let x = sx, y = sy, dir = 0, guard = 0;
  do {
    const c = (at(x - 1, y - 1) ? 1 : 0) | (at(x, y - 1) ? 2 : 0) | (at(x - 1, y) ? 4 : 0) | (at(x, y) ? 8 : 0);
    pts.push([x, y]);
    if (c === 1 || c === 5 || c === 13) dir = 3;          // up
    else if (c === 2 || c === 3 || c === 7) dir = 0;      // right
    else if (c === 4 || c === 12 || c === 14) dir = 2;    // left
    else if (c === 8 || c === 10 || c === 11) dir = 1;    // down
    else if (c === 6) dir = dir === 3 ? 2 : 0;
    else if (c === 9) dir = dir === 0 ? 3 : 1;
    x += dir === 0 ? 1 : dir === 2 ? -1 : 0;
    y += dir === 1 ? 1 : dir === 3 ? -1 : 0;
  } while ((x !== sx || y !== sy) && ++guard < 20000);
  return simplify(pts, 0.8);
}

function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    let best = -1, d = tol;
    const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1;
    for (let i = a + 1; i < b; i++) {
      const e = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
      if (e > d) { d = e; best = i; }
    }
    if (best > 0) { keep[best] = 1; st.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function inPoly(xy, a, b, x, y) {
  let inside = false;
  for (let i = a, j = b - 1; i < b; j = i++) {
    const xi = xy[2 * i], yi = xy[2 * i + 1], xj = xy[2 * j], yj = xy[2 * j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// the mask of the cell under window pixel (cx, cy), or null
export function cellMask(D, cx, cy) {
  const nuc = nuclei(D);
  const toNuc = edt(Uint8Array.from(nuc, (l) => (l ? 1 : 0)));
  const reach = Uint8Array.from(toNuc, (d) => (d <= GROW ? 1 : 0));
  const cells = watershed(toNuc, nuc, reach);
  let k = cells[cy * WIN + cx];
  if (!k) {
    // clicked between cells: take the nearest nucleus within 15 px
    let best = 15 * 15 + 1;
    for (let p = 0; p < nuc.length; p++) if (nuc[p]) {
      const d = (p % WIN - cx) ** 2 + (((p / WIN) | 0) - cy) ** 2;
      if (d < best) { best = d; k = cells[p]; }
    }
  }
  if (!k) return null;
  return fillHoles(Uint8Array.from(cells, (l) => (l === k ? 1 : 0)));
}

// 10x's outline of the cell containing (x, y), from the cell layer's loaded tiles
function refCell(cells, x, y) {
  for (const t of cells.tileIds(x - 60, y - 60, x + 60, y + 60)) {
    const T = cells.tile(t);
    if (!T || !T.n) continue;
    for (let i = 0; i < T.n; i++) {
      if (!inPoly(T.xy, T.off[i], T.off[i + 1], x, y)) continue;
      const ring = [];
      for (let v = T.off[i]; v < T.off[i + 1]; v++) ring.push([T.xy[2 * v], T.xy[2 * v + 1]]);
      return ring;
    }
  }
  return null;
}

export async function outlineAt(viewer, cells, pt) {
  const t0 = performance.now();
  const P = viewer.P;
  if (pt.x < 0 || pt.y < 0 || pt.x >= P.width || pt.y >= P.height) return { ring: null };
  const ox = Math.max(0, Math.min(P.width - WIN, Math.round(pt.x - WIN / 2)));
  const oy = Math.max(0, Math.min(P.height - WIN, Math.round(pt.y - WIN / 2)));
  const D = await windowOf(viewer, 0, ox, oy);           // channel 0 is DAPI
  const mask = cellMask(D, Math.round(pt.x - ox), Math.round(pt.y - oy));
  if (!mask) return { ring: null };
  let area = 0; for (const v of mask) area += v;
  if (area < 12) return { ring: null };
  const ring = trace(mask).map(([x, y]) => [x + ox, y + oy]);
  const ms = performance.now() - t0;

  // the reference needs the cell tiles around the click, which this mode may not have drawn yet
  await Promise.all(cells.tileIds(pt.x - 60, pt.y - 60, pt.x + 60, pt.y + 60).map((t) => cells.whenLoaded(t).catch(() => null)));
  // 10x's cell under the click, or, for a click on a gap between cells, under the outline's centre
  let mx = 0, my = 0;
  for (let p = 0; p < mask.length; p++) if (mask[p]) { mx += p % WIN; my += (p / WIN) | 0; }
  const ref = refCell(cells, pt.x, pt.y) || refCell(cells, ox + mx / area + 0.5, oy + my / area + 0.5);
  let iou = null;
  if (ref) {
    let inter = 0, uni = 0;
    const flat = Float32Array.from(ref.flat());
    for (let y = 0; y < WIN; y++) for (let x = 0; x < WIN; x++) {
      const a = mask[y * WIN + x], b = inPoly(flat, 0, ref.length, x + ox + 0.5, y + oy + 0.5) ? 1 : 0;
      inter += a & b; uni += a | b;
    }
    iou = uni ? inter / uni : 0;
  }
  return { ring, ref, iou, ms, areaUm: area * P.pixel_size_um ** 2 };
}
