// The slide viewer: one camera over a multichannel tile pyramid, a WebGL layer for the image, a 2D
// layer on top for cells and labels, and a magnifier that follows the mouse. Chapters of the page
// switch its mode; a mode can draw on the overlay, react to clicks and own the readout.
import { loadPyramid, TileLoader } from "./pyramid.js";
import { createRenderer, drawView, setStyle } from "./render.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export async function createViewer(host, { base, reduce }) {
  const P = await loadPyramid(base);
  const glCanvas = host.querySelector("canvas.slide");
  const overlay = host.querySelector("canvas.over");
  const R = createRenderer(glCanvas);
  if (!R) throw new Error("WebGL2 is not available");
  const ctx = overlay.getContext("2d");
  const loader = new TileLoader(R.gl, P);

  const ZMAX = 2 ** (P.levels.length - 1) * 2;   // up to 2 screen px per level-0 px
  const state = {
    W: 0, H: 0, dpr: 1,
    cam: { x: P.width / 2, y: P.height / 2, z: 1 },
    goal: { x: P.width / 2, y: P.height / 2, z: 1 },
    pointer: null, lensOn: true, lensK: 4, lensR: 110,
    drag: null, mode: null, dirty: true, visible: true, last: 0,
    channels: P.channels.map((c, i) => ({ on: true, lo: 0.04, hi: i === 0 ? 0.75 : 0.85, strength: 0.85, accent: false })),
    accent: Math.min(2, P.channels.length - 1),   // the membrane stain: it draws the cell borders
  };
  const listeners = new Set();
  const emit = () => listeners.forEach((f) => f(api));

  const fit = () => Math.min(state.W / P.width, state.H / P.height) * 0.96;
  const scale = (c = state.cam) => fit() * c.z;
  const camOf = (c = state.cam) => { const s = scale(c); return { s, ox: state.W / 2 - c.x * s, oy: state.H / 2 - c.y * s }; };
  const toSlide = (px, py, c = state.cam) => { const v = camOf(c); return { x: (px - v.ox) / v.s, y: (py - v.oy) / v.s }; };
  const toScreen = (x, y, c = state.cam) => { const v = camOf(c); return { x: v.ox + x * v.s, y: v.oy + y * v.s }; };
  const clampCam = (c) => {
    c.z = clamp(c.z, 1, ZMAX);
    c.x = clamp(c.x, 0, P.width); c.y = clamp(c.y, 0, P.height);
  };

  function style() {
    const ink = hex(css("--ink")), stain = hex(css("--stain")), ink3 = hex(css("--ink-3"));
    setStyle(R, {
      paper: hex(css("--paper")),
      channels: state.channels.map((c, i) => ({
        on: c.on, lo: c.lo, hi: c.hi,
        // DAPI in full ink; the highlighted channel in the accent; the rest in soft grey ink
        ink: i === state.accent ? stain : i === 0 ? ink : ink3,
        strength: i === state.accent ? 0.95 : i === 0 ? c.strength : c.strength * 0.55,
      })),
    });
    state.dirty = true;
  }

  function resize() {
    const r = host.getBoundingClientRect();
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.W = r.width; state.H = r.height;
    for (const c of [glCanvas, overlay]) { c.width = Math.round(r.width * state.dpr); c.height = Math.round(r.height * state.dpr); }
    state.dirty = true;
  }

  function zoomAt(px, py, factor) {
    const before = toSlide(px, py, state.goal);
    state.goal.z = clamp(state.goal.z * factor, 1, ZMAX);
    const s = scale(state.goal);
    state.goal.x = before.x - (px - state.W / 2) / s;
    state.goal.y = before.y - (py - state.H / 2) / s;
    clampCam(state.goal);
  }

  function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (t - (state.last || t)) / 1000);
    state.last = t;
    if (!state.visible || !state.W) return;
    const c = state.cam, g = state.goal;
    const k = reduce ? 1 : Math.min(1, dt * (state.drag && state.drag.on ? 24 : 9));
    const moving = Math.abs(g.x - c.x) * scale() > 0.2 || Math.abs(g.y - c.y) * scale() > 0.2 || Math.abs(Math.log(g.z / c.z)) > 1e-3;
    if (moving) {
      c.x += (g.x - c.x) * k; c.y += (g.y - c.y) * k;
      c.z = Math.exp(Math.log(c.z) + (Math.log(g.z) - Math.log(c.z)) * k);
      state.dirty = true;
    }
    const busy = state.mode && state.mode.animating && state.mode.animating(t);
    if (!state.dirty && !busy) return;
    state.dirty = false;
    draw(t);
  }

  function lensNow() {
    if (!state.lensOn || !state.pointer || state.drag?.on || state.mode?.noLens) return null;
    const r = Math.min(state.lensR, state.W * 0.28);
    return { x: state.pointer.x, y: state.pointer.y, r, k: Math.min(state.lensK, ZMAX / state.cam.z) };
  }

  function draw(t) {
    const v = camOf();
    const active = state.channels.map((c, i) => (c.on ? i : -1)).filter((i) => i >= 0);
    loader.frame++;
    const lens = lensNow();
    // the camera inside the lens: same point under the cursor, k times the scale
    if (lens) lens.cam = { s: v.s * lens.k, ox: lens.x - (lens.x - v.ox) * lens.k, oy: lens.y - (lens.y - v.oy) * lens.k };
    const gl = R.gl;
    const paper = hex(css("--paper"));
    gl.clearColor(paper[0], paper[1], paper[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const want = drawView(R, loader, P, v, active, state.dpr, state.W, state.H, lens && lens.k > 1.05 ? lens : null);
    loader.want(want.slice(0, 64));
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    ctx.clearRect(0, 0, state.W, state.H);
    const view = { ...v, W: state.W, H: state.H, z: state.cam.z, lens, t, P, toScreen, toSlide, ctx };
    if (state.mode && state.mode.draw) state.mode.draw(view);
    if (lens) {
      ctx.save();
      ctx.strokeStyle = css("--ink"); ctx.lineWidth = 1.25;
      ctx.beginPath(); ctx.arc(lens.x, lens.y, lens.r, 0, Math.PI * 2); ctx.stroke();
      ctx.font = `500 10.5px ${css("--mono")}`; ctx.fillStyle = css("--ink-2");
      ctx.fillText(`×${lens.k.toFixed(lens.k < 2 ? 1 : 0)}`, lens.x + lens.r * 0.72, lens.y + lens.r * 0.92);
      ctx.restore();
    }
    emit();
  }

  // ---- input ----
  const local = (e) => { const r = overlay.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  overlay.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (e.pointerType === "touch") { state.pointer = local(e); state.dirty = true; return; }  // touch scrolls the page; press shows the lens
    state.drag = { ...local(e), x0: state.goal.x, y0: state.goal.y, on: false };
    overlay.setPointerCapture(e.pointerId);
  });
  overlay.addEventListener("pointermove", (e) => {
    const p = local(e);
    if (e.pointerType !== "touch" || state.pointer) state.pointer = p;
    state.dirty = true;
    const d = state.drag;
    if (!d) return;
    if (!d.on) {
      if (Math.hypot(p.x - d.x, p.y - d.y) < 4) return;   // a click with a wobble doesn't pan
      d.on = true; host.classList.add("dragging");
    }
    const s = scale(state.goal);
    state.goal.x = d.x0 - (p.x - d.x) / s;
    state.goal.y = d.y0 - (p.y - d.y) / s;
    clampCam(state.goal);
  });
  const end = (e) => {
    const d = state.drag;
    state.drag = null; host.classList.remove("dragging");
    if (e.pointerType === "touch") { state.pointer = null; state.dirty = true; return; }
    if (d && !d.on && e.type === "pointerup" && state.mode && state.mode.click) {
      const p = local(e);
      state.mode.click(toSlide(p.x, p.y), p, api);
      state.dirty = true;
    }
  };
  overlay.addEventListener("pointerup", end);
  overlay.addEventListener("pointercancel", end);
  overlay.addEventListener("pointerleave", () => { state.pointer = null; state.dirty = true; });
  overlay.addEventListener("wheel", (e) => {
    // a plain wheel scrolls the page; pinch (ctrl + wheel) or Cmd/Ctrl + scroll zooms
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const p = local(e);
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    // trackpads send many small deltas, followed in proportion; a mouse notch is one fixed step
    const step = Math.abs(dy) >= 50 ? Math.sign(dy) * Math.log(1.25) : dy * 0.006;
    zoomAt(p.x, p.y, Math.exp(-step));
  }, { passive: false });

  loader.onLoad = () => { state.dirty = true; };
  new ResizeObserver(resize).observe(host);
  new IntersectionObserver(([e]) => { state.visible = e.isIntersecting; if (e.isIntersecting) state.dirty = true; }).observe(host);
  resize(); style();
  requestAnimationFrame(frame);

  const api = {
    P, loader, state, fit, scale, toSlide, toScreen, ZMAX,
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    redraw() { state.dirty = true; },
    restyle: style,
    setMode(m) {
      if (state.mode === m) return;
      if (state.mode && state.mode.exit) state.mode.exit(api);
      state.mode = m;
      if (m && m.enter) m.enter(api);
      state.dirty = true;
    },
    // fly to a slide rectangle
    show(x, y, w, h) {
      const z = clamp(Math.min(P.width / w, P.height / h), 1, ZMAX);
      Object.assign(state.goal, { x: x + w / 2, y: y + h / 2, z });
      clampCam(state.goal);
      if (reduce) Object.assign(state.cam, state.goal);
    },
    zoomBy(f) { zoomAt(state.W / 2, state.H / 2, f); },
    setChannel(i, on) { state.channels[i].on = on; style(); },
    setAccent(i) { state.accent = i; style(); },
    setLens(on) { state.lensOn = on; state.dirty = true; },
  };
  return api;
}
