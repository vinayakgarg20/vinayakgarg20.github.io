"""Snapshot the GitHub activity the open-source section shows: the contribution calendar and
the outside projects with merged or open pull requests. Run before publishing; it needs `gh`
signed in as the site owner. Avatars are saved as small greyscale PNGs so the page makes no
requests to GitHub.

The calendar is the one GitHub shows on the public profile, which includes private
contributions. Closed, unmerged PRs and PRs to the owner's own or employer's repositories are
left out. Other accounts to leave out (an employer's organisation, a friend's repositories) are
read from SKIP_OWNERS, comma-separated, so their names don't live in this public file.

Usage: SKIP_OWNERS=org1,user2 python tools/fetch_github.py
"""
import io
import json
import os
import subprocess
import urllib.request
from collections import defaultdict
from datetime import date
from pathlib import Path

from PIL import Image, ImageOps

LOGIN = "vinayakgarg20"
SKIP_OWNERS = {LOGIN, *filter(None, os.environ.get("SKIP_OWNERS", "").split(","))}
OUT = Path("data/github.json")
AVATARS = Path("data/orgs")

# how each owner is named on the page; personal accounts are named by their project
OWNER_NAMES = {
    "hyparam": "Hyperparam", "geotiffjs": "geotiff.js", "fideus-labs": "Fideus Labs",
    "developmentseed": "Development Seed", "Kitware": "Kitware", "zarr-developers": "Zarr",
    "vitessce": "Vitessce", "visgl": "vis.gl", "pearcetm": "GeoTIFFTileSource", "manzt": "zarrita.js",
    "ivmartel": "DWV", "hms-dbmi": "HMS DBMI", "google": "Google", "genome-spy": "GenomeSpy",
    "duckdb": "DuckDB", "dcmjs-org": "dcmjs", "dask": "Dask", "cogeotiff": "cogeotiff",
    "bioio-devs": "BioIO", "apache": "Apache Arrow", "ImagingDataCommons": "Imaging Data Commons",
}


def gh(*args: str) -> str:
    return subprocess.run(["gh", *args], check=True, capture_output=True, text=True).stdout


def calendar() -> dict:
    q = """query { viewer { contributionsCollection { contributionCalendar {
      totalContributions weeks { contributionDays { date contributionCount } } } } } }"""
    c = json.loads(gh("api", "graphql", "-f", f"query={q}"))["data"]["viewer"]["contributionsCollection"]
    cal = c["contributionCalendar"]
    days = [[d["date"], d["contributionCount"]] for w in cal["weeks"] for d in w["contributionDays"]]
    return {"total": cal["totalContributions"], "days": days}


def projects() -> list:
    rows = json.loads(gh("search", "prs", "--author", LOGIN, "--limit", "300",
                         "--json", "repository,state,isDraft,title,url,createdAt"))
    by_owner = defaultdict(lambda: defaultdict(lambda: {"merged": [], "open": []}))
    for r in rows:
        owner, repo = r["repository"]["nameWithOwner"].split("/")
        state = r["state"].lower()
        if owner in SKIP_OWNERS or r["isDraft"] or state not in ("merged", "open"):
            continue
        by_owner[owner][repo][state].append({"title": r["title"], "url": r["url"], "date": r["createdAt"][:10]})
    out = []
    for owner, repos in by_owner.items():
        merged = sum(len(v["merged"]) for v in repos.values())
        opened = sum(len(v["open"]) for v in repos.values())
        out.append({"owner": owner, "name": OWNER_NAMES.get(owner, owner), "merged": merged, "open": opened,
                    "repos": [{"repo": k, **v} for k, v in sorted(repos.items())]})
    out.sort(key=lambda o: (-o["merged"], -(o["merged"] + o["open"]), o["name"].lower()))
    return out


def save_avatar(owner: str) -> None:
    AVATARS.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(f"https://github.com/{owner}.png?size=96") as r:
        im = Image.open(io.BytesIO(r.read())).convert("RGBA")
    bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
    grey = ImageOps.grayscale(Image.alpha_composite(bg, im)).resize((64, 64), Image.LANCZOS)
    grey.save(AVATARS / f"{owner}.png", optimize=True)


def main() -> None:
    projs = projects()
    for p in projs:
        save_avatar(p["owner"])
    data = {"fetched": date.today().isoformat(), "calendar": calendar(), "projects": projs}
    OUT.write_text(json.dumps(data, separators=(",", ":")))
    m = sum(p["merged"] for p in projs)
    o = sum(p["open"] for p in projs)
    print(f"{data['calendar']['total']} contributions; {len(projs)} owners, "
          f"{sum(len(p['repos']) for p in projs)} projects, {m} merged, {o} open")


if __name__ == "__main__":
    main()
