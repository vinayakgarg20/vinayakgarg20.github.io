"""Write the GitHub activity the open-source section shows: the contribution calendar and the outside
projects with merged or open pull requests.

It reads public data only, so the token GitHub gives a workflow is enough. The calendar is the one on
the public profile, which counts private contributions too. Drafts, closed unmerged pull requests and
the owner's own repositories are left out, and so are repositories with fewer than MIN_STARS stars,
which are coursework and friends' projects rather than open-source work.

.github/workflows/github-stats.yml runs this every few hours and puts the result on the `stats`
branch, where the page reads it. The copy in data/ is what the page shows until then.

Usage: GITHUB_TOKEN=$(gh auth token) python tools/fetch_github.py <out_dir>
"""
import json
import os
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

LOGIN = "vinayakgarg20"
MIN_STARS = 3
# projects better known by a name their owner's profile doesn't carry
NAMES = {
    "hyparam": "Hyperparam", "geotiffjs": "geotiff.js", "fideus-labs": "Fideus Labs", "zarr-developers": "Zarr",
    "visgl": "vis.gl", "pearcetm": "GeoTIFFTileSource", "manzt": "zarrita.js", "ivmartel": "DWV",
    "hms-dbmi": "HMS DBMI", "genome-spy": "GenomeSpy", "duckdb": "DuckDB", "dcmjs-org": "dcmjs", "dask": "Dask",
    "cogeotiff": "cogeotiff", "bioio-devs": "BioIO", "apache": "Apache Arrow", "vitessce": "Vitessce",
    "ImagingDataCommons": "Imaging Data Commons", "developmentseed": "Development Seed", "google": "Google",
    "Kitware": "Kitware", "openlayers": "OpenLayers",
}

CALENDAR = """query($login: String!) { user(login: $login) { contributionsCollection { contributionCalendar {
  totalContributions weeks { contributionDays { date contributionCount } } } } } }"""
PULLS = """query($q: String!, $after: String) { search(query: $q, type: ISSUE, first: 100, after: $after) {
  pageInfo { hasNextPage endCursor }
  nodes { ... on PullRequest { title state isDraft createdAt repository {
    name isPrivate stargazerCount owner { login ... on Organization { name } } } } } } }"""


def graphql(query: str, **variables) -> dict:
    req = urllib.request.Request(
        "https://api.github.com/graphql",
        data=json.dumps({"query": query, "variables": variables}).encode(),
        headers={"Authorization": f"bearer {os.environ['GITHUB_TOKEN']}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        body = json.load(r)
    if body.get("errors"):
        raise RuntimeError(body["errors"])
    return body["data"]


def calendar() -> dict:
    cal = graphql(CALENDAR, login=LOGIN)["user"]["contributionsCollection"]["contributionCalendar"]
    days = [[d["date"], d["contributionCount"]] for w in cal["weeks"] for d in w["contributionDays"]]
    return {"total": cal["totalContributions"], "days": days}


def pulls() -> list:
    out, after = [], None
    while True:
        page = graphql(PULLS, q=f"author:{LOGIN} is:pr is:public -user:{LOGIN}", after=after)["search"]
        out += page["nodes"]
        if not page["pageInfo"]["hasNextPage"]:
            return out
        after = page["pageInfo"]["endCursor"]


def projects() -> list:
    owners = {}
    for pr in pulls():
        repo = pr["repository"]
        if repo["isPrivate"] or pr["isDraft"] or pr["state"] not in ("MERGED", "OPEN") or repo["stargazerCount"] < MIN_STARS:
            continue
        login = repo["owner"]["login"]
        o = owners.setdefault(login, {"owner": login, "name": NAMES.get(login) or repo["owner"].get("name") or login,
                                      "merged": 0, "open": 0, "repos": set(), "prs": []})
        o["merged" if pr["state"] == "MERGED" else "open"] += 1
        o["repos"].add(repo["name"])
        o["prs"].append({"date": pr["createdAt"][:10], "merged": pr["state"] == "MERGED", "title": pr["title"]})
    out = [{**o, "repos": sorted(o["repos"])} for o in owners.values()]
    out.sort(key=lambda o: (-o["merged"], -o["open"], o["name"].lower()))
    return out


def main(out: str) -> None:
    root = Path(out)
    root.mkdir(parents=True, exist_ok=True)
    projs = projects()
    cal = calendar()
    # an empty answer is a failed read, not a year without work: stop, and the page keeps the last good copy
    if not projs or not cal["total"]:
        raise SystemExit("GitHub returned no projects or no contributions; nothing written")
    data = {"fetched": datetime.now(timezone.utc).isoformat(timespec="seconds"), "calendar": cal, "projects": projs}
    (root / "github.json").write_text(json.dumps(data, separators=(",", ":")))
    print(f"{cal['total']} contributions; {sum(p['merged'] for p in projs)} merged and "
          f"{sum(p['open'] for p in projs)} open across {sum(len(p['repos']) for p in projs)} projects, {len(projs)} owners")


if __name__ == "__main__":
    main(sys.argv[1])
