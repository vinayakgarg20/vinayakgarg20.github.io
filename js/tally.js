// Counts the cells inside a hand-drawn loop without testing most of them. The cells are sorted into
// small squares ahead of time. Squares wholly inside the loop are added up, and only the cells in
// squares the line passes through are tested one at a time.
export function buildTally(xy, aspect, cols = 240) {
  const rows = Math.ceil(cols / aspect), n = xy.length / 2, size = cols / 65535, tall = cols / aspect / 65535;
  const square = (i) => Math.min(rows - 1, Math.floor(xy[2 * i + 1] * tall)) * cols + Math.min(cols - 1, Math.floor(xy[2 * i] * size));
  const start = new Uint32Array(cols * rows + 1), order = new Uint32Array(n);
  for (let i = 0; i < n; i++) start[square(i) + 1]++;
  for (let s = 0; s < cols * rows; s++) start[s + 1] += start[s];
  const next = start.slice();
  for (let i = 0; i < n; i++) order[next[square(i)]++] = i;

  // where the loop crosses a level line, left to right
  const crossings = (loop, y) => {
    const xs = [];
    for (let k = 0, j = loop.length - 1; k < loop.length; j = k++) {
      const [x0, y0] = loop[j], [x1, y1] = loop[k];
      if (y0 > y !== y1 > y) xs.push(x0 + ((y - y0) / (y1 - y0)) * (x1 - x0));
    }
    return xs.sort((a, b) => a - b);
  };
  const within = (loop, x, y) => {
    let odd = false;
    for (let k = 0, j = loop.length - 1; k < loop.length; j = k++) {
      const [x0, y0] = loop[j], [x1, y1] = loop[k];
      if (y0 > y !== y1 > y && x < x0 + ((y - y0) / (y1 - y0)) * (x1 - x0)) odd = !odd;
    }
    return odd;
  };

  // loop: points as fractions of the slide's width and height
  return function tally(shape) {
    const loop = shape.map(([x, y]) => [x * cols, y * cols / aspect]);
    const edge = new Uint8Array(cols * rows), whole = [];
    for (let k = 0, j = loop.length - 1; k < loop.length; j = k++) {                     // squares the line touches
      const [a, b] = loop[j][1] <= loop[k][1] ? [loop[j], loop[k]] : [loop[k], loop[j]];
      for (let r = Math.max(0, Math.floor(a[1])); r <= Math.min(rows - 1, Math.floor(b[1])); r++) {
        const f = (y) => (b[1] === a[1] ? null : a[0] + ((Math.min(b[1], Math.max(a[1], y)) - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
        const p = f(r) ?? a[0], q = f(r + 1) ?? b[0];
        for (let c = Math.max(0, Math.floor(Math.min(p, q))); c <= Math.min(cols - 1, Math.floor(Math.max(p, q))); c++) edge[r * cols + c] = 1;
      }
    }
    let total = 0, tested = 0;
    const hits = [];
    for (let r = 0; r < rows; r++) {
      const xs = crossings(loop, r + 0.5);
      for (let m = 0; m + 1 < xs.length; m += 2) {
        for (let c = Math.max(0, Math.ceil(xs[m] - 0.5)); c < Math.min(cols, xs[m + 1] - 0.5); c++) {
          const s = r * cols + c;
          if (!edge[s]) { total += start[s + 1] - start[s]; whole.push(s); }
        }
      }
    }
    for (let s = 0; s < edge.length; s++) {
      if (!edge[s]) continue;
      for (let k = start[s]; k < start[s + 1]; k++) { tested++; const i = order[k]; if (within(loop, xy[2 * i] * size, xy[2 * i + 1] * tall)) { total++; hits.push(i); } }
    }
    return { total, tested, cells: () => { for (const s of whole) for (let k = start[s]; k < start[s + 1]; k++) hits.push(order[k]); return hits; } };
  };
}
