"""Cut each stain channel of the Xenium morphology crop into its own 256 px greyscale tile pyramid.

Input is the .npz written by fetch_xenium.py: one uint16 plane per channel, all the same size.
Each channel is stretched from its 1st to 99.8th percentile of tissue pixels to 8 bits (bright =
stain), so the browser can set its own contrast and colour per channel. Level 0 is the crop's full
resolution and each level halves it.

Usage: python tools/build_if_tiles.py <crop.npz> <out_dir>
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

TILE = 256
QUALITY = 80


def to8(plane: np.ndarray) -> tuple[np.ndarray, list[float]]:
    sample = plane[::8, ::8].astype(np.float32)
    tissue = sample[sample > np.percentile(sample, 30)]
    lo, hi = np.percentile(tissue, [1, 99.8])
    out = np.clip((plane.astype(np.float32) - lo) / max(1.0, hi - lo), 0, 1)
    return np.round(out * 255).astype(np.uint8), [float(lo), float(hi)]


def pyramid(img: np.ndarray, root: Path) -> list:
    level = Image.fromarray(img)
    levels, z = [], 0
    while True:
        w, h = level.size
        cols, rows = -(-w // TILE), -(-h // TILE)
        d = root / str(z)
        d.mkdir(parents=True, exist_ok=True)
        for ty in range(rows):
            for tx in range(cols):
                box = (tx * TILE, ty * TILE, min(w, (tx + 1) * TILE), min(h, (ty + 1) * TILE))
                level.crop(box).save(d / f"{tx}_{ty}.jpg", quality=QUALITY, optimize=True)
        levels.append({"z": z, "width": w, "height": h, "cols": cols, "rows": rows})
        if w <= TILE and h <= TILE:
            break
        level = level.reduce(2)
        z += 1
    return levels


def main(src: str, out: str) -> None:
    with np.load(src) as f:
        names = [str(n) for n in f["channels"]]
        meta = json.loads(str(f["meta"]))
        planes = [f[f"c{i}"] for i in range(len(names))]
    root = Path(out)
    channels = []
    for i, (name, plane) in enumerate(zip(names, planes)):
        img, window = to8(plane)
        levels = pyramid(img, root / f"c{i}")
        size = sum(p.stat().st_size for p in (root / f"c{i}").rglob("*.jpg"))
        channels.append({"id": f"c{i}", "name": name, "window_uint16": window, "bytes": size})
        print(f"{name}: {sum(l['cols'] * l['rows'] for l in levels)} tiles, {size / 1e6:.1f} MB", flush=True)
    H, W = planes[0].shape
    manifest = {"tile": TILE, "width": W, "height": H, "levels": levels, "format": "jpg",
                "channels": channels, **meta}
    (root / "pyramid.json").write_text(json.dumps(manifest, indent=1))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
