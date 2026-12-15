// One set of dots, each a real cell from the lung section, that rearranges to tell every story on the
// page. Scrolling drives it: every position is worked out on the GPU from the scroll offset alone, so
// it runs backwards too, and when nothing moves nothing is drawn.
const KIND = { tissue: 0, copies: 1, text: 2, tiles: 3, slide: 4, cells: 5, every: 6, edge: 7, traced: 8, clicked: 9, days: 10 };

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 cell; layout(location=1) in float ink; layout(location=2) in vec3 day; layout(location=3) in vec3 near;
uniform vec2 view; uniform float dpr, aspect, t, N, fade;
uniform int ka, kb; uniform vec4 boxA, boxB; uniform float nA, nB; uniform vec3 palette[64]; uniform vec2 ring[128]; uniform vec2 mid, click; uniform float folding, shape; uniform vec4 window;
uniform float play, live, thin; uniform vec4 lit;         // the loop that runs while the reader stays put: how far through, how strongly
out vec4 col;
const vec3 GREY = vec3(0.60, 0.54, 0.72), HOT = vec3(1.0, 0.36, 0.61);
float h(float x) {                                    // a number from 0 to 1 that looks random
  uint v = floatBitsToUint(x + 1.0) * 747796405u + 2891336453u; v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;
  return float((v >> 22u) ^ v) / 4294967295.0;
}
vec2 edge(float u, vec2 s) {                          // a point u of the way round a rectangle
  float p = u * 2.0 * (s.x + s.y);
  if (p < s.x) return vec2(p, 0); p -= s.x;
  if (p < s.y) return vec2(s.x, p); p -= s.y;
  if (p < s.x) return vec2(s.x - p, s.y); p -= s.x;
  return vec2(0, s.y - p);
}
float act(float a, float b) { return clamp((play - a) / (b - a), 0.0, 1.0); }
float gone() { return smoothstep(0.86, 0.98, play); }  // the end of each loop eases back to its start
vec2 around(float u) { float f = fract(u) * 128.0; int i = int(f); return mix(ring[i], ring[(i + 1) % 128], fract(f)); }

const vec3 CROP = vec3(0.30, 0.0, 0.56);              // the part of the slide cut into tiles: left, top, width
const vec2 GRID = vec2(8.0, 4.0);
bool wanted() { vec2 q = floor((cell - CROP.xy) / vec2(CROP.z, 1.0) * GRID); return all(greaterThanEqual(q, floor(lit.xy + 1e-3))) && all(lessThan(q, ceil(lit.xy + lit.zw - 1e-3))); }   // every tile the view touches
float reach(float a) { return 1.0 + 0.16 * sin(2.0 * a + 0.6) + 0.10 * sin(3.0 * a + 1.9) + 0.04 * sin(5.0 * a); }   // the hand-drawn region
bool inside(vec2 q, float R) { q += 1e-3; return length(q) < R * reach(atan(q.y, q.x)); }

