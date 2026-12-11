"""Write the same cells in five storage layouts for the in-browser format race.

Every layout holds the same rows: one polygon per cell (10x's cell outline) and the same attribute
columns (10x's measurements, the mean of each stain inside the cell, and marker gene counts). Rows
are grouped by the 512 px tile their centre falls in, tiles in Z-order, and shuffled within a tile,
so the first rows of any tile are a fair sample of it.

  cells.geojson                 one FeatureCollection, the usual export
  geojson-tiles/{tx}_{ty}.json  1024 px tiles of GeoJSON, a common way to make GeoJSON scale
  cells.parquet                 GeoParquet 1.1: WKB geometry, a bbox covering column, row groups
  cells.zarr/                   Zarr v3: ragged quarter-pixel uint16 outlines + offsets, centres,
                                a per-tile row index, and every attribute as its own array
  cells-attrs.parquet           the attributes only, same row order; with the Zarr geometry and
                                index this is the hybrid layout

Usage: python tools/build_formats.py <crop.npz> <out_dir>
"""
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import shapely
import zarr
from zarr.codecs import BytesCodec, GzipCodec

TILE = 512          # spatial index tile, crop pixels
GJ_TILE = 1024      # tiled GeoJSON tile, crop pixels
ROW_GROUP = 4096
SCALE = 4           # Zarr stores coordinates in quarter pixels


