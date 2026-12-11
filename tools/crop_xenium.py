"""Crop one region of the Xenium lung section: the four morphology_focus stain channels at one
pyramid level, and the cells whose centre falls inside, with 10x's own cell and nucleus outlines.

Per cell it keeps 10x's measurements (cell and nucleus area, transcript count), the mean of each
stain inside the cell outline, and the counts of a few marker genes. Coordinates are written in the
crop's pixels at the chosen level.

Usage: python tools/crop_xenium.py <xenium_dir> <x0_um> <y0_um> <w_um> <h_um> <level> <out.npz>
"""
import json
import re
import sys
from pathlib import Path

import h5py
import numpy as np
import pyarrow.parquet as pq
import tifffile
import zarr
from skimage.draw import polygon as fill_polygon

PIXEL_UM = 0.2125
# markers that separate the main compartments of a lung tumour: epithelium, immune, stroma, vessels
GENES = ["EPCAM", "KRT7", "SFTPC", "CEACAM6", "PTPRC", "CD3E", "CD8A", "MS4A1", "CD68", "LYZ",
         "COL1A1", "ACTA2", "PECAM1", "VWF", "MKI67", "TOP2A"]


def channel_names(path: Path) -> list[str]:
    """The four stain names, in file order, from the OME-XML that the first file carries for all."""
    with tifffile.TiffFile(path, is_ome=False) as t:
        found = re.findall(r'<Channel ID="Channel:(\d+)" Name="([^"]+)"', t.pages[0].description)
    return [name for _, name in sorted(found, key=lambda c: int(c[0]))]


def main(src: str, x0: float, y0: float, w: float, h: float, level: int, out: str) -> None:
    root = Path(src)
    f = 2 ** level
    px = PIXEL_UM * f
    cx0, cy0 = round(x0 / px), round(y0 / px)
    cw, ch = round(w / px), round(h / px)
    planes = []
    names = channel_names(root / "morphology_focus/morphology_focus_0000.ome.tif")
    for i in range(4):
        # is_ome=False: each file is read alone, not as one multi-file OME series; the window is read
        # through tifffile's Zarr view, so only the tiles under it are decoded
        with tifffile.TiffFile(root / f"morphology_focus/morphology_focus_000{i}.ome.tif", is_ome=False) as t:
            z = zarr.open(t.series[0].aszarr(level=level), mode="r")
            planes.append(np.ascontiguousarray(z[cy0:cy0 + ch, cx0:cx0 + cw]))
            print(f"channel {i} {names[i]}: level {level} {z.shape} -> {planes[-1].shape}", flush=True)
    H, W = planes[0].shape

    cells = pq.read_table(root / "cells.parquet").to_pandas()
    cxp = cells.x_centroid.to_numpy() / px - cx0
    cyp = cells.y_centroid.to_numpy() / px - cy0
    inside = (cxp >= 0) & (cxp < W) & (cyp >= 0) & (cyp < H)
    cells = cells[inside].reset_index(drop=True)
    keep = set(cells.cell_id)

    def outlines(name: str) -> dict:
        t = pq.read_table(root / name).to_pandas()
        t = t[t.cell_id.isin(keep)]
        out = {}
        for cid, g in t.groupby("cell_id", sort=False):
            xy = np.stack([g.vertex_x.to_numpy() / px - cx0, g.vertex_y.to_numpy() / px - cy0], 1)
            if len(xy) > 1 and np.allclose(xy[0], xy[-1]):
                xy = xy[:-1]
            out[cid] = xy.astype(np.float32)
        return out

    cell_poly = outlines("cell_boundaries.parquet")
    nuc_poly = outlines("nucleus_boundaries.parquet")
    ok = [cid for cid in cells.cell_id if cid in cell_poly and len(cell_poly[cid]) >= 3]
    cells = cells.set_index("cell_id").loc[ok].reset_index()

    # mean of each stain inside each cell outline
    means = np.zeros((len(cells), 4), np.float32)
    for k, cid in enumerate(cells.cell_id):
        ring = cell_poly[cid]
        rr, cc = fill_polygon(ring[:, 1], ring[:, 0], shape=(H, W))
        if len(rr):
            for c in range(4):
                means[k, c] = planes[c][rr, cc].mean()

    with h5py.File(root / "cell_feature_matrix.h5") as m:
        mat = m["matrix"]
        feats = [x.decode() for x in mat["features"]["name"][:]]
        barcodes = [x.decode() for x in mat["barcodes"][:]]
        data, indices, indptr = mat["data"][:], mat["indices"][:], mat["indptr"][:]
    col = {b: i for i, b in enumerate(barcodes)}
    gi = {g: feats.index(g) for g in GENES if g in feats}
    genes = np.zeros((len(cells), len(gi)), np.uint16)
    for k, cid in enumerate(cells.cell_id):
        j = col.get(cid)
        if j is None:
            continue
        rows, vals = indices[indptr[j]:indptr[j + 1]], data[indptr[j]:indptr[j + 1]]
        lookup = dict(zip(rows.tolist(), vals.tolist()))
        for n, g in enumerate(gi):
            genes[k, n] = lookup.get(gi[g], 0)

    rings = [cell_poly[c] for c in cells.cell_id]
    nrings = [nuc_poly.get(c, np.zeros((0, 2), np.float32)) for c in cells.cell_id]
    off = np.concatenate([[0], np.cumsum([len(r) for r in rings])])
    noff = np.concatenate([[0], np.cumsum([len(r) for r in nrings])])
    meta = {"dataset": "10x Genomics Xenium, Preview Data: FFPE Human Lung Cancer with Xenium Multimodal Cell Segmentation (CC BY 4.0)",
            "pixel_size_um": px, "level": level, "origin_um": [x0, y0], "size_px": [W, H]}
    np.savez_compressed(
        out, channels=np.array(names), meta=json.dumps(meta), **{f"c{i}": p for i, p in enumerate(planes)},
        cell_id=cells.cell_id.to_numpy().astype(str), x=(cells.x_centroid.to_numpy() / px - cx0).astype(np.float32),
        y=(cells.y_centroid.to_numpy() / px - cy0).astype(np.float32),
        cell_area=cells.cell_area.to_numpy().astype(np.float32), nucleus_area=cells.nucleus_area.to_numpy().astype(np.float32),
        transcripts=cells.transcript_counts.to_numpy().astype(np.uint16),
        stain_means=means, stain_names=np.array(names), genes=genes, gene_names=np.array(list(gi)),
        coords=np.concatenate(rings), offsets=off, nuc_coords=np.concatenate(nrings), nuc_offsets=noff)
    print(f"{len(cells)} cells, {off[-1]} vertices, {W}x{H} px at {px:.4f} um/px; genes {list(gi)}")


if __name__ == "__main__":
    a = sys.argv
    main(a[1], float(a[2]), float(a[3]), float(a[4]), float(a[5]), int(a[6]), a[7])