// where dot i sits in an arrangement: position in CSS px, size in px, colour and strength
void place(int k, vec4 b, float n, float i, out vec2 p, out float s, out vec4 c) {
  vec3 own = palette[int(ink)];
  float j = floor(i / n), m = mod(i, n), M = N / n;   // copy m, and the dot's number within it
  c = vec4(own, 0.9); s = 1.6; p = b.xy;
  if (k == 0) {
    p = b.xy + cell * b.zw; s = clamp(b.z / 900.0, 1.1, 2.1);
    if (live > 0.0) {                                 // the slide goes through the model a tile at a time, and the map fills in
      const vec3 BAND = vec3(0.18, 0.78, 20.0);       // the tiles cover the tissue: top, height, how many (10 across, 2 down)
      float at = act(0.06, 0.82) * BAND.z, now = min(floor(at), BAND.z - 1.0);
      float idx = floor(cell.x * 10.0) * 2.0 + clamp(floor((cell.y - BAND.x) / BAND.y * 2.0), 0.0, 1.0);   // down each column, left to right
      vec4 wait = vec4(GREY, 0.18), d = idx < floor(at) ? c : idx == now ? vec4(mix(own, vec3(1), 0.55), 1) : wait;
      vec2 pd = p, tile = vec2(0.1, BAND.y * 0.5);
      if (h(i + 0.2) < 0.016 && at < BAND.z) { pd = b.xy + (vec2(floor(now / 2.0), mod(now, 2.0)) * tile + vec2(0, BAND.x)) * b.zw + edge(h(i), tile * b.zw); d = vec4(HOT, 1); }
      d = mix(d, wait, gone());
      p = mix(p, pd, live); c = mix(c, d, live);
    }
  }
  else if (k == 1) {                                  // the same slice in n stains, each lighting different cells
    float cols = b.z > b.w * 1.9 ? 7.0 : 4.0, rows = ceil(n / cols);
    vec2 g = vec2(b.z / cols, b.w / rows), q = vec2(mod(m, cols), floor(m / cols));
    float w = min(g.x * 0.94, g.y * 0.96 * aspect), lit = fract(ink / 64.0 + m * 0.382);
    p = b.xy + q * g + (g - vec2(w, w / aspect)) * 0.5 + cell * vec2(w, w / aspect);
    s = 1.5; c = vec4(mix(palette[int(mod(m * 23.0, 64.0))], vec3(1), 0.12), lit < 0.45 ? 1.0 : 0.22);
    if (live > 0.0) {                                 // the usual way: every picture is loaded whole, one after another
      float got = act(0.05, 0.75) * n; vec4 d = m < floor(got) ? vec4(mix(c.rgb, vec3(1), 0.35), 1) : m < got ? vec4(1) : vec4(c.rgb, 0.12);
      c = mix(c, mix(d, vec4(c.rgb, 0.12), gone()), live);
    }
  } else if (k == 2) {                                // a long text file, with the cells on screen scattered through it
    vec2 dims = vec2(46.0, 24.0), g = b.zw / dims; bool want = wanted();
    float w = floor(h(i + 0.4) * 46.0);               // the words that matter sit anywhere in the file
    float row = floor((want ? h(w + 0.2) : h(i)) * dims.y), ch = want ? floor(h(w + 0.6) * (dims.x - 5.0)) + floor(h(i + 0.2) * 5.0) : floor(h(i + 0.2) * dims.x);
    float at = row * dims.x + ch;
    if (!want && h(at + 0.5) < 0.18) c.a = 0.0;
    vec2 px = floor(vec2(h(i + 0.1), h(i + 0.8)) * vec2(3.0, 5.0));
    if (h(at * 15.0 + px.x + px.y * 3.0) < 0.42) px.x = 0.0;
    p = b.xy + (vec2(ch, row) + vec2(0.12, 0.16) + (px + 0.5) * vec2(0.25, 0.13)) * g;
    s = clamp(g.x * 0.2, 1.1, 2.8); c = want ? vec4(HOT, 1) : vec4(GREY, 0.7 * c.a);
    if (live > 0.0) {                                 // the usual way: read the file from the top to find them
      float at = act(0.05, 0.8) * dims.y; vec4 d = row < floor(at) ? c : row < at ? vec4(1, 1, 1, c.a > 0.0 ? 1.0 : 0.0) : vec4(GREY, 0.12 * sign(c.a));
      c = mix(c, mix(d, vec4(GREY, 0.12 * sign(c.a)), gone()), live);
    }
  } else if (k == 3) {                                // the slide cut into tiles, with the ones on screen lit
    float w = b.z, hh = w / (CROP.z * aspect), gap = w * 0.014;
    vec2 f = (cell - CROP.xy) / vec2(CROP.z, 1.0), q = floor(f * GRID), o = b.xy + vec2(0.0, (b.w - hh) * 0.5);
    p = o + f * vec2(w, hh) + (q - (GRID - 1.0) * 0.5) * gap; s = clamp(w / 400.0, 1.2, 2.1);
    c.a = f.x < 0.0 || f.x > 1.0 ? 0.0 : wanted() ? 1.0 : 0.34;
    if (h(i + 0.2) < 0.016) {
      vec2 z = lit.zw * vec2(w, hh) / GRID + (lit.zw - 1.0) * gap;
      p = o + lit.xy * vec2(w, hh) / GRID + (lit.xy - (GRID - 1.0) * 0.5) * gap - 5.0 + edge(h(i), z + 10.0); c = vec4(HOT, 1); s = 1.7;
    }
  } else if (k == 4) {                                // the whole slide, and the little window the next view looks through
    p = b.xy + cell * b.zw; s = clamp(b.z / 900.0, 1.1, 1.8); c.a = 0.7;
    c.a *= 1.0 - thin * (h(i + 0.5) < 0.25 ? 0.0 : 1.0);   // a fixed zoom level: 7,802 of 31,208 cells, about one in four
    if (h(i + 0.2) < 0.016) { p = b.xy + window.xy * b.zw + edge(h(i), window.zw * b.zw); c = vec4(HOT, 1); s = 1.7; }
  } else if (k == 5) {                                // inside that window, the real outline of every cell
    vec2 z = vec2(min(b.z, b.w * shape)); z.y /= shape; z *= 0.97; vec2 o = b.xy + (b.zw - z) * 0.5;
    p = o + near.xy * z; s = clamp(z.x / 420.0, 1.1, 1.7); c = vec4(palette[int(max(near.z, 0.0))], near.z < 0.0 ? 0.0 : 1.0);
    if (near.x < 0.0 || near.y < 0.0 || near.x > 1.0 || near.y > 1.0) c.a = 0.0;
    if (h(i + 0.2) < 0.016) { p = o + edge(h(i), z); c = vec4(HOT, 1); s = 1.9; }
  } else if (k == 6 || k == 7) {                      // a region drawn on the slide: test every cell, or only the edge
    float w = max(b.z * 5.0, b.w * 5.6), R = 0.33 * min(b.z, b.w), g = R / 6.5;
    vec2 o = b.xy + b.zw * 0.5, q = (cell - vec2(0.565, 0.56)) * vec2(w, w / aspect);
    float role = h(i + 0.7);
    if (role < 0.04) { float a = 6.2832 * h(i); p = o + reach(a) * R * vec2(cos(a), sin(a)); c = vec4(1); s = 2.0; }
    else {
      bool within = inside(q, R); vec2 sq = floor(q / g); float corners = 0.0;
      for (int x = 0; x < 3; x++) for (int y = 0; y < 3; y++) corners += inside((sq + vec2(x, y) * 0.5) * g, R) ? 1.0 : 0.0;
      p = o + q; s = 2.1; c.a = 0.3;
      if (k == 6 && within) c = vec4(HOT, 1);
      if (k == 7 && corners > 8.5) { p = o + (sq + 0.09 + 0.82 * vec2(h(i + 0.1), h(i + 0.9))) * g; c = vec4(own, 0.8); }
      else if (k == 7 && corners > 0.5) { c = within ? vec4(HOT, 1) : vec4(GREY * 1.4, 0.9); s = 2.6; }
      if (live > 0.0) {
        vec4 d = c;
        if (k == 6) {                                 // a line sweeps across, testing every cell it passes
          float sx = mix(-1.25, 1.25, act(0.06, 0.8)) * R; vec4 wait = vec4(own, 0.45);
          if (q.x > sx) d = wait; else if (q.x > sx - 5.0) d = vec4(1);
          d = mix(d, wait, gone());
        } else if (corners > 8.5) {                   // whole squares, added up in one go
          float f = act(0.06, 0.2); vec4 wait = vec4(own, 0.8);
          d = mix(wait, vec4(mix(own, HOT, 0.45), 0.95), f); d.rgb = mix(d.rgb, vec3(1), 0.6 * sin(3.14159 * f));
          d = mix(d, wait, gone());
        } else if (corners > 0.5) {                   // then only the cells along the line, in order round it
          float u = fract(atan(q.y, q.x) / 6.2832 + 0.75), g = act(0.24, 0.82); vec4 wait = vec4(GREY, 0.3);
          d = u < g ? c : wait; if (g < 1.0 && abs(u - g) < 0.012) d = vec4(1);
          d = mix(d, wait, gone());
        }
        c = mix(c, d, live);
      }
      vec2 e = smoothstep(b.zw * 0.5, b.zw * 0.36, abs(p - o)); c.a *= e.x * e.y;
    }
  } else if (k == 8 || k == 9) {                      // a crowd of immune cells, traced by hand or by one click
    float w = b.z * 5.2; vec2 sc = vec2(w, w / aspect), o = b.xy + b.zw * 0.5;
    float role = h(i + 0.7);
    if (role < 0.16) {
      float u = h(i);
      if (k == 8) {                                   // 64 separate points, none quite on the line
        float q = floor(u * 64.0), a = 6.2832 * h(i + 0.2), r = 4.2 * min(1.0, b.z / 620.0) * sqrt(h(i + 0.4));
        p = o + (around(q / 64.0) - mid) * sc + 7.0 * (vec2(h(q), h(q + 9.0)) - 0.5) + r * vec2(cos(a), sin(a));
        c = vec4(GREY * 1.5, 1);
        if (live > 0.0) c.a *= 1.0 - live * (1.0 - (q < act(0.05, 0.8) * 64.0 ? 1.0 - gone() : 0.0));   // placed one at a time
      } else if (role < 0.006) {
        float a = 6.2832 * h(i + 0.2), r = 8.0 * sqrt(h(i + 0.4)); p = o + (click - mid) * sc + r * vec2(cos(a), sin(a)); c = vec4(1, 1, 1, 1); s = 2.2;
        if (live > 0.0) c.a = mix(1.0, sin(3.14159 * act(0.04, 0.16)), live);      // the click
      } else {
        p = o + (around(u) - mid) * sc + 1.6 * (vec2(h(i + 0.1), h(i + 0.9)) - 0.5); c = vec4(HOT, 1); s = 1.8;
        if (live > 0.0) {                             // and the outline springs out from it
          float g = smoothstep(0.1, 0.3, play);
          p = mix(p, mix(o + (click - mid) * sc, p, g), live); c.a = mix(1.0, step(0.1, play) * (1.0 - gone()), live);
        }
      }
    } else {
      vec2 q = (cell - mid) * sc; p = o + q; s = 2.4; c.a = k == 8 ? 0.55 : 0.85;
      vec2 e = smoothstep(b.zw * 0.5, b.zw * 0.34, abs(q)); c.a *= e.x * e.y;
    }
  } else { p = b.xy + day.xy * b.zw; s = 1.6; c = vec4(1.0, 0.89, 0.94, day.z * 0.9); }   // days on the board
}

