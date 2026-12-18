"""
Build project-merchants.json: the merchants each project has paid, with the
approved posts per epoch. Small enough for an LLM to read whole, so it can
answer "Which merchants has Bitcoin Ekasi paid?" without opening the full
tracker files (up to 2 MB).

merchants-index.json lists merchants with one post count for all projects
together. This file keeps each project's own count, and adds the current epoch.

Epochs 1-3 recorded no merchants, so the file starts at the Epoch 4 testing
period ("4t"). Merchant names come from BTC Map, so the same shop has the same
name in every epoch and an exact match is enough. Counts only: no amounts, no
addresses.

The script checks every project's and merchant's approved posts against the
stats file of the same epoch, and stops without writing anything if they differ.

==> TWICE A DAY, in the server's stats job: run this after stats.json and
    tracker-data.json are exported and data_changed.py has said they changed,
    and commit the result with them:

        python scripts/build_project_merchants.py

    If it stops, the last good file stays. Don't let that stop the stats job.

==> AT EACH EPOCH ROLLOVER: after freezing stats-epochN.json and
    tracker-data-epochN.json and updating epoch-config.js, run it once more.
"""

import glob
import json
import os
import re
import sys
from collections import Counter
from datetime import date, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = "project-merchants.json"

FLAG_RE = re.compile(r"[\U0001F1E6-\U0001F1FF]{2}")
NAME_RE = re.compile(r"^(.*?)\s*\(([^()]*)\)$")


def load(name):
    with open(os.path.join(ROOT, name), encoding="utf-8") as f:
        return json.load(f)


def split_name(project_name):
    """'Bitcoin Chama (Kenya) 🇰🇪' -> ('Bitcoin Chama', 'Kenya')"""
    plain = FLAG_RE.sub("", project_name or "").strip()
    match = NAME_RE.match(plain)
    return (match.group(1), match.group(2)) if match else (plain, "")


def current_epoch():
    """Number, start and end of the current epoch, from epoch-config.js"""
    with open(os.path.join(ROOT, "epoch-config.js"), encoding="utf-8") as f:
        text = f.read().split("window.POWBOT_EPOCH", 1)[-1]
    number = re.search(r"\bnumber:\s*(\d+)", text)
    start = re.search(r"\bstart:\s*'(\d{4}-\d{2}-\d{2})", text)
    end = re.search(r"\bend:\s*'(\d{4}-\d{2}-\d{2})", text)
    if not (number and start and end):
        sys.exit("Could not read number, start and end from epoch-config.js")
    return int(number.group(1)), date.fromisoformat(start.group(1)), date.fromisoformat(end.group(1))


def count_posts(epoch, tracker, stats, countries):
    """Approved posts per (project, merchant), checked against the epoch's stats"""
    pairs = Counter()
    for s in tracker["submissions"]:
        if s.get("status") != "Processed":
            continue
        name, country = split_name(s["project_name"])
        countries.setdefault(name, country)
        pairs[(name, s["merchant_name"])] += 1

    for kind, position, rows in (("project", 0, stats["top_projects"]), ("merchant", 1, stats["top_merchants"])):
        counted, published = Counter(), Counter()
        for pair, posts in pairs.items():
            counted[pair[position]] += posts
        for row in rows:
            published[split_name(row["name"])[0] if kind == "project" else row["name"]] += row["count"]
        if counted != published:
            differ = sorted(n for n in set(counted) | set(published) if counted[n] != published[n])
            sys.exit(f"Epoch {epoch}: approved posts differ from its stats for {kind} {', '.join(differ)}")
    return pairs


def check_dates(epoch, tracker, start, end):
    """Stop if tracker-data.json is not the epoch in epoch-config.js. A day's
    grace at each end: Epoch 5's first posts came in just before midnight UTC."""
    for s in tracker["submissions"]:
        day = date.fromisoformat(s["timestamp"][:10])
        if not start - timedelta(days=1) <= day <= end:
            sys.exit(f"tracker-data.json has a post dated {day}, outside Epoch {epoch} in epoch-config.js")


def dump(data):
    """JSON with one project or merchant per line: small, and readable as text."""
    parts = []
    for key, value in data.items():
        if key != "projects":
            parts.append(f'"{key}": {json.dumps(value, ensure_ascii=False)}')
            continue
        rows = []
        for p in value:
            head = json.dumps({k: v for k, v in p.items() if k != "merchants"}, ensure_ascii=False)[:-1]
            merchants = ",\n".join("  " + json.dumps(m, ensure_ascii=False) for m in p["merchants"])
            rows.append(f'{head}, "merchants": [\n{merchants}\n]}}')
        parts.append('"projects": [\n' + ",\n".join(rows) + "\n]")
    return "{\n" + ",\n".join(parts) + "\n}\n"


def main():
    countries = {m["name"]: m.get("country", "") for m in load("members.json")["members"]}

    # Oldest first. "4t" is the testing period, whose stats are in stats-historical.json
    epochs = {"4t": count_posts("4t", load("tracker-data-epoch4t.json"),
                                load("stats-historical.json")["epochs"]["epoch4_testing"], countries)}
    frozen = sorted(int(m.group(1)) for p in glob.glob(os.path.join(ROOT, "tracker-data-epoch*.json"))
                    if (m := re.search(r"tracker-data-epoch(\d+)\.json$", p)))
    for n in frozen:
        epochs[str(n)] = count_posts(n, load(f"tracker-data-epoch{n}.json"), load(f"stats-epoch{n}.json"), countries)

    # The live files, unless the epoch in epoch-config.js is already frozen
    number, start, end = current_epoch()
    live = load("tracker-data.json")
    running = number not in frozen
    if running:
        check_dates(number, live, start, end)
        epochs[str(number)] = count_posts(number, live, load("stats.json"), countries)

    projects = {}
    for epoch, pairs in epochs.items():
        for (project, merchant), posts in pairs.items():
            projects.setdefault(project, {}).setdefault(merchant, {})[epoch] = posts

    rows = []
    for project in sorted(projects, key=str.casefold):
        merchants = [{"name": name, "posts": sum(by_epoch.values()), "epochs": by_epoch}
                     for name, by_epoch in projects[project].items()]
        merchants.sort(key=lambda m: (-m["posts"], m["name"].casefold()))
        rows.append({
            "name": project,
            "country": countries.get(project, ""),
            "merchants_paid": len(merchants),
            "posts_approved": sum(m["posts"] for m in merchants),
            "merchants": merchants,
        })

    out = {
        # data_changed.py ignores this field when it compares
        "last_updated": live["last_updated"],
        "description": "The merchants each project has paid in bitcoin, most approved posts first. "
                       "epochs gives the project's approved posts at that merchant in each epoch; "
                       "4t is the Epoch 4 testing period. Epochs 1 to 3 recorded no merchant names, so "
                       "they are not here. Counts are posts, not payments or amounts: the same visit "
                       "posted on X and on Nostr counts twice. "
                       "Made from the tracker files by scripts/build_project_merchants.py.",
        "epochs_covered": list(epochs),
        "current_epoch": str(number) if running else None,
        "projects": rows,
    }
    text = dump(out)
    json.loads(text)
    # Write beside it, then swap: a run that dies halfway leaves the old file whole
    path = os.path.join(ROOT, OUT)
    with open(path + ".tmp", "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(path + ".tmp", path)
    print(f"{OUT}: {len(rows)} projects, {sum(r['merchants_paid'] for r in rows)} project-merchant pairs, "
          f"{sum(r['posts_approved'] for r in rows)} approved posts, {len(text):,} characters")


if __name__ == "__main__":
    main()
