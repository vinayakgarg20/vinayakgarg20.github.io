"""Draw the whole Xenium lung section in its fluorescence colours, for the foot of the home page, and
record its size, which build_cells.py uses to place the cells.

Usage: python tools/build_section.py <xenium_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

import numpy as np
import tifffile
import zarr
from PIL import Image
from scipy import ndimage as ndi

Y0, Y1 = 230, 1945         # rows kept, in level 3 pixels; above and below is empty glass
DARK = np.array([28, 12, 54])                  # the page's haematoxylin ink, behind the fluorescence
GLOW = np.array([[70, 92, 255], [70, 20, 110], [255, 70, 150], [255, 150, 90]])   # one colour per stain


def open_level(root: Path, channel: int, level: int):
    path = root / f"morphology_focus/morphology_focus_000{channel}.ome.tif"
    return zarr.open(tifffile.TiffFile(path, is_ome=False).series[0].aszarr(level=level), mode="r")


def glow(p: np.ndarray, win: list, mask: np.ndarray) -> Image.Image:
    """The stains as light on dark, the way the microscope records them."""
    light = sum(np.clip((q.astype(np.float32) - a) / (b - a), 0, 1)[..., None] ** 1.1 * c
                for q, (a, b), c in zip(p, win, GLOW))
    return Image.fromarray(np.clip(DARK + light * mask[..., None], 0, 255).astype(np.uint8))


def main(src: str, out: str) -> None:
    root, dst = Path(src), Path(out)
    dst.mkdir(parents=True, exist_ok=True)
    low = np.stack([open_level(root, i, 3)[:] for i in range(4)]).astype(np.float32)
    win = [(float(np.percentile(p[::4, ::4], 30)), float(np.percentile(p[::4, ::4], 99.7))) for p in low]

    # tissue mask at level 3: the two big pieces of the section, with a soft edge
    signal = sum(np.clip((p - a) / (b - a), 0, 1) for p, (a, b) in zip(low, win))
    solid = ndi.binary_dilation(ndi.gaussian_filter(signal, 3) > 0.05, iterations=7)
    lab, n = ndi.label(solid)
    size = np.bincount(lab.ravel()); size[0] = 0
    top = np.array([s.start for s, _ in ndi.find_objects(lab)])
    keep = [k for k in range(1, n + 1) if size[k] > 400 and top[k - 1] < 1850]
    mask = ndi.gaussian_filter(np.isin(lab, keep).astype(np.float32), 3)

    night = glow(low, win, mask).crop((0, Y0, low.shape[2], Y1))
    for w in (1600, 3200):
        night.resize((w, round(night.height * w / night.width)), Image.LANCZOS).save(
            dst / f"night-{w}.webp", quality=72, method=6)

    W, H = low.shape[2] * 8, (Y1 - Y0) * 8
    (dst / "section.json").write_text(json.dumps({"width": W, "height": H, "um_per_px": 0.2125}))
    print(f"section {W} x {H}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
