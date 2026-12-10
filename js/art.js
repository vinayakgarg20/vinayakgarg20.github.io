// The work plates: still prints made from the same CC0 slide as the hero, which come alive under the
// mouse. Each plate has a base print (tone, ink on white) that a WebGL shader turns into grain on
// paper, and a crisp layer on top for whatever follows the pointer: a view, a lens, an outline.
//
// As a plate scrolls into view it develops like a progressive render: each pixel gets its first
// sample at its own random moment, the early samples are noisy, and the noise settles until the print
// is clean once three quarters of it is in view. It follows the scroll, so scrolling back undoes it.
// The noise is fixed per plate, so nothing boils. Reduced motion, or no WebGL 2: the finished print.
(() => {
  "use strict";
  const canvases = [...document.querySelectorAll("canvas[data-art]")];
  if (!canvases.length) return;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const theme = () => ({
    paper: VG.css("--paper"), ink: VG.css("--ink"), ink2: VG.css("--ink-2"), ink3: VG.css("--ink-3"),
    stain: VG.css("--stain"), mono: VG.css("--mono"),
  });
  const text = (ctx, t, s, x, y, o = {}) => {
    ctx.font = `${o.weight || 500} ${o.size || 10.5}px ${t.mono}`;
    ctx.textAlign = o.align || "left";
    ctx.textBaseline = "alphabetic";
    ctx.lineWidth = 4; ctx.strokeStyle = t.paper; ctx.lineJoin = "round";
    ctx.strokeText(s, x, y);
    ctx.fillStyle = o.color || t.ink;
    ctx.fillText(s, x, y);
  };
  // fit a rectangle of source pixels into the plate, cropping to fill it
  const cover = (R, w, h) => {
    const s = Math.max(w / R.w, h / R.h);
    return { s, ox: (w - R.w * s) / 2 - R.x * s, oy: (h - R.h * s) / 2 - R.y * s };
  };
  const inPoly = (P, x, y) => {
    let inside = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const [xi, yi] = P[i], [xj, yj] = P[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  // screen positions of the nuclei inside a slide rectangle, kept once per layout
  const project = (D, R, s, ox, oy, every = 1) => {
    const out = [];
    for (let i = 0; i < D.n; i += every) {
      const x = D.xy[2 * i], y = D.xy[2 * i + 1];
      if (x < R.x || x > R.x + R.w || y < R.y || y > R.y + R.h) continue;
      out.push(ox + x * s, oy + y * s);
    }
    return Float32Array.from(out);
  };

  // ---------------- the four plates ----------------
  // base(): the print, drawn once per size. overlay(): the live layer, drawn when the pointer moves.
  // `at` is the smoothed pointer in CSS pixels, or null at rest.

  // 1. Zarr: a view only fetches the chunks it touches
  const zarr = {
    need: ["nuclei"],
    tag: "Zarr · chunked reads · move the view",
    base(tone, w, h, t, A, st) {
      const R = { x: 6300, y: 450, w: 5000, h: 3800 };
      const { s, ox, oy } = cover(R, w, h);
      Object.assign(st, { R, s, ox, oy, cols: 14, rows: 11 });
      st.cw = (R.w / st.cols) * s; st.ch = (R.h / st.rows) * s;
      st.gx = ox + R.x * s; st.gy = oy + R.y * s;
      st.pts = project(A.nuclei, R, s, ox, oy);
      st.r = Math.max(0.65, 3.2 * s * 0.5);
      tone.fillStyle = "#000"; tone.globalAlpha = 0.2;
      for (let i = 0; i < st.pts.length; i += 2) tone.fillRect(st.pts[i] - st.r, st.pts[i + 1] - st.r, st.r * 2, st.r * 2);
      tone.globalAlpha = 0.2; tone.lineWidth = 1; tone.strokeStyle = "#000";
      tone.beginPath();
      for (let q = 0; q <= st.cols; q++) { const X = Math.round(st.gx + q * st.cw) + 0.5; tone.moveTo(X, 0); tone.lineTo(X, h); }
      for (let r = 0; r <= st.rows; r++) { const Y = Math.round(st.gy + r * st.ch) + 0.5; tone.moveTo(0, Y); tone.lineTo(w, Y); }
      tone.stroke(); tone.globalAlpha = 1;
      st.rest = { x: w * 0.47, y: h * 0.47 };
    },
    overlay(c, w, h, t, A, st, at) {
      const p = at || st.rest;
      const vw = st.cw * 4.2, vh = st.ch * 3.3;
      const vx = clamp(p.x - vw / 2, 0, w - vw), vy = clamp(p.y - vh / 2, 0, h - vh);
      const q0 = Math.floor((vx - st.gx) / st.cw), q1 = Math.floor((vx + vw - st.gx) / st.cw);
      const r0 = Math.floor((vy - st.gy) / st.ch), r1 = Math.floor((vy + vh - st.gy) / st.ch);
      const fx = st.gx + q0 * st.cw, fy = st.gy + r0 * st.ch, fw = (q1 - q0 + 1) * st.cw, fh = (r1 - r0 + 1) * st.ch;
      // the fetched chunks, in ink
      c.fillStyle = t.paper; c.globalAlpha = 0.55; c.fillRect(fx, fy, fw, fh); c.globalAlpha = 1;
      c.fillStyle = t.ink; c.globalAlpha = 0.6;
      const d = st.r * 1.4;
      for (let i = 0; i < st.pts.length; i += 2) {
        const x = st.pts[i], y = st.pts[i + 1];
        if (x >= fx && x < fx + fw && y >= fy && y < fy + fh) c.fillRect(x - d / 2, y - d / 2, d, d);
      }
      c.globalAlpha = 1;
      c.strokeStyle = t.ink; c.lineWidth = 1; c.setLineDash([3, 3]);
      c.strokeRect(Math.round(fx) + 0.5, Math.round(fy) + 0.5, Math.round(fw), Math.round(fh));
      c.setLineDash([]);
      c.strokeStyle = t.stain; c.lineWidth = 2;
      c.strokeRect(vx, vy, vw, vh);
      const n = (q1 - q0 + 1) * (r1 - r0 + 1);
      text(c, t, "view", vx + 6, vy + 15, { color: t.stain });
      const ly = fy + fh + 16 < h - 6 ? fy + fh + 16 : fy - 8;
      text(c, t, `${n} of ${st.cols * st.rows} chunks fetched`, clamp(fx, 8, w - 190), ly, { weight: 400 });
    },
  };

  // 2. Xenium viewer: one render budget. A fair sample zoomed out, every cell zoomed in.
  const xenium = {
    need: ["nuclei"],
    tag: "Render budget · move the lens",
    base(tone, w, h, t, A, st) {
      const R = { x: 300, y: 3250, w: 3900, h: 3900 };
      const { s, ox, oy } = cover(R, w, h);
      const D = A.nuclei;
      Object.assign(st, { R, s, ox, oy, D, k: 3.2 });
      st.dot = Math.max(0.7, 3.2 * s * 0.5);
      // the first tenth of the points is a fair sample, because they are stored shuffled
      const sample = project(D, { x: -1e9, y: -1e9, w: 2e9, h: 2e9 }, s, ox, oy, 1).subarray(0, Math.floor(D.n * 0.1) * 2);
      tone.fillStyle = "#000"; tone.globalAlpha = 0.85;
      for (let i = 0; i < sample.length; i += 2) tone.fillRect(sample[i] - st.dot / 2, sample[i + 1] - st.dot / 2, st.dot, st.dot);
      tone.globalAlpha = 1;
      st.lensR = Math.min(w, h) * 0.22;
      st.rest = { x: clamp(ox + 2150 * s, st.lensR + 12, w - st.lensR - 12), y: clamp(oy + 5200 * s, st.lensR + 12, h - st.lensR - 12) };
    },
    overlay(c, w, h, t, A, st, at) {
      const p = at || st.rest, L = st.lensR, D = st.D, s = st.s, k = st.k;
      // the slide point under the lens centre, then every nucleus near it, magnified
      const cx = (p.x - st.ox) / s, cy = (p.y - st.oy) / s, half = L / (s * k);
      c.save();
      c.beginPath(); c.arc(p.x, p.y, L, 0, 6.2832); c.clip();
      c.fillStyle = t.paper; c.fillRect(p.x - L, p.y - L, L * 2, L * 2);
      c.fillStyle = t.ink; c.globalAlpha = 0.85;
      const rr = Math.max(1, 3.2 * s * k * 0.5);
      let n = 0;
      c.beginPath();
      for (let i = 0; i < D.n; i++) {
        const x = D.xy[2 * i], y = D.xy[2 * i + 1];
        if (Math.abs(x - cx) > half || Math.abs(y - cy) > half) continue;
        const X = p.x + (x - cx) * s * k, Y = p.y + (y - cy) * s * k;
        c.moveTo(X + rr, Y); c.arc(X, Y, rr, 0, 6.2832);
        if (Math.hypot(X - p.x, Y - p.y) <= L) n++;
      }
      c.fill();
      c.restore();
      c.strokeStyle = t.stain; c.lineWidth = 2;
      c.beginPath(); c.arc(p.x, p.y, L, 0, 6.2832); c.stroke();
      const lx = p.x + L * 0.72, ly = p.y + L * 0.95;
      text(c, t, `every cell · ${n}`, clamp(lx, 8, w - 120), clamp(ly, 20, h - 8), { color: t.stain });
      text(c, t, "outside: a fair sample", 12, h - 12, { weight: 400 });
    },
  };

  // 3. Magic Annotator: click a duct, get its outline
  const magic = {
    need: ["duct", "ductMeta"],
    tag: "Click a duct · illustration",
    click: true,
    base(tone, w, h, t, A, st) {
      const M = A.ductMeta, im = A.duct;
      const main = M.regions[M.main];
      const c0 = main.reduce((m, p) => [m[0] + p[0] / main.length, m[1] + p[1] / main.length], [0, 0]);
      const s = Math.max(w / M.w, h / M.h) * 1.05;
      const ox = clamp(w / 2 - c0[0] * s, w - M.w * s, 0), oy = clamp(h / 2 - c0[1] * s, h - M.h * s, 0);
      Object.assign(st, { M, s, ox, oy });
      tone.drawImage(im, ox, oy, M.w * s, M.h * s);
      // to grey, with a curve so the stain reads as ink density without going black
      const g = tone.getImageData(0, 0, tone.canvas.width, tone.canvas.height), a = g.data;
      for (let i = 0; i < a.length; i += 4) {
        const L = (0.3 * a[i] + 0.59 * a[i + 1] + 0.11 * a[i + 2]) / 255;
        const v = Math.round(255 * (0.18 + 0.82 * Math.pow(clamp((L - 0.15) / 0.8, 0, 1), 0.9)));
        a[i] = a[i + 1] = a[i + 2] = v;
      }
      tone.putImageData(g, 0, 0);
      if (st.active === undefined) { st.active = M.main; st.t0 = -1e9; }
    },
    onClick(st, x, y, now) {
      const ix = (x - st.ox) / st.s, iy = (y - st.oy) / st.s;
      const hit = st.M.regions.findIndex((P) => inPoly(P, ix, iy));
      if (hit >= 0) { st.active = hit; st.t0 = now; st.miss = null; }
      else st.miss = { x, y, t0: now };
    },
    overlay(c, w, h, t, A, st, at, now) {
      const P = st.M.regions[st.active];
      const k = ease((now - st.t0) / 650);              // the outline draws itself after a click
      const pts = P.map((p) => [st.ox + p[0] * st.s, st.oy + p[1] * st.s]);
      let len = 0;
      const seg = pts.map((p, i) => { const q = pts[(i + 1) % pts.length]; const d = Math.hypot(q[0] - p[0], q[1] - p[1]); len += d; return d; });
      let want = k * len;
      c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
      for (let i = 0; i < pts.length && want > 0; i++) {
        const q = pts[(i + 1) % pts.length], f = Math.min(1, want / seg[i]);
        c.lineTo(pts[i][0] + (q[0] - pts[i][0]) * f, pts[i][1] + (q[1] - pts[i][1]) * f);
        want -= seg[i];
      }
      if (k >= 1) {
        c.closePath();
        c.fillStyle = t.stain; c.globalAlpha = 0.18; c.fill(); c.globalAlpha = 1;
      }
      c.lineJoin = "round";
      c.strokeStyle = t.paper; c.lineWidth = 5; c.stroke();
      c.strokeStyle = t.stain; c.lineWidth = 2.25; c.stroke();
      if (at) {
        c.strokeStyle = t.stain; c.lineWidth = 1.5;
        c.beginPath(); c.arc(at.x, at.y, 9, 0, 6.2832); c.stroke();
        c.beginPath(); c.moveTo(at.x - 4, at.y); c.lineTo(at.x + 4, at.y); c.moveTo(at.x, at.y - 4); c.lineTo(at.x, at.y + 4); c.stroke();
      }
      if (st.miss && now - st.miss.t0 < 1400) {
        c.globalAlpha = 1 - clamp((now - st.miss.t0 - 900) / 500, 0, 1);
        text(c, t, "no duct here", st.miss.x + 12, st.miss.y - 10, { color: t.ink });
        c.globalAlpha = 1;
      }
      text(c, t, k < 1 ? "outlining…" : "click any white duct", 12, h - 12, { weight: 400 });
      return k < 1 || (st.miss && now - st.miss.t0 < 1400);
    },
  };

  // 4. Pipelines: the same four tiles, decoded two ways
  const pipeline = {
    need: ["overview"],
    tag: "Read amplification · point at a tile",
    base(tone, w, h, t, A, st) {
      const im = A.overview;
      const cols = 20, rows = 14;
      const narrow = w < 380, gap = Math.max(14, w * 0.05), top = narrow ? 58 : 40, bottom = 36;
      const pw = Math.min((w - gap * 3) / 2, (h - top - bottom) * (cols / rows));
      const ph = (pw * rows) / cols;
      const y0 = top + (h - top - bottom - ph) / 2;
      const xL = (w - pw * 2 - gap) / 2, xR = xL + pw + gap;
      const cell = pw / cols;
      const sw = im.width, sh = (sw * rows) / cols, sy = (im.height - sh) / 2;
      Object.assign(st, { im, cols, rows, pw, ph, y0, xL, xR, cell, sw, sh, sy, narrow });
      tone.drawImage(im, 0, sy, sw, sh, xL, y0, pw, ph);
      // rest on the darkest 2 x 2 window, so the decoded tiles show tissue rather than glass
      const dpr = tone.getTransform().a;
      const g = tone.getImageData(Math.round(xL * dpr), Math.round(y0 * dpr), Math.round(pw * dpr), Math.round(ph * dpr));
      const tw = g.width / cols, dark = [];
      for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
        let sum = 0, n = 0;
        for (let y = Math.floor(r * tw); y < Math.floor((r + 1) * tw); y += 2) for (let x = Math.floor(q * tw); x < Math.floor((q + 1) * tw); x += 2) {
          sum += 255 - g.data[(y * g.width + x) * 4 + 1]; n++;
        }
        dark[r * cols + q] = n ? sum / n : 0;
      }
      let best = { q: 13, r: 3, v: -1 };
      for (let r = 0; r < rows - 1; r++) for (let q = 0; q < cols - 1; q++) {
        const v = dark[r * cols + q] + dark[r * cols + q + 1] + dark[(r + 1) * cols + q] + dark[(r + 1) * cols + q + 1];
        if (v > best.v) best = { q, r, v };
      }
      tone.fillStyle = "#000"; tone.globalAlpha = 0.16; tone.fillRect(xL, y0, pw, ph); tone.globalAlpha = 1;
      for (const x of [xL, xR]) {
        tone.strokeStyle = "#000"; tone.globalAlpha = 0.25; tone.lineWidth = 1;
        tone.beginPath();
        for (let q = 0; q <= cols; q++) { const X = Math.round(x + q * cell) + 0.5; tone.moveTo(X, y0); tone.lineTo(X, y0 + ph); }
        for (let r = 0; r <= rows; r++) { const Y = Math.round(y0 + r * cell) + 0.5; tone.moveTo(x, Y); tone.lineTo(x + pw, Y); }
        tone.stroke(); tone.globalAlpha = 1;
      }
      st.rest = { q: best.q, r: best.r };
    },
    overlay(c, w, h, t, A, st, at) {
      let win = st.rest;
      if (at) {
        // the pointer may be over either plane; both show the same tiles
        const inR = at.x >= st.xR - st.cell, base = inR ? st.xR : st.xL;
        win = {
          q: clamp(Math.floor((at.x - base) / st.cell - 0.5), 0, st.cols - 2),
          r: clamp(Math.floor((at.y - st.y0) / st.cell - 0.5), 0, st.rows - 2),
        };
      }
      const u = st.sw / st.cols;
      c.imageSmoothingQuality = "high";
      c.drawImage(st.im, win.q * u, st.sy + win.r * u, u * 2, u * 2, st.xR + win.q * st.cell, st.y0 + win.r * st.cell, st.cell * 2, st.cell * 2);
      for (const x of [st.xL, st.xR]) {
        c.strokeStyle = t.stain; c.lineWidth = 2;
        c.strokeRect(x + win.q * st.cell, st.y0 + win.r * st.cell, st.cell * 2, st.cell * 2);
      }
      const all = st.cols * st.rows;
      // on a narrow plate the count goes under the name instead of beside it
      const ny = st.y0 - (st.narrow ? 26 : 12);
      const cx = (x) => (st.narrow ? x : x + st.pw), al = st.narrow ? "left" : "right";
      text(c, t, "old reader", st.xL, ny);
      text(c, t, `${all} tiles decoded`, cx(st.xL), st.y0 - 12, { align: al, weight: 400 });
      text(c, t, "tiled reader", st.xR, ny);
      text(c, t, "4 tiles decoded", cx(st.xR), st.y0 - 12, { align: al, weight: 400, color: t.stain });
      text(c, t, "one job, 12.4 TiB decoded for 159 GiB used", st.xL, st.y0 + st.ph + 22, { weight: 400 });
    },
  };

  const ARTS = { zarr, xenium, magic, pipeline };
  const LOADERS = {
    nuclei: () => VG.nuclei(),
    duct: () => VG.image("data/duct.jpg"),
    ductMeta: () => VG.json("data/duct.json"),
    overview: () => VG.image("data/cmu1-2300.jpg"),
  };

  // ---------------- grain, in a shader ----------------
  const VS = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;
  const FS = `#version 300 es
precision highp float;
uniform sampler2D tTone, tCrisp, tNoise;
uniform vec2 uRes;
uniform float uP;
uniform vec3 uPaper, uInk;
out vec4 colour;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 n = texelFetch(tNoise, ivec2(gl_FragCoord.xy), 0);
  float T = 1.0 - texture(tTone, uv).r;              // ink wanted here, 0 to 1
  // grain: a soft random threshold whose average is the tone, mixed half and half with the tone
  // itself, so light areas get scattered specks and dark areas fill in
  float w = clamp(2.0 * min(T, 1.0 - T), 0.04, 0.45);
  float B = clamp((T - n.r) / w + 0.5, 0.0, 1.0);
  float ink = clamp(0.55 * B * (0.65 + 0.35 * n.g) + 0.45 * T, 0.0, 1.0);
  // develop: each pixel's first sample lands at its own moment, then more samples arrive and the
  // estimate's noise shrinks like 1 / sqrt(samples) until it is exact
  float arrive = 0.42 * n.b;
  float shown = 0.0;
  if (uP > arrive) {
    float lp = clamp((uP - arrive) / (1.0 - arrive), 0.0, 1.0);
    float N = exp2(7.0 * lp);
    float z = (n.a + n.g - 1.0) * 2.45;               // roughly normal, from two fixed uniforms
    float est = clamp(ink * (1.0 + z * 1.4 / sqrt(N)) + step(n.a, 0.05 / N) * 0.35, 0.0, 1.0);
    ink = mix(est, ink, smoothstep(0.7, 1.0, lp));
    shown = smoothstep(0.0, 0.35, lp);
  } else {
    ink = 0.0;
  }
  vec3 c = mix(uPaper, uInk, ink);
  vec4 cr = texture(tCrisp, uv);
  c = mix(c, cr.rgb, cr.a * shown);
  colour = vec4(c, 1.0);
}`;

  function makeGL(canvas) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: true });
    if (!gl) return null;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.bindAttribLocation(prog, 0, "p");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "link");
    gl.useProgram(prog);
    gl.bindVertexArray(gl.createVertexArray());
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const U = {};
    for (const k of ["tTone", "tCrisp", "tNoise", "uRes", "uP", "uPaper", "uInk"]) U[k] = gl.getUniformLocation(prog, k);
    gl.uniform1i(U.tTone, 0); gl.uniform1i(U.tCrisp, 1); gl.uniform1i(U.tNoise, 2);
    const tex = () => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    return { gl, U, tTone: tex(), tCrisp: tex(), tNoise: tex() };
  }

  // ---------------- one plate ----------------
  function setup(canvas) {
    const art = ARTS[canvas.dataset.art];
    if (!art) return null;
    const box = canvas.parentElement;
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.setAttribute("aria-hidden", "true");
    tag.textContent = art.tag;
    box.appendChild(tag);
    box.classList.add("live", `live-${canvas.dataset.art}`);
    const P = {
      canvas, art, box, st: {}, G: null, ready: false, visible: false, p: -1, w: 0, h: 0, dpr: 1,
      target: null, at: null, dirty: true, busy: false, hold: canvas.hasAttribute("data-hold"), t0: 0,
    };
    try { P.G = makeGL(canvas); } catch (e) { P.G = null; }
    if (!P.G) P.ctx2d = canvas.getContext("2d");

    const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    box.addEventListener("pointermove", (e) => { P.target = local(e); if (!P.at) P.at = { ...P.target }; P.dirty = true; });
    box.addEventListener("pointerleave", () => { P.target = null; P.dirty = true; });
    if (art.click) {
      // the plate sits inside a link to the write-up; a click on this picture acts instead of navigating
      box.addEventListener("click", (e) => {
        e.preventDefault(); e.stopPropagation();
        if (!P.ready) return;
        const p = local(e);
        art.onClick(P.st, p.x, p.y, performance.now());
        P.dirty = true;
      });
    }
    return P;
  }

  async function prepare(P) {
    const assets = {};
    await Promise.all(P.art.need.map(async (k) => { assets[k] = await LOADERS[k](); }));
    P.assets = assets;
    paintBase(P);
    P.ready = true;
  }

  const layer = (W, H, dpr) => {
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { c, x };
  };

  // the print: drawn once per size and handed to the shader with a fresh, fixed noise
  function paintBase(P) {
    const r = P.canvas.getBoundingClientRect();
    P.dpr = Math.min(window.devicePixelRatio || 1, 2);
    P.w = Math.max(1, r.width); P.h = Math.max(1, r.height);
    const W = Math.round(P.w * P.dpr), H = Math.round(P.h * P.dpr);
    P.canvas.width = W; P.canvas.height = H;
    P.t = theme();
    const tone = layer(W, H, P.dpr);
    tone.x.fillStyle = "#fff"; tone.x.fillRect(0, 0, P.w, P.h);
    P.art.base(tone.x, P.w, P.h, P.t, P.assets, P.st);
    P.tone = tone;
    P.crisp = layer(W, H, P.dpr);
    if (P.G) {
      const { gl, U } = P.G;
      gl.viewport(0, 0, W, H);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, P.G.tTone);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tone.c);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      const bytes = new Uint8Array(W * H * 4);
      for (let o = 0; o < bytes.length; o += 65536) crypto.getRandomValues(bytes.subarray(o, o + 65536));
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, P.G.tNoise);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      gl.uniform2f(U.uRes, W, H);
      gl.uniform3fv(U.uPaper, rgb(P.t.paper));
      gl.uniform3fv(U.uInk, rgb(P.t.ink));
    }
    P.p = -1; P.dirty = true;
  }

  // the live layer: redrawn only when the pointer, a click animation or the reveal changes
  function render(P, p, now) {
    const c = P.crisp.x;
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, P.crisp.c.width, P.crisp.c.height); c.restore();
    P.busy = !!P.art.overlay(c, P.w, P.h, P.t, P.assets, P.st, P.at, now);
    if (!P.G) {
      const ctx = P.ctx2d;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = P.t.paper; ctx.fillRect(0, 0, P.canvas.width, P.canvas.height);
      ctx.globalCompositeOperation = "multiply"; ctx.drawImage(P.tone.c, 0, 0);
      ctx.globalCompositeOperation = "source-over"; ctx.drawImage(P.crisp.c, 0, 0);
      return;
    }
    const { gl, U } = P.G;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, P.G.tCrisp);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, P.crisp.c);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.uniform1f(U.uP, p);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function progress(P, now) {
    if (VG.reduce.matches || !P.G) return 1;
    if (P.hold) {
      if (!P.t0) P.t0 = now;
      return clamp((now - P.t0) / 1800, 0, 1);
    }
    const r = P.canvas.getBoundingClientRect(), vh = window.innerHeight;
    return clamp((vh - r.top) / (r.height * 0.75), 0, 1);
  }

  const plates = canvases.map(setup).filter(Boolean);
  plates.forEach((P) => {
    new IntersectionObserver(([e]) => { P.visible = e.isIntersecting; }, { rootMargin: "100px 0px" }).observe(P.canvas);
    prepare(P).catch(() => P.box.classList.add("failed"));
  });

  let last = 0;
  function tick(now) {
    requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    last = now;
    for (const P of plates) {
      if (!P.ready || !P.visible) continue;
      // the pointer glides, so following it feels calm rather than twitchy
      if (P.target && P.at) {
        const k = VG.reduce.matches ? 1 : Math.min(1, dt * 14);
        P.at.x += (P.target.x - P.at.x) * k; P.at.y += (P.target.y - P.at.y) * k;
        if (Math.abs(P.target.x - P.at.x) + Math.abs(P.target.y - P.at.y) > 0.3) P.dirty = true;
      } else if (!P.target && P.at) { P.at = null; P.dirty = true; }
      const p = progress(P, now);
      if (Math.abs(p - P.p) >= 0.002) { P.p = p; P.dirty = true; }
      if (!P.dirty && !P.busy) continue;
      P.dirty = false;
      render(P, P.p, now);
    }
  }
  requestAnimationFrame(tick);

  let rz = 0;
  window.addEventListener("resize", () => {
    clearTimeout(rz);
    rz = setTimeout(() => plates.forEach((P) => { if (P.ready) paintBase(P); }), 200);
  });
})();
