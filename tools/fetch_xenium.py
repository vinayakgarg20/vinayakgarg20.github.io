"""Fetch the few files the site needs from 10x's public Xenium lung cancer outs zip (CC BY 4.0),
by HTTP range requests, without downloading the whole 8 GB zip.

Dataset: "Preview Data: FFPE Human Lung Cancer with Xenium Multimodal Cell Segmentation",
10x Genomics, Xenium Onboard Analysis 2.0.0. Licensed CC BY 4.0.

Usage: python tools/fetch_xenium.py <out_dir>
"""
import shutil
import sys
import time
from pathlib import Path

from remote_zip import open_zip

URL = ("https://s3-us-west-2.amazonaws.com/10x.files/samples/xenium/2.0.0/"
       "Xenium_V1_humanLung_Cancer_FFPE/Xenium_V1_humanLung_Cancer_FFPE_outs.zip")
MEMBERS = [
    "experiment.xenium", "gene_panel.json", "cells.parquet", "cell_boundaries.parquet",
    "nucleus_boundaries.parquet", "cell_feature_matrix.h5",
    *[f"morphology_focus/morphology_focus_000{i}.ome.tif" for i in range(4)],
]


def main(out: str) -> None:
    root = Path(out)
    z = open_zip(URL, buffer=32 << 20)
    for name in MEMBERS:
        dest = root / name
        info = z.getinfo(name)
        if dest.exists() and dest.stat().st_size == info.file_size:
            print(f"have {name}", flush=True)
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        t0 = time.time()
        with z.open(info) as src, open(dest, "wb") as dst:
            shutil.copyfileobj(src, dst, 8 << 20)
        print(f"{name}: {info.file_size / 1e6:.1f} MB in {time.time() - t0:.0f} s", flush=True)


if __name__ == "__main__":
    main(sys.argv[1])
