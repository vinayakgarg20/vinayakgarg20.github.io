// Hero: 110,622 nuclei from a CC0 slide, drawn the way a slide viewer draws a cell layer.
// Every frame gets a fixed budget of points. Zoomed out, the budget is a fair sample of the whole
// slide; zoomed in, every nucleus in view fits inside it. Past 3x the stained tissue fades in below
// the points, as tiles do in the viewer. The page reads complete without this file.
//
// Control: the slide tours on its own until you touch it. Dragging pans, pinch or Ctrl/Cmd + scroll
// zooms around the cursor, double-click zooms in, the slider zooms around the centre. Any of these
// stops the tour for good; only the play button starts it again. A plain scroll wheel scrolls the
// page, so the hero never traps someone reading down the page.
(() => {
  "use strict";
  const field = document.getElementById("field");
  if (!field) return;
  const canvas = field.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const slider = document.getElementById("zoom");
  const zoomOut = document.getElementById("zoom-out");
  const drawnOut = document.getElementById("drawn");
  const pauseBtn = document.getElementById("pause");

  const BUDGET = 30000;
  const ZMAX = 24;
  // places worth visiting, in slide pixels: the four sections and the folded edge of the top right one
  const STOPS = [
    { x: 7700, y: 2500, z: 5 },
    { x: 10050, y: 1650, z: 9 },
    { x: 2400, y: 5300, z: 4 },
    { x: 4150, y: 6350, z: 12 },
    { x: 7350, y: 1250, z: 16 },
  ];
  const SEG = [2.2, 3.2, 2.6, 3.0];   // rest out, fly in, hold, fly out

  let D = null;
  let tissue = null;
  let W = 0, H = 0, dpr = 1;
  const cam = { x: 0, y: 0, z: 1 };
  const goal = { x: 0, y: 0, z: 1 };
  let touring = !VG.reduce.matches;
  let visible = true;
  let tourT = 0, last = 0;
  let built = 0;                // points revealed so far on first load, so the slide arrives as samples
  let stopIndex = -1;
  let drag = null;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fit = () => Math.min(W / D.width, H / D.height) * 0.94;
  const clampCam = (c) => {
    c.z = Math.max(1, Math.min(ZMAX, c.z));
    c.x = Math.max(0, Math.min(D.width, c.x));
    c.y = Math.max(0, Math.min(D.height, c.y));
  };

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }

  function setTouring(on) {
    touring = on;
    pauseBtn.setAttribute("aria-pressed", String(!on));
    pauseBtn.textContent = on ? "pause" : "play";
    if (on) { tourT = 0; }
  }
  // the user has taken the wheel: the tour stops and stays stopped
  // the first touch stops the tour for good; only then does the target jump to where the camera is,
  // so a gesture already in progress keeps building on its own target instead of the lagging camera
  const takeOver = () => {
    if (!touring) return;
    setTouring(false);
    goal.x = cam.x; goal.y = cam.y; goal.z = cam.z;
  };

  function tour(dt) {
    tourT += dt;
    const total = SEG.reduce((a, b) => a + b, 0);
    if (stopIndex < 0 || tourT >= total) { tourT %= total; stopIndex = (stopIndex + 1) % STOPS.length; }
    const s = STOPS[stopIndex];
    const home = { x: D.width / 2, y: D.height / 2, z: 1 };
    const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
    let t = tourT, a = home, b = home, u = 0;
    if (t < SEG[0]) { a = b = home; }
    else if ((t -= SEG[0]) < SEG[1]) { a = home; b = s; u = t / SEG[1]; }
    else if ((t -= SEG[1]) < SEG[2]) { a = b = s; }
    else { t -= SEG[2]; a = s; b = home; u = Math.min(1, t / SEG[3]); }
    const e = ease(u);
    // zoom moves in log space so the flight feels even
    goal.z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * e);
    goal.x = a.x + (b.x - a.x) * e;
    goal.y = a.y + (b.y - a.y) * e;
  }

  // zoom by a factor while the slide point under (px, py) stays under it
  function zoomAt(px, py, factor) {
    const s0 = fit() * goal.z;
    const wx = goal.x + (px - W / 2) / s0, wy = goal.y + (py - H / 2) / s0;
    goal.z = Math.max(1, Math.min(ZMAX, goal.z * factor));
    const s1 = fit() * goal.z;
    goal.x = wx - (px - W / 2) / s1;
    goal.y = wy - (py - H / 2) / s1;
    clampCam(goal);
  }

  function draw() {
    const s = fit() * cam.z;
    const ox = W / 2 - cam.x * s, oy = H / 2 - cam.y * s;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // the stain, under the points once zoomed in past 3x
    const ta = Math.max(0, Math.min(0.92, (cam.z - 3) / 6));
    if (tissue && ta > 0) {
      ctx.globalAlpha = ta;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(tissue, ox, oy, D.width * s, D.height * s);
      ctx.globalAlpha = 1;
    }

    const x0 = -ox / s, y0 = -oy / s, x1 = (W - ox) / s, y1 = (H - oy) / s;
    const size = Math.max(1.5, 3.2 * s);            // a nucleus is about 3 px wide at this level
    const half = size / 2;
    const limit = Math.min(built, D.n);
    const xy = D.xy, v = D.v;
    // four strength buckets, so the canvas changes colour four times a frame and not 30,000 times
    const buckets = [[], [], [], []];
    let drawn = 0;
    for (let i = 0; i < limit && drawn < BUDGET; i++) {
      const x = xy[2 * i], y = xy[2 * i + 1];
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      buckets[v[i] >> 6].push(ox + x * s - half, oy + y * s - half);
      drawn++;
    }
    const ink = VG.css("--ink"), stain = VG.css("--stain");
    const ringed = ta > 0.35;
    for (let b = 0; b < 4; b++) {
      const arr = buckets[b];
      if (!arr.length) continue;
      ctx.globalAlpha = 0.32 + b * 0.22;
      if (ringed) {
        ctx.strokeStyle = stain;
        ctx.lineWidth = Math.max(1, size * 0.14);
        ctx.beginPath();
        for (let k = 0; k < arr.length; k += 2) {
          ctx.moveTo(arr[k] + size, arr[k + 1] + half);
          ctx.arc(arr[k] + half, arr[k + 1] + half, half, 0, Math.PI * 2);
        }
        ctx.stroke();
      } else {
        ctx.fillStyle = ink;
        for (let k = 0; k < arr.length; k += 2) ctx.fillRect(arr[k], arr[k + 1], size, size);
      }
    }
    ctx.globalAlpha = 1;

    let inView = drawn;
    if (drawn >= BUDGET) {
      // estimate how many are in view from the share of a fixed sample that is, to avoid a full count
      let hit = 0;
      const N = 6000;
      for (let i = 0; i < N; i++) {
        const x = xy[2 * i], y = xy[2 * i + 1];
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) hit++;
      }
      inView = Math.round((hit / N) * D.n);
    }
    drawnOut.textContent = `${drawn.toLocaleString("en-US")} of ${inView.toLocaleString("en-US")} in view`;
    zoomOut.value = cam.z.toFixed(1) + "×";
    if (document.activeElement !== slider) slider.value = String(Math.log(cam.z) / Math.log(ZMAX));
  }

  function tick(t) {
    requestAnimationFrame(tick);
    const dt = Math.min(0.1, (t - (last || t)) / 1000);
    last = t;
    if (!D || !visible) return;
    if (built < D.n) built = Math.min(D.n, built + D.n * dt * 0.9);
    if (touring) tour(dt);
    // a drag follows the pointer closely and a zoom glides, so neither jitters
    const k = Math.min(1, dt * (drag && drag.on ? 24 : 9));
    cam.x += (goal.x - cam.x) * k;
    cam.y += (goal.y - cam.y) * k;
    cam.z = Math.exp(Math.log(cam.z) + (Math.log(goal.z) - Math.log(cam.z)) * k);
    draw();
  }

  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  async function init() {
    resize();
    try {
      D = await VG.nuclei();
    } catch (err) {
      field.classList.add("failed");
      drawnOut.textContent = "slide data did not load";
      return;
    }
    cam.x = goal.x = D.width / 2;
    cam.y = goal.y = D.height / 2;
    built = VG.reduce.matches ? D.n : 0;
    VG.image("data/cmu1-2300.jpg").then((im) => { tissue = im; }, () => {});
    setTouring(touring);

    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch" || e.button !== 0) return;   // touch keeps scrolling the page
      takeOver();
      drag = { ...local(e), x0: goal.x, y0: goal.y, on: false };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const p = local(e);
      // a click with a wobble shouldn't move the slide; panning starts after 4 px
      if (!drag.on) {
        if (Math.hypot(p.x - drag.x, p.y - drag.y) < 4) return;
        drag.on = true;
        canvas.classList.add("dragging");
      }
      const s = fit() * goal.z;
      goal.x = drag.x0 - (p.x - drag.x) / s;
      goal.y = drag.y0 - (p.y - drag.y) / s;
      clampCam(goal);
    });
    const endDrag = () => { drag = null; canvas.classList.remove("dragging"); };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
    canvas.addEventListener("wheel", (e) => {
      // trackpad pinch arrives as a wheel event with ctrlKey set; a plain wheel scrolls the page
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      takeOver();
      const p = local(e);
      // A trackpad (pinch, or two-finger scroll with Cmd/Ctrl) sends many small deltas, so zoom follows
      // them in proportion. A mouse wheel sends one big delta per notch, so each notch is one fixed step.
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const step = Math.abs(dy) >= 50 ? Math.sign(dy) * Math.log(1.15) : dy * 0.005;
      zoomAt(p.x, p.y, Math.exp(-step));
    }, { passive: false });
    slider.addEventListener("input", () => {
      takeOver();
      goal.z = Math.pow(ZMAX, Number(slider.value));
    });
    pauseBtn.addEventListener("click", () => setTouring(!touring));

    new IntersectionObserver(([e]) => { visible = e.isIntersecting; }, { threshold: 0 }).observe(field);
    let rz = 0;
    window.addEventListener("resize", () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(resize); });
    requestAnimationFrame(tick);
  }

  init();
})();
