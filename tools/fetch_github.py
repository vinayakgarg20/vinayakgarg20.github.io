"""Write the GitHub activity the open-source section shows: the contribution calendar, what was public on
each day of it, and the pull requests sent to other people's projects.

It reads public data only, so the token GitHub gives a workflow is enough. The calendar is the one on
the public profile, which counts private contributions too, but only as a number: nothing about a
private repository is written here, not even under a local token that can see it. A day's private count
is its calendar count less its public contributions, which is what GitHub's own restricted total adds
up to.

Open source means a public repository owned by someone else with at least MIN_STARS stars, or one of
PACKAGES. Forking a project doesn't count as open-source work, though the pull requests sent from the fork do. Smaller repositories (coursework, friends' projects, forks kept by other teams)
are counted but never named. Drafts and pull requests closed without merging are left out of the list.

.github/workflows/github-stats.yml runs this every few hours and puts the result on the `stats`
branch, where the page reads it. The copy in data/ is what the page shows until then.

Usage: GITHUB_TOKEN=$(gh auth token) python tools/fetch_github.py <out_dir>
"""
import json
import os
import sys
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

LOGIN = "vinayakgarg20"
MIN_STARS = 3
PACKAGES = {"geotiff-jpeg2000"}
WINDOW = timedelta(days=92)      # short enough that no repository has 100 commit days in one window

REPO = "repository { name nameWithOwner isPrivate isFork stargazerCount owner { login } }"
PR = f"url title state isDraft createdAt mergedAt {REPO}"
CALENDAR = """query($login: String!) { user(login: $login) { contributionsCollection { startedAt
  contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } } } } }"""
COMMITS = f"""query($login: String!, $from: DateTime!, $to: DateTime!) {{ user(login: $login) {{
  contributionsCollection(from: $from, to: $to) {{ commitContributionsByRepository(maxRepositories: 100) {{
    {REPO} contributions(first: 100) {{ pageInfo {{ hasNextPage }} nodes {{ occurredAt commitCount }} }} }} }} }} }}"""
# each kind of contribution: the connection, and what a node carries
KINDS = {
    "pr": ("pullRequestContributions", f"pullRequest {{ {PR} }}"),
    "issue": ("issueContributions", f"issue {{ url title {REPO} }}"),
    "review": ("pullRequestReviewContributions", f"pullRequest {{ {PR} }}"),
    "made": ("repositoryContributions", REPO),
}
EVENTS = """query($login: String!, $from: DateTime!, $to: DateTime!, $after: String) { user(login: $login) {
  contributionsCollection(from: $from, to: $to) { %s(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor } nodes { occurredAt %s } } } } }"""
SEARCH = f"""query($q: String!, $after: String) {{ search(query: $q, type: ISSUE, first: 100, after: $after) {{
  pageInfo {{ hasNextPage endCursor }} nodes {{ ... on PullRequest {{ {PR} }} }} }} }}"""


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