def morton(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    def spread(v: np.ndarray) -> np.ndarray:
        v = v.astype(np.uint32) & 0xFFFF
        v = (v | (v << 8)) & 0x00FF00FF
        v = (v | (v << 4)) & 0x0F0F0F0F
        v = (v | (v << 2)) & 0x33333333
        return (v | (v << 1)) & 0x55555555
    return spread(x) | (spread(y) << 1)


def main(src: str, out: str) -> None:
    # load every array once: indexing an NpzFile re-reads and decompresses the array on each access
    with np.load(src) as f:
        raw = {k: f[k] for k in f.files if not k.startswith("c") or k in ("cell_area", "cell_id", "coords")}
    W, H = json.loads(str(raw["meta"]))["size_px"]
    assert W * SCALE < 65536 and H * SCALE < 65536, "crop too large for uint16 quarter pixels"

    # attribute columns, with the decimals GeoJSON keeps for each
    attrs, decimals = {}, {}
    def add(name: str, values: np.ndarray, d: int) -> None:
        attrs[name] = values; decimals[name] = d
    add("cell_area", raw["cell_area"], 2)
    add("nucleus_area", raw["nucleus_area"], 2)
    add("transcripts", raw["transcripts"].astype(np.int32), 0)
    for i, name in enumerate(raw["stain_names"]):
        add("stain_" + str(name).lower().replace(" ", "_").replace("/", "_"), raw["stain_means"][:, i], 1)
    for i, name in enumerate(raw["gene_names"]):
        add(str(name), raw["genes"][:, i].astype(np.int32), 0)

    tx = (raw["x"] // TILE).astype(np.int64)
    ty = (raw["y"] // TILE).astype(np.int64)
    shuffle = np.random.default_rng(7).random(len(tx))
    order = np.lexsort((shuffle, morton(tx, ty)))
    off = raw["offsets"]
    rings = [raw["coords"][off[i]:off[i + 1]] for i in order]
    A = {k: v[order] for k, v in attrs.items()}
    cx, cy = raw["x"][order], raw["y"][order]
    tx, ty = tx[order], ty[order]
    n = len(rings)
    root = Path(out)
    if root.exists():
        shutil.rmtree(root)
    root.mkdir(parents=True)
    sizes = {}

    def value(k: str, i: int):
        v = A[k][i]
        if decimals[k]:
            # a cell without a nucleus has no nucleus area; JSON has no NaN, so it becomes null
            return None if np.isnan(v) else round(float(v), decimals[k])
        return int(v)

    def props(i: int) -> dict:
        return {k: value(k, i) for k in A}

    # 1 + 2. GeoJSON, one file and in tiles; features are written as text once and reused
    feats = []
    for i in range(n):
        ring = np.round(rings[i], 2).tolist()
        ring.append(ring[0])
        feats.append(json.dumps({"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [ring]},
                                 "properties": props(i)}, separators=(",", ":"), allow_nan=False))
    fc = lambda items: '{"type":"FeatureCollection","features":[' + ",".join(items) + "]}"
    (root / "cells.geojson").write_text(fc(feats))
    sizes["geojson"] = (root / "cells.geojson").stat().st_size
    gt = root / "geojson-tiles"
    gt.mkdir()
    cols, rows = -(-W // GJ_TILE), -(-H // GJ_TILE)
    gx, gy = (cx // GJ_TILE).astype(int), (cy // GJ_TILE).astype(int)
    total = 0
    for j in range(rows):
        for i in range(cols):
            sel = np.nonzero((gx == i) & (gy == j))[0]
            p = gt / f"{i}_{j}.json"
            p.write_text(fc([feats[k] for k in sel]))
            total += p.stat().st_size
    sizes["geojson-tiles"] = total
    del feats

    # 3. GeoParquet 1.1 with a bbox covering column
    closed = np.concatenate([np.vstack([r, r[:1]]) for r in rings]).astype(np.float64)
    ring_id = np.repeat(np.arange(n), [len(r) + 1 for r in rings])
    polys = shapely.polygons(shapely.linearrings(closed, indices=ring_id))
    b = shapely.bounds(polys)
    bbox = pa.StructArray.from_arrays([pa.array(b[:, k]) for k in range(4)], names=["xmin", "ymin", "xmax", "ymax"])
    table = pa.table({"geometry": pa.array(shapely.to_wkb(polys), pa.binary()), "bbox": bbox,
                      **{k: pa.array(v) for k, v in A.items()}})
    geo = {"version": "1.1.0", "primary_column": "geometry",
           "columns": {"geometry": {"encoding": "WKB", "geometry_types": ["Polygon"], "bbox": [0, 0, W, H],
                                    "covering": {"bbox": {k: ["bbox", k] for k in ["xmin", "ymin", "xmax", "ymax"]}}}}}
    table = table.replace_schema_metadata({"geo": json.dumps(geo)})
    pq.write_table(table, root / "cells.parquet", row_group_size=ROW_GROUP, compression="snappy", write_statistics=True)
    sizes["geoparquet"] = (root / "cells.parquet").stat().st_size

    # 4. Zarr v3: ragged geometry, centres, tile index, attributes
    lens = np.array([len(r) for r in rings], np.int64)
    ring_off = np.concatenate([[0], np.cumsum(lens)]).astype(np.int32)
    q = np.round(np.concatenate(rings) * SCALE).clip(0, 65535).astype(np.uint16)
    ntx, nty = -(-W // TILE), -(-H // TILE)
    tid = ty * ntx + tx
    tile_start = np.zeros(ntx * nty, np.int32)
    tile_end = np.zeros(ntx * nty, np.int32)
    for t in np.unique(tid):
        idx = np.nonzero(tid == t)[0]
        assert idx[-1] - idx[0] + 1 == len(idx), "rows of a tile must be contiguous"
        tile_start[t], tile_end[t] = idx[0], idx[-1] + 1
    # median cell diameter in crop pixels, so the viewer knows when outlines become readable
    cell_px = float(np.median([max(np.ptp(r[:, 0]), np.ptp(r[:, 1])) for r in rings]))
    zs = zarr.open_group(str(root / "cells.zarr"), mode="w", zarr_format=3)
    zs.attrs.update({"width": W, "height": H, "tile": TILE, "tiles_x": ntx, "tiles_y": nty, "coordinate_scale": SCALE,
                     "rows": n, "cell_px": round(cell_px, 1), "attributes": list(A),
                     "note": "cell i is coords[ring_offsets[i]:ring_offsets[i+1]] / coordinate_scale; "
                             "rows of tile t are tile_start[t]:tile_end[t], t = ty * tiles_x + tx"})

    def arr(name: str, data: np.ndarray, chunk: tuple) -> None:
        a = zs.create_array(name, shape=data.shape, dtype=data.dtype, chunks=chunk,
                            serializer=BytesCodec(), compressors=[GzipCodec(level=6)])
        a[...] = data

    arr("coords", q, (32768, 2))
    arr("ring_offsets", ring_off, (8192,))
    arr("centres", np.round(np.stack([cx, cy], 1) * SCALE).astype(np.uint16), (8192, 2))
    arr("tile_start", tile_start, (ntx * nty,))
    arr("tile_end", tile_end, (ntx * nty,))
    for k, v in A.items():
        arr("attr_" + k, v, (16384,))
    zfiles = [p for p in (root / "cells.zarr").rglob("*") if p.is_file()]
    sizes["zarr"] = sum(p.stat().st_size for p in zfiles)

    # 5. the hybrid's attribute table
    pq.write_table(pa.table({k: pa.array(v) for k, v in A.items()}), root / "cells-attrs.parquet",
                   row_group_size=16384, compression="snappy", write_statistics=True)
    geom = sum(p.stat().st_size for p in zfiles if not any(part.startswith("attr_") for part in p.parts))
    sizes["hybrid"] = geom + (root / "cells-attrs.parquet").stat().st_size

    manifest = {"rows": n, "vertices": int(len(q)), "width": W, "height": H, "coordinate_scale": SCALE, "cell_px": round(cell_px, 1), "bytes": sizes,
                "attributes": list(A), "geojson_tile": GJ_TILE, "geojson_tiles": [cols, rows], "zarr_tile": TILE,
                "row_group": ROW_GROUP, "source": json.loads(str(raw["meta"]))["dataset"]}
    (root / "formats.json").write_text(json.dumps(manifest, indent=1))
    print(json.dumps({k: manifest[k] for k in ("rows", "vertices", "bytes")}, indent=1))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
