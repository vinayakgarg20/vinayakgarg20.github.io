// Page-wide touches: the grain, the reading bar, the section marker in the nav, the statement that
// inks in word by word, and sections that settle in once. All optional; the page reads without them.
(() => {
  "use strict";
  document.documentElement.classList.add("js");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // grain: one still noise image the size of the window, made once
  (() => {
    const layer = document.createElement("div");
    layer.className = "grain";
    layer.setAttribute("aria-hidden", "true");
    const w = Math.min(window.screen.width, 2400), h = Math.min(window.screen.height, 1600);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d"), img = ctx.createImageData(w, h), d = img.data;
    const r = new Uint8Array(w * h);
    for (let o = 0; o < r.length; o += 65536) crypto.getRandomValues(r.subarray(o, o + 65536));
    for (let p = 0; p < r.length; p++) { d[4 * p] = d[4 * p + 1] = d[4 * p + 2] = r[p]; d[4 * p + 3] = 9; }
    ctx.putImageData(img, 0, 0);
    c.toBlob((b) => {
      document.documentElement.style.setProperty("--grain-url", `url(${URL.createObjectURL(b)})`);
      document.body.prepend(layer);
    });
  })();

  // reading bar under the top bar
  const bar = document.querySelector(".progress");
  if (bar) {
    let q = false;
    const set = () => {
      q = false;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.setProperty("--p", max > 0 ? String(window.scrollY / max) : "0");
    };
    window.addEventListener("scroll", () => { if (!q) { q = true; requestAnimationFrame(set); } }, { passive: true });
    set();
  }

  // nav: mark the section in view
  const links = new Map([...document.querySelectorAll(".top nav a")].filter((a) => a.hash).map((a) => [a.hash.slice(1), a]));
  if (links.size) {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const a = links.get(e.target.id);
        if (a && e.isIntersecting) {
          links.forEach((l) => l.removeAttribute("aria-current"));
          a.setAttribute("aria-current", "true");
        }
      }
    }, { rootMargin: "-40% 0px -55% 0px" });
    links.forEach((_, id) => { const s = document.getElementById(id); if (s) io.observe(s); });
  }

  // the statement: grey at rest, ink word by word as it crosses the middle of the screen
  const text = document.querySelector("[data-wordhighlight]");
  if (text && !reduce) {
    const words = [];
    const split = (node) => {
      for (const child of [...node.childNodes]) {
        if (child.nodeType === 3) {
          const frag = document.createDocumentFragment();
          for (const part of child.textContent.split(/(\s+)/)) {
            if (!part) continue;
            if (/^\s+$/.test(part)) { frag.append(part); continue; }
            const w = document.createElement("span");
            w.className = "w"; w.textContent = part;
            frag.append(w); words.push(w);
          }
          child.replaceWith(frag);
        } else if (child.nodeType === 1) split(child);
      }
    };
    split(text);
    text.classList.add("wh");
    let n = -1, q = false;
    const update = () => {
      q = false;
      const r = text.getBoundingClientRect(), vh = window.innerHeight;
      const start = vh * 0.85, end = vh * 0.4;
      const t = Math.min(1, Math.max(0, (start - r.top) / Math.max(1, start - end + r.height)));
      const k = Math.round(t * words.length);
      if (k === n) return;
      n = k;
      words.forEach((w, i) => w.classList.toggle("on", i < k));
    };
    const queue = () => { if (!q) { q = true; requestAnimationFrame(update); } };
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue);
    update();
  }

  // sections settle in once
  const rise = [...document.querySelectorAll(".rise")];
  if (rise.length) {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }, { rootMargin: "0px 0px -8% 0px" });
    rise.forEach((el) => io.observe(el));
  }
})();