def stamp(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def kind(repo: dict) -> str:
    """private, oss, own (my other public repositories) or small (someone else's, too small to name)"""
    if repo["isPrivate"]:
        return "private"
    if repo["owner"]["login"] == LOGIN:
        return "oss" if repo["name"] in PACKAGES else "own"
    return "oss" if repo["stargazerCount"] >= MIN_STARS else "small"


def calendar() -> tuple:
    col = graphql(CALENDAR, login=LOGIN)["user"]["contributionsCollection"]
    cal, start = col["contributionCalendar"], stamp(col["startedAt"])
    # GitHub counts days in the viewer's time zone and starts the year at its midnight, so that midnight
    # gives the offset to put each contribution on the same day the calendar does
    clock = timedelta(hours=start.hour, minutes=start.minute)
    offset = -clock if clock <= timedelta(hours=12) else timedelta(days=1) - clock
    days = [[d["date"], d["contributionCount"]] for w in cal["weeks"] for d in w["contributionDays"]]
    return cal["totalContributions"], days, start, offset


def windows(start: datetime):
    end = datetime.now(timezone.utc)
    while start < end:
        yield start.isoformat(), min(start + WINDOW, end).isoformat()
        start += WINDOW


def events(start: datetime):
    """every contribution in the calendar's year: (when, kind, node)"""
    for frm, to in windows(start):
        for r in graphql(COMMITS, login=LOGIN, **{"from": frm, "to": to})["user"]["contributionsCollection"]["commitContributionsByRepository"]:
            c = r["contributions"]
            if c["pageInfo"]["hasNextPage"]:
                raise SystemExit(f"more commit days than one page in {frm}..{to}; make WINDOW shorter")
            for n in c["nodes"]:
                yield n["occurredAt"], "commits", {"repository": r["repository"], "n": n["commitCount"]}
        for k, (field, node) in KINDS.items():
            after = None
            while True:
                page = graphql(EVENTS % (field, node), login=LOGIN, after=after, **{"from": frm, "to": to})
                page = page["user"]["contributionsCollection"][field]
                for n in page["nodes"]:
                    yield n["occurredAt"], k, n
                if not page["pageInfo"]["hasNextPage"]:
                    break
                after = page["pageInfo"]["endCursor"]


def pr_entry(pr: dict, offset: timedelta) -> dict:
    day = lambda iso: (stamp(iso) + offset).date().isoformat() if iso else None
    return {"url": pr["url"], "repo": pr["repository"]["name"], "title": pr["title"],
            "state": "merged" if pr["state"] == "MERGED" else "open", "opened": day(pr["createdAt"]), "merged": day(pr["mergedAt"])}


def listed(pr: dict) -> bool:
    return kind(pr["repository"]) == "oss" and pr["repository"]["owner"]["login"] != LOGIN \
        and not pr["isDraft"] and pr["state"] in ("MERGED", "OPEN")


def searched() -> list:
    out, after = [], None
    while True:
        page = graphql(SEARCH, q=f"author:{LOGIN} is:pr is:public -user:{LOGIN}", after=after)["search"]
        out += page["nodes"]
        if not page["pageInfo"]["hasNextPage"]:
            return out
        after = page["pageInfo"]["endCursor"]


def main(out: str) -> None:
    total, days, start, offset = calendar()
    on = {d: n for d, n in days}
    public, oss, items = defaultdict(int), defaultdict(int), defaultdict(list)
    prs = {}
    seen = set()
    for when, k, node in events(start):
        # windows that meet in the middle of a day can both return that day's commits
        key = (k, when, json.dumps(node, sort_keys=True))
        if key in seen:
            continue
        seen.add(key)
        thing = node.get("pullRequest") or node.get("issue") or node
        repo = thing["repository"] if "repository" in thing else thing
        what = kind(repo)
        if what == "private":
            continue
        day = (stamp(when) + offset).date().isoformat()
        n = node.get("n", 1)
        public[day] += n
        if what == "oss":
            oss[day] += n
        if what == "small":
            continue
        if k == "pr" and listed(thing):
            prs[thing["url"]] = pr_entry(thing, offset)
        item = {"kind": k, "repo": repo["name"], "oss": what == "oss"}
        if k == "commits":
            item.update(n=n, url=f"https://github.com/{repo['nameWithOwner']}/commits?author={LOGIN}")
        elif k == "made":
            item.update(fork=repo["isFork"], url=f"https://github.com/{repo['nameWithOwner']}")
        else:
            item.update(url=thing["url"], title=thing["title"])
            if "state" in thing:
                item["state"] = "merged" if thing["state"] == "MERGED" else "closed" if thing["state"] == "CLOSED" else "open"
        items[day].append(item)
    # search reaches past the calendar's year; the contributions above catch pull requests it hasn't indexed yet
    for pr in searched():
        if pr.get("url") and listed(pr):
            prs[pr["url"]] = pr_entry(pr, offset)
    off = [d for d in public if public[d] > on.get(d, 0)]
    if off:
        print(f"warning: more public contributions than the calendar shows on {', '.join(sorted(off))}")
    if not prs or not total:      # an empty answer is a failed read, not a year without work
        raise SystemExit("GitHub returned no pull requests or no contributions; nothing written")
    data = {
        "fetched": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "calendar": {"total": total, "days": [[d, n, oss[d], min(n, public[d])] for d, n in days]},
        "public": {d: v for d, v in sorted(items.items()) if d in on},
        "prs": sorted(prs.values(), key=lambda p: (p["opened"], p["url"]), reverse=True),
    }
    root = Path(out)
    root.mkdir(parents=True, exist_ok=True)
    (root / "github.json").write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
    p = data["prs"]
    print(f"{total} contributions, {sum(public.values())} public, {sum(oss.values())} open source; "
          f"{sum(x['state'] == 'merged' for x in p)} pull requests merged and {sum(x['state'] == 'open' for x in p)} open "
          f"across {len({x['url'].split('/pull/')[0] for x in p})} projects")


if __name__ == "__main__":
    main(sys.argv[1])
