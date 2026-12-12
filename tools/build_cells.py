"""Pack the lung section's real cell positions for the home page's dots.

Each cell is five bytes: x and y as uint16 fractions of the section, and a palette index for its
colour in the fluorescence picture. Cells are shuffled, so any prefix is a fair sample and a phone
can read only the first file. outlines.bin holds 10x's own outline of every cell in one small window,
for the picture that zooms in.

Usage: python tools/build_cells.py <xenium_dir> <section_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
from PIL import Image
from scipy import ndimage as ndi
from skimage import measure

PARTS = (36_000, 44_000)       # cells in each file
TOP = 230 * 1.7                # um cut off above the section, as in build_section.py
WINDOW = (0.600, 0.400, 0.053)  # left, top and width of the zoomed-in view, as fractions of the section
SHAPE = 1.1                    # its width over its height
VERTS = 24                     # points on each outline
PATCH = (0.645, 0.545)         # a point inside the immune cells the outline story draws around


def main(src: str, section: str, out: str) -> None:
    meta = json.loads((Path(section) / "section.json").read_text())
    W, H = meta["width"] * meta["um_per_px"], meta["height"] * meta["um_per_px"]
    t = pq.read_table(Path(src) / "cells.parquet", columns=["x_centroid", "y_centroid"])
    xy = np.stack([t["x_centroid"].to_numpy() / W, (t["y_centroid"].to_numpy() - TOP) / H], 1)
    xy = xy[((xy > 0) & (xy < 1)).all(1)]
    total = len(xy)
    night = Image.open(Path(section) / "night-3200.webp").convert("RGB")
    blur = np.stack([ndi.gaussian_filter(c.astype(np.float32), 1.5) for c in np.asarray(night).transpose(2, 0, 1)], -1)
    xy = xy[np.random.default_rng(7).permutation(total)]
    rgb = blur[(xy[:, 1] * night.height).astype(int), (xy[:, 0] * night.width).astype(int)]
    rgb = np.clip(rgb / np.maximum(rgb.max(1, keepdims=True), 60) * 255, 0, 255)          # every dot at full brightness
    pal = Image.fromarray(rgb.astype(np.uint8)[None]).quantize(64, kmeans=2)
    idx = np.asarray(pal)[0]
    dst = Path(out)
    dst.mkdir(parents=True, exist_ok=True)
    a = 0
    for i, n in enumerate((*PARTS, total - sum(PARTS))):      # the last file is only for the counting at the foot of the page
        s = slice(a, a + n)
        (dst / f"cells-{i}.bin").write_bytes((xy[s] * 65535).astype("<u2").tobytes() + idx[s].astype(np.uint8).tobytes())
        a += n

    # every outline in the window: centre as uint16, points as int8 steps from it, then a colour
    x0, y0, w = WINDOW
    h = w * W / SHAPE / H
    b = pq.read_table(Path(src) / "cell_boundaries.parquet", columns=["cell_id", "vertex_x", "vertex_y"])
    vx, vy = (b["vertex_x"].to_numpy() / W - x0) / w, ((b["vertex_y"].to_numpy() - TOP) / H - y0) / h
    ids = b["cell_id"].to_numpy(zero_copy_only=False)
    first = np.flatnonzero(np.r_[True, ids[1:] != ids[:-1]])
    shapes = []
    for s0, s1 in zip(first, np.r_[first[1:], len(ids)]):
        px, py = vx[s0:s1], vy[s0:s1]
        if not (0 < px.mean() < 1 and 0 < py.mean() < 1):
            continue
        d = np.r_[0, np.cumsum(np.hypot(np.diff(px) * SHAPE, np.diff(py)))]
        at = np.linspace(0, d[-1], VERTS + 1)[:-1]
        shapes.append(np.stack([np.interp(at, d, px), np.interp(at, d, py)], 1))
    shapes = np.array(shapes)
    mid = shapes.mean(1)
    step = np.abs(shapes - mid[:, None]).max() / 127
    where = np.clip(mid * (w, h) + (x0, y0), 0, 0.9999)
    tint = np.clip(blur[(where[:, 1] * night.height).astype(int), (where[:, 0] * night.width).astype(int)], 1, 255)
    tint = tint / tint.max(1, keepdims=True) * 255
    near = ((tint[:, None] - np.array(pal.getpalette()[:192]).reshape(-1, 3)) ** 2).sum(-1).argmin(1)
    (dst / "outlines.bin").write_bytes((np.clip(mid, 0, 1) * 65535).astype("<u2").tobytes()
        + np.round((shapes - mid[:, None]) / step).astype(np.int8).tobytes() + near.astype(np.uint8).tobytes())
    zoom = {"cells": len(shapes), "verts": VERTS, "step": float(step), "shape": SHAPE, "window": [x0, y0, w, round(float(h), 5)]}

    # the crowd of immune cells around PATCH, traced on a density map
    xy = xy[:sum(PARTS)]
    g, sx, sy = np.zeros((430, 1600), np.float32), 1600, 430
    np.add.at(g, ((xy[:, 1] * sy).astype(int), (xy[:, 0] * sx).astype(int)), 1)
    lab, _ = ndi.label(ndi.gaussian_filter(g, 6) > 0.30)
    k = lab[int(PATCH[1] * sy), int(PATCH[0] * sx)]
    ring = max(measure.find_contours(ndi.gaussian_filter((lab == k).astype(np.float32), 5), 0.4), key=len)
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(ring, axis=0).T))]
    at = np.linspace(0, d[-1], 129)[:-1]
    ring = np.stack([np.interp(at, d, ring[:, 1]) / sx, np.interp(at, d, ring[:, 0]) / sy], 1)
    pal_rgb = np.array(pal.getpalette()[:192]).reshape(-1, 3)
    (dst / "cells.json").write_text(json.dumps({"parts": PARTS, "total": total, "aspect": round(W / H, 4),
        "palette": pal_rgb.tolist(), "ring": ring.round(5).tolist(), "click": PATCH, "zoom": zoom}, separators=(",", ":")))
    print(f"{sum(PARTS)} of {total} cells; ring label {k}, x {ring[:,0].min():.3f}-{ring[:,0].max():.3f}, y {ring[:,1].min():.3f}-{ring[:,1].max():.3f}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
