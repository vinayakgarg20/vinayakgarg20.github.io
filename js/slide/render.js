// WebGL2 compositing for a multichannel fluorescence pyramid, drawn as ink on paper: each channel's
// signal darkens the paper towards that channel's ink colour, with its own contrast window. Tiles are
// drawn coarse to fine, so a coarser level shows until the finer tiles arrive. A second pass draws
// the same slide magnified inside a circle (the lens).
import { tileKey } from "./pyramid.js";

const VS = `#version 300 es
in vec2 aPos;
uniform vec4 uRect;      // tile rect on screen, device px: x, y, w, h
uniform vec4 uUV;        // part of the texture to use: u0, v0, u1, v1
uniform vec2 uView;      // canvas size, device px
out vec2 vUV;
void main() {
  vec2 p = uRect.xy + aPos * uRect.zw;
  vUV = mix(uUV.xy, uUV.zw, aPos);
  gl_Position = vec4(p / uView * 2.0 - 1.0, 0.0, 1.0) * vec4(1, -1, 1, 1);
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 vUV;
uniform sampler2D uT0, uT1, uT2, uT3;
uniform vec4 uOn;                 // 1 if the channel is drawn
uniform vec4 uLo, uHi;            // contrast window, 0..1
uniform vec3 uInk0, uInk1, uInk2, uInk3;
uniform vec4 uStrength;
uniform vec3 uPaper;
uniform vec3 uLens;               // centre x, y (device px, from top) and radius; radius 0 = no lens
uniform float uViewH;
out vec4 colour;
float s(sampler2D t, float i) {
  return clamp((texture(t, vUV).r - uLo[int(i)]) / max(0.001, uHi[int(i)] - uLo[int(i)]), 0.0, 1.0);
}
void main() {
  if (uLens.z > 0.0) {
    vec2 p = vec2(gl_FragCoord.x, uViewH - gl_FragCoord.y);
    if (distance(p, uLens.xy) > uLens.z) discard;
  }
  vec3 c = uPaper;
  if (uOn.x > 0.5) c *= mix(vec3(1.0), uInk0, s(uT0, 0.0) * uStrength.x);
  if (uOn.y > 0.5) c *= mix(vec3(1.0), uInk1, s(uT1, 1.0) * uStrength.y);
  if (uOn.z > 0.5) c *= mix(vec3(1.0), uInk2, s(uT2, 2.0) * uStrength.z);
  if (uOn.w > 0.5) c *= mix(vec3(1.0), uInk3, s(uT3, 3.0) * uStrength.w);
  colour = vec4(c, 1.0);
}`;

export function createRenderer(canvas) {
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
  gl.bindAttribLocation(prog, 0, "aPos");
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "link");
  gl.useProgram(prog);
  gl.bindVertexArray(gl.createVertexArray());
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const U = {};
  for (const k of ["uRect", "uUV", "uView", "uT0", "uT1", "uT2", "uT3", "uOn", "uLo", "uHi", "uInk0", "uInk1", "uInk2", "uInk3", "uStrength", "uPaper", "uLens", "uViewH"]) {
    U[k] = gl.getUniformLocation(prog, k);
  }
  ["uT0", "uT1", "uT2", "uT3"].forEach((k, i) => gl.uniform1i(U[k], i));
  // a 1x1 black texture stands in for channels that are switched off
  const blank = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, blank);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  return { gl, U, blank };
}

// style: { paper:[r,g,b], channels:[{on, lo, hi, ink:[r,g,b], strength}] }
export function setStyle(R, style) {
  const { gl, U } = R;
  const ch = style.channels;
  const v = (f) => [0, 1, 2, 3].map((i) => (ch[i] ? f(ch[i]) : 0));
  gl.uniform4fv(U.uOn, v((c) => (c.on ? 1 : 0)));
  gl.uniform4fv(U.uLo, v((c) => c.lo));
  gl.uniform4fv(U.uHi, v((c) => c.hi));
  gl.uniform4fv(U.uStrength, v((c) => c.strength));
  ["uInk0", "uInk1", "uInk2", "uInk3"].forEach((k, i) => gl.uniform3fv(U[k], ch[i] ? ch[i].ink : [1, 1, 1]));
  gl.uniform3fv(U.uPaper, style.paper);
}

// Draw one view. cam: { s (screen px per slide px, CSS), ox, oy (CSS px of slide origin) }.
// active: channel indices that are on. lens: null or { x, y, r } in CSS px. Returns the tile wish list.
export function drawView(R, loader, P, cam, active, dpr, W, H, lens) {
  const { gl, U } = R;
  gl.uniform2f(U.uView, W * dpr, H * dpr);
  gl.uniform1f(U.uViewH, H * dpr);
  const want = [];
  const pass = (c, lensU) => {
    gl.uniform3fv(U.uLens, lensU);
    const x0 = -c.ox / c.s, y0 = -c.oy / c.s, x1 = (W - c.ox) / c.s, y1 = (H - c.oy) / c.s;
    const ideal = Math.max(0, Math.min(P.levels.length - 1, Math.floor(Math.log2(Math.max(1, 1 / (c.s * dpr))))));
    for (let z = P.levels.length - 1; z >= ideal; z--) {
      const L = P.levels[z], span = 2 ** z * P.tile;
      const q0 = Math.max(0, Math.floor(x0 / span)), q1 = Math.min(L.cols - 1, Math.floor(x1 / span));
      const r0 = Math.max(0, Math.floor(y0 / span)), r1 = Math.min(L.rows - 1, Math.floor(y1 / span));
      for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) {
        const t = { z, x: q, y: r };
        let ok = true;
        const texs = [];
        for (const ch of active) {
          const k = tileKey(`c${ch}`, t);
          const tex = loader.has(k);
          if (!tex) { ok = false; if (z === ideal || z === P.levels.length - 1) want.push({ key: k, z, d: 0, cx: (q + 0.5) * span, cy: (r + 0.5) * span }); }
          texs[ch] = tex;
        }
        if (!ok || !active.length) continue;
        const sz = loader.size(tileKey(`c${active[0]}`, t));
        const pw = sz[0] * 2 ** z, ph = sz[1] * 2 ** z;
        for (let i = 0; i < 4; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, texs[i] || R.blank); }
        gl.uniform4f(U.uRect, (c.ox + q * span * c.s) * dpr, (c.oy + r * span * c.s) * dpr, pw * c.s * dpr, ph * c.s * dpr);
        gl.uniform4f(U.uUV, 0, 0, 1, 1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
  };
  gl.viewport(0, 0, W * dpr, H * dpr);
  pass(cam, [0, 0, 0]);
  if (lens) {
    // the lens magnifies around the pointer: the slide point under it stays under it
    const k = lens.k;
    const lc = { s: cam.s * k, ox: lens.x - (lens.x - cam.ox) * k, oy: lens.y - (lens.y - cam.oy) * k };
    pass(lc, [lens.x * dpr, lens.y * dpr, lens.r * dpr]);
    lens.cam = lc;
  }
  // nearest the centre of the view (or the lens) first
  const fx = lens ? (lens.x - cam.ox) / cam.s : (W / 2 - cam.ox) / cam.s, fy = lens ? (lens.y - cam.oy) / cam.s : (H / 2 - cam.oy) / cam.s;
  for (const w of want) w.d = (w.cx - fx) ** 2 + (w.cy - fy) ** 2 - (w.z === P.levels.length - 1 ? 1e15 : 0);
  want.sort((a, b) => a.d - b.d);
  return want;
}
