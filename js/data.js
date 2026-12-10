// Shared loaders for the slide data, so the hero and the plates fetch each file once.
window.VG = window.VG || {};
(() => {
  "use strict";
  const cache = new Map();
  const once = (key, make) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key);
  };
  const root = document.documentElement.dataset.root || "";

  // cmu1-nuclei.bin: "NUC1", u32 count, u32 width, u32 height, then u16 x,y pairs, then u8 strength.
  // The points are stored in random order, so the first n of them are a fair sample of the slide.
  VG.nuclei = () => once("nuclei", async () => {
    const buf = await (await fetch(root + "data/cmu1-nuclei.bin")).arrayBuffer();
    const head = new Uint32Array(buf, 4, 3);
    const n = head[0];
    return {
      n,
      width: head[1],
      height: head[2],
      xy: new Uint16Array(buf, 16, n * 2),
      v: new Uint8Array(buf, 16 + n * 4, n),
    };
  });

  VG.image = (src) => once(src, () => new Promise((res, rej) => {
    const im = new Image();
    im.decoding = "async";
    im.onload = () => res(im);
    im.onerror = rej;
    im.src = root + src;
  }));

  VG.json = (src) => once(src, async () => (await fetch(root + src)).json());

  VG.css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  VG.reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
})();
