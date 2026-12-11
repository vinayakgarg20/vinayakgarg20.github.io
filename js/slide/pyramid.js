// Tile pyramid access for the slide viewer: which tiles a view needs, and a loader that fetches,
// decodes and uploads them as single-channel textures, nearest-to-centre first, with a cap on
// requests in flight. It also counts what it fetched, which the "read only what you need" chapter
// shows as it happens.

export async function loadPyramid(base) {
  const res = await fetch(`${base}/pyramid.json`);
  if (!res.ok) throw new Error(`pyramid.json ${res.status}`);
  const meta = await res.json();
  return { base, ...meta };
}

// the level whose pixels are closest to (but not coarser than) one screen pixel
export function levelFor(P, slidePxPerScreenPx) {
  let z = Math.floor(Math.log2(Math.max(1, slidePxPerScreenPx)));
  return Math.max(0, Math.min(P.levels.length - 1, z));
}

// tiles of level z covering the slide rectangle [x0,x1) x [y0,y1) (level-0 pixels)
export function tilesIn(P, z, x0, y0, x1, y1) {
  const L = P.levels[z], s = 2 ** z * P.tile;
  const c0 = Math.max(0, Math.floor(x0 / s)), c1 = Math.min(L.cols - 1, Math.floor((x1 - 1) / s));
  const r0 = Math.max(0, Math.floor(y0 / s)), r1 = Math.min(L.rows - 1, Math.floor((y1 - 1) / s));
  const out = [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push({ z, x: c, y: r });
  return out;
}

export const tileKey = (ch, t) => `${ch}/${t.z}/${t.x}_${t.y}`;

export class TileLoader {
  constructor(gl, P, { maxTextures = 600, maxInFlight = 8 } = {}) {
    this.gl = gl; this.P = P;
    this.maxTextures = maxTextures; this.maxInFlight = maxInFlight;
    this.tex = new Map();          // key -> { tex, used }
    this.pending = new Map();      // key -> AbortController
    this.queue = [];
    this.stats = { requests: 0, bytes: 0, failed: 0 };
    this.onLoad = null;
    this.frame = 0;
  }

  has(key) { const t = this.tex.get(key); if (t) t.used = this.frame; return t ? t.tex : null; }

  // replace the wish list; requests already in flight that are no longer wanted are cancelled
  want(list) {
    const keys = new Set(list.map((w) => w.key));
    for (const [k, ctl] of this.pending) if (!keys.has(k)) { ctl.abort(); this.pending.delete(k); }
    this.queue = list.filter((w) => !this.tex.has(w.key) && !this.pending.has(w.key));
    this.pump();
  }

  // hold: stop starting new requests (the format race sets it, so tiles don't share its network)
  pump() {
    if (this.hold) return;
    while (this.pending.size < this.maxInFlight && this.queue.length) {
      const w = this.queue.shift();
      const ctl = new AbortController();
      this.pending.set(w.key, ctl);
      this.fetchTile(w, ctl).finally(() => { if (this.pending.get(w.key) === ctl) this.pending.delete(w.key); this.pump(); });
    }
  }

  async fetchTile(w, ctl) {
    try {
      const res = await fetch(`${this.P.base}/${w.key}.jpg`, { signal: ctl.signal });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const bmp = await createImageBitmap(blob);
      if (ctl.signal.aborted) { bmp.close(); return; }
      this.stats.requests++; this.stats.bytes += blob.size;
      this.upload(w.key, bmp);
      bmp.close();
      if (this.onLoad) this.onLoad(w);
    } catch (err) {
      if (err.name !== "AbortError") this.stats.failed++;
    }
  }

  upload(key, bmp) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    // greyscale JPEGs decode to RGBA; the shader reads the red channel
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.tex.set(key, { tex, used: this.frame, w: bmp.width, h: bmp.height });
    this.evict();
  }

  // drop the least recently drawn textures, never the coarsest level (the fallback for everything)
  evict() {
    if (this.tex.size <= this.maxTextures) return;
    const top = this.P.levels.length - 1;
    const old = [...this.tex.entries()].filter(([k]) => !k.includes(`/${top}/`)).sort((a, b) => a[1].used - b[1].used);
    for (let i = 0; i < old.length && this.tex.size > this.maxTextures; i++) {
      this.gl.deleteTexture(old[i][1].tex);
      this.tex.delete(old[i][0]);
    }
  }

  size(key) { const t = this.tex.get(key); return t ? [t.w, t.h] : null; }
}