// Folding, whole copies travel in turn, so the number beside them is how many are left. Between
// sections every dot finds its own way.
void main() {
  float i = float(gl_VertexID);
  float q = folding > 0.5 ? clamp((t - mod(i, nA) / nA * 0.75) / 0.25, 0.0, 1.0) : clamp(t * 1.45 - h(i + 0.77) * 0.45, 0.0, 1.0);
  if (ka == 4 && kb == 5 && h(i + 0.2) < 0.016) q = t;   // the window grows as one piece
  q = q * q * (3.0 - 2.0 * q);
  vec2 a, b; float sa, sb; vec4 ca, cb;
  place(ka, boxA, nA, i, a, sa, ca); place(kb, boxB, nB, i, b, sb, cb);
  vec2 d = b - a, p = mix(a, b, q) + vec2(-d.y, d.x) * (folding > 0.5 ? 0.0 : 0.16) * sin(3.14159 * q) * (h(i + 0.31) - 0.5);
  gl_Position = vec4(p / view * vec2(2, -2) + vec2(-1, 1), 0, 1);
  gl_PointSize = mix(sa, sb, q) * dpr;
  col = mix(ca, cb, q); col.a *= fade * (folding > 0.5 ? 1.0 : 1.0 - 0.35 * sin(3.14159 * q)); col.rgb *= col.a;
}`;
const FS = `#version 300 es
precision mediump float; in vec4 col; out vec4 o;
void main() { vec2 q = gl_PointCoord - 0.5; if (dot(q, q) > 0.25) discard; o = col; }`;

async function read(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res;
}

export async function openDots(canvas, base, { small }) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });
  if (!gl) return null;
  const meta = await (await read(`${base}/cells.json`)).json();
  const parts = small ? meta.parts.slice(0, 1) : meta.parts;
  const N = parts.reduce((s, n) => s + n, 0);
  const files = await Promise.all(parts.map(async (_, i) => (await read(`${base}/cells-${i}.bin`)).arrayBuffer()));
  const xy = new Uint16Array(2 * N), ink = new Uint8Array(N);
  let at = 0;
  files.forEach((b, i) => { xy.set(new Uint16Array(b, 0, 2 * parts[i]), 2 * at); ink.set(new Uint8Array(b, 4 * parts[i], parts[i]), at); at += parts[i]; });

  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog); gl.useProgram(prog);
  const attr = (loc, data, size, type, norm) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, type, norm, 0, 0);
    return b;
  };
  attr(0, xy, 2, gl.UNSIGNED_SHORT, true); attr(1, ink, 1, gl.UNSIGNED_BYTE, false);
  const days = attr(2, new Float32Array(3 * N), 3, gl.FLOAT, false);
  const near = attr(3, new Float32Array(3 * N).fill(-1), 3, gl.FLOAT, false);
  const u = Object.fromEntries(["view", "dpr", "aspect", "t", "N", "fade", "ka", "kb", "boxA", "boxB", "nA", "nB", "palette", "ring", "mid", "click", "folding", "shape", "window", "play", "live", "lit", "thin"].map((k) => [k, gl.getUniformLocation(prog, k)]));
  const mid = [0, 1].map((k) => { const v = meta.ring.map((p) => p[k]); return (Math.min(...v) + Math.max(...v)) / 2; });
  gl.uniform3fv(u.palette, meta.palette.flat().map((v) => v / 255)); gl.uniform2fv(u.ring, meta.ring.flat());
  gl.uniform2fv(u.mid, mid); gl.uniform2fv(u.click, meta.click); gl.uniform1f(u.aspect, meta.aspect); gl.uniform1f(u.N, N);
  gl.uniform1f(u.shape, meta.zoom.shape); gl.uniform4fv(u.window, meta.zoom.window);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  let W = 0, H = 0;
  return {
    N, total: meta.total, aspect: meta.aspect, cells: xy,
    size() {
      const dpr = Math.min(2, devicePixelRatio || 1);
      W = canvas.clientWidth; H = canvas.clientHeight;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform2f(u.view, W, H); gl.uniform1f(u.dpr, dpr);
    },
    // the outlines for the zoomed-in view: the dots are shared out evenly between its cells
    async loadOutlines() {
      const { cells: C, verts: V, step } = meta.zoom, b = await (await read(`${base}/outlines.bin`)).arrayBuffer();
      const mids = new Uint16Array(b, 0, 2 * C), pts = new Int8Array(b, 4 * C, 2 * C * V), inks = new Uint8Array(b, 4 * C + 2 * C * V, C), out = new Float32Array(3 * N);
      for (let i = 0; i < N; i++) {
        const c = i % C, v = 2 * (c * V + (Math.floor(i / C) * 11) % V);
        out[3 * i] = mids[2 * c] / 65535 + pts[v] * step; out[3 * i + 1] = mids[2 * c + 1] / 65535 + pts[v + 1] * step; out[3 * i + 2] = inks[c];
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, near); gl.bufferData(gl.ARRAY_BUFFER, out, gl.STATIC_DRAW);
    },
    // each dot's day on the board: fraction across and down, and whether it's shown
    setDays(data) { gl.bindBuffer(gl.ARRAY_BUFFER, days); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); },
    // one arrangement, or a few drawn over each other while a glide fades one work's picture into the next
    draw(...scenes) {
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      for (const s of scenes) if (s.fade > 0) one(s);
    },
  };

  function one({ from, to, t, fade, folding, play = 0, live = 0, lit = [4, 1, 2, 2], thin = 0 }) {
    gl.uniform1i(u.ka, KIND[from.kind]); gl.uniform1i(u.kb, KIND[to.kind]);
    gl.uniform4fv(u.boxA, from.box); gl.uniform4fv(u.boxB, to.box);
    gl.uniform1f(u.t, t); gl.uniform1f(u.folding, folding ? 1 : 0); gl.uniform1f(u.nA, from.n || 1); gl.uniform1f(u.nB, to.n || 1); gl.uniform1f(u.fade, fade);
    gl.uniform1f(u.play, play); gl.uniform1f(u.live, live); gl.uniform4fv(u.lit, lit); gl.uniform1f(u.thin, thin);
    gl.drawArrays(gl.POINTS, 0, N);
  }
}
