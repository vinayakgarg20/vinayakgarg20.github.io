// The foot of the page: draw a loop on the slide, and the cells inside it are counted and fly up to
// write their own number.
import { buildTally } from "./tally.js";

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const fmt = (n) => n.toLocaleString("en-GB");
const MOST = 26000;                                    // dots the number is written with, at most

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 from; layout(location=1) in vec2 to; layout(location=2) in float ink;
uniform vec2 view, slide; uniform vec4 at; uniform float dpr, t, size, fade; uniform vec3 palette[64]; out vec4 col;
void main() {
  float r = fract(float(gl_VertexID) * 0.61803), q = clamp(t * 1.5 - r * 0.5, 0.0, 1.0); q = q * q * (3.0 - 2.0 * q);
  vec2 a = at.xy + from * slide, d = to - a, p = a + d * q + vec2(-d.y, d.x) * 0.22 * sin(3.14159 * q) * (fract(r * 7.13) - 0.5);
  gl_Position = vec4(p / view * vec2(2, -2) + vec2(-1, 1), 0, 1);
  gl_PointSize = mix(2.0, size, q) * dpr;
  col = vec4(mix(vec3(1.0, 0.36, 0.61), mix(palette[int(ink)], vec3(1), 0.25), q), 1) * fade * smoothstep(0.0, 0.12, t);
}`;
const FS = `#version 300 es
precision mediump float; in vec4 col; out vec4 o;
void main() { vec2 q = gl_PointCoord - 0.5; if (dot(q, q) > 0.25) discard; o = col; }`;

async function read(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res;
}

// n evenly spread points inside the text, left to right
function write(text, w, h, n) {
  const c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true });
  const font = (px) => `600 ${px}px "Instrument Sans", sans-serif`;
  g.font = font(100);
  const px = Math.min(h * 1.1, (w / (g.measureText(text).width * 0.97)) * 100);
  c.width = Math.ceil(w); c.height = Math.ceil(h);
  g.font = font(px); g.letterSpacing = `${-0.03 * px}px`; g.textBaseline = "alphabetic"; g.fillText(text, -0.04 * px, h - 0.12 * px);
  const ink = g.getImageData(0, 0, c.width, c.height).data, on = (x, y) => ink[4 * (Math.floor(y) * c.width + Math.floor(x)) + 3] > 127;
  let area = 0;
  for (let k = 3; k < ink.length; k += 4) if (ink[k] > 127) area++;
  let step = Math.sqrt(area / n), spots = [];
  for (let tries = 0; tries < 6; tries++) {
    spots = [];
    for (let x = step / 2, k = 0; x < c.width; x += step, k++) for (let y = (k % 2 ? 0.25 : 0.75) * step; y < c.height; y += step) if (on(x, y)) spots.push([x, y]);
    if (Math.abs(spots.length - n) < n * 0.02) break;
    step *= Math.sqrt(spots.length / n);
  }
  return { spots, step };
}

// a rough loop for a tap or the button
function rough(x, y, r, aspect, seed) {
  return Array.from({ length: 90 }, (_, k) => {
    const a = (k / 90) * 2 * Math.PI, q = r * (1 + 0.16 * Math.sin(2 * a + seed) + 0.09 * Math.sin(3 * a + seed * 2.3) + 0.03 * Math.sin(5 * a + seed));
    return [x + q * Math.cos(a), y + q * Math.sin(a) * aspect];
  });
}

export async function mountCount(root, base) {
  const $ = (q) => root.querySelector(q);
  const el = $(".count"), slice = $(".slice"), digits = $(".digits"), canvas = $("canvas"), path = $(".loop path"), told = $(".told"), send = $(".send");
  const meta = await (await read(`${base}/cells.json`)).json(), sizes = [...meta.parts, meta.total - meta.parts.reduce((a, b) => a + b, 0)];
  const files = await Promise.all(sizes.map(async (_, i) => (await read(`${base}/cells-${i}.bin`)).arrayBuffer()));
  const xy = new Uint16Array(2 * meta.total), inks = new Uint8Array(meta.total);
  let off = 0;
  files.forEach((b, i) => { xy.set(new Uint16Array(b, 0, 2 * sizes[i]), 2 * off); inks.set(new Uint8Array(b, 4 * sizes[i], sizes[i]), off); off += sizes[i]; });
  const tally = buildTally(xy, meta.aspect);
  await document.fonts.load('600 100px "Instrument Sans"', "0123456789,").catch(() => {});

  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });
  let paint = () => {}, show = () => {};
  if (gl) {
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    const u = Object.fromEntries(["view", "slide", "at", "dpr", "t", "size", "fade", "palette"].map((k) => [k, gl.getUniformLocation(prog, k)]));
    gl.uniform3fv(u.palette, meta.palette.flat().map((v) => v / 255));
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const sets = [0, 1].map(() => {
      const vao = gl.createVertexArray(), buf = gl.createBuffer();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      [[0, 2, 0], [1, 2, 8], [2, 1, 16]].forEach(([loc, size, at]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 20, at); });
      return { vao, buf, n: 0, size: 2 };
    });
    let now = 0, t = 0, last = null, started = 0, frame = 0;
    const place = () => { const a = el.getBoundingClientRect(), b = slice.getBoundingClientRect(); return [b.left - a.left, b.top - a.top, b.width, b.width / meta.aspect]; };

    const fill = (set, { total, cells }) => {
      const d = digits.getBoundingClientRect(), a = el.getBoundingClientRect(), all = cells(), n = Math.max(900, Math.min(MOST, all.length));
      const { spots, step } = write(fmt(total), d.width, d.height, n), out = new Float32Array(5 * spots.length);
      const from = spots.map((_, k) => all[Math.floor(((k + 0.5) * all.length) / spots.length)]).sort((p, q) => xy[2 * p] - xy[2 * q]);
      spots.forEach(([x, y], k) => { const i = from[k]; out.set([xy[2 * i] / 65535, xy[2 * i + 1] / 65535, x + d.left - a.left, y + d.top - a.top, inks[i]], 5 * k); });
      gl.bindBuffer(gl.ARRAY_BUFFER, set.buf); gl.bufferData(gl.ARRAY_BUFFER, out, gl.DYNAMIC_DRAW);
      set.n = spots.length; set.size = Math.max(1.4, step * 0.86);
    };
    paint = () => {
      const [x, y, w, h] = place();
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform4f(u.at, x, y, 0, 0); gl.uniform2f(u.slide, w, h);
      const put = (set, t, fade) => { if (!set.n || fade <= 0) return; gl.bindVertexArray(set.vao); gl.uniform1f(u.t, t); gl.uniform1f(u.size, set.size); gl.uniform1f(u.fade, fade); gl.drawArrays(gl.POINTS, 0, set.n); };
      if (started) put(sets[1 - now], 1, 1 - t * 3.5);
      put(sets[now], t, 1);
    };
    const run = (stamp) => { t = Math.min(1, Math.max(0, stamp - started) / 1400); paint(); frame = t < 1 ? requestAnimationFrame(run) : 0; };
    // before anyone draws, the whole slide's number rises with the scroll
    const rise = () => {
      if (started) return;
      const b = digits.getBoundingClientRect(), v = still ? 1 : Math.min(1, Math.max(0, (innerHeight * 1.05 - b.top) / (b.height + innerHeight * 0.45)));
      if (v !== t) { t = v; if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(); }); }
    };
    show = (found, first) => {
      if (!first) { now = 1 - now; started = performance.now(); cancelAnimationFrame(frame); frame = 0; }
      last = found; fill(sets[now], found);
      if (first) rise(); else if (still) { t = 1; paint(); } else { t = 0; frame = requestAnimationFrame(run); }
    };
    let width = 0;
    new ResizeObserver(() => {
      const b = el.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(b.width * dpr); canvas.height = Math.round(b.height * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform2f(u.view, b.width, b.height); gl.uniform1f(u.dpr, dpr);
      if (last && b.width !== width) fill(sets[now], last);
      width = b.width; trace(); paint();
    }).observe(el);
    addEventListener("scroll", rise, { passive: true });
  }

  let loop = null;
  const trace = () => {
    if (!loop) return;
    const b = slice.getBoundingClientRect();
    path.setAttribute("d", `M${loop.map(([x, y]) => `${(x * b.width).toFixed(1)} ${(y * b.height).toFixed(1)}`).join("L")}Z`);
  };
  const everything = { total: meta.total, tested: 0, cells: () => Array.from({ length: meta.total }, (_, i) => i) };
  show(everything, true);

  // points closer together than two pixels add work and nothing else
  const thin = (p) => { const w = slice.clientWidth, h = w / meta.aspect; let [a, b] = [9, 9]; return p.filter(([x, y]) => Math.hypot((x - a) * w, (y - b) * h) >= 2 && ([a, b] = [x, y])); };
  for (let k = 0; k < 12; k++) tally(rough(0.1 + k * 0.07, 0.5, 0.08, meta.aspect, k));      // so the first real count isn't slowed by the browser compiling it

  function count(shape) {
    loop = thin(shape); trace();
    const t0 = performance.now(), found = tally(loop), ms = performance.now() - t0;
    if (!found.total) { told.textContent = "No cells in there. Try a brighter part of the slice."; send.hidden = true; return; }
    const one = found.total === 1;
    told.textContent = `${fmt(found.total)} cell${one ? "" : "s"} inside your loop, counted in ${ms < 0.1 ? "under 0.1" : ms.toFixed(1)} ms. Only the ${fmt(found.tested)} near your line had to be checked.`;
    send.href = `mailto:hi2002vinayakgarg@gmail.com?subject=${encodeURIComponent(`I circled ${fmt(found.total)} cell${one ? "" : "s"} on your site`)}`;
    send.textContent = one ? "Email me about it" : "Email me about them"; send.hidden = false;
    show(found);
  }

  const at = (e) => { const b = slice.getBoundingClientRect(); return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height]; };
  const long = (p) => { const b = slice.getBoundingClientRect(); let d = 0; for (let k = 1; k < p.length; k++) d += Math.hypot((p[k][0] - p[k - 1][0]) * b.width, (p[k][1] - p[k - 1][1]) * b.height); return d; };
  let drawing = null;
  slice.addEventListener("pointerdown", (e) => { if (e.button) return; slice.setPointerCapture(e.pointerId); drawing = [at(e)]; });
  slice.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    for (const m of e.getCoalescedEvents?.() ?? [e]) drawing.push(at(m));
    if (long(drawing) > 10) { loop = drawing; trace(); }
  });
  slice.addEventListener("pointerup", (e) => {
    if (!drawing) return;
    const p = drawing; drawing = null;
    if (long(p) > 40) count(p);
    else { const b = slice.getBoundingClientRect(), [x, y] = at(e); count(rough(x, y, 70 / b.width, meta.aspect, x * 40)); }
  });
  slice.addEventListener("pointercancel", () => { drawing = null; });
  $(".pick").addEventListener("click", () => {
    const b = slice.getBoundingClientRect(), r = Math.min(150, innerWidth * 0.24) / b.width;
    const lo = (r * b.width * 1.3 - b.left) / b.width, hi = (innerWidth - r * b.width * 1.3 - b.left) / b.width;
    const seen = []; for (let i = 0; i < 4000; i++) { const x = xy[2 * i] / 65535, y = xy[2 * i + 1] / 65535; if (x > lo && x < hi && y > 0.2 && y < 0.8) seen.push([x, y]); }
    const [x, y] = seen[Math.floor(Math.random() * seen.length)];
    count(rough(x, y, r, meta.aspect, Math.random() * 6));
  });
}
