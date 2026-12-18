"""
Build weeks.json: for every finished epoch, which weeks each project had at
least one approved post. Small, for people and LLMs that can't open the full
tracker-data-epochN.json (up to 2 MB). One file for all epochs, so the link to
it in the data skill (SKILL.md) never changes.

A week runs Monday to Sunday, UTC. A part week at the start or end of an epoch
counts as a week; `weeks` in the file gives the dates each one covers. A post
belongs to the week it was submitted to the bot (its tracker timestamp), not
the week it was published on X or Nostr. Epoch 4's tracker was rebuilt from its
stats and has dates only, with no time. Counts only: no amounts, no addresses.

The script checks every project's approved posts against stats-epochN.json and
stops without writing anything if they differ.

==> AT EACH EPOCH ROLLOVER: after freezing stats-epochN.json and
    tracker-data-epochN.json, check the epoch's dates in EPOCHS below (add the
    next one while you are here), run this from the repo root and commit the
    result:

        python scripts/build_epoch_weeks.py
"""

import glob
import json
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import date, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = "weeks.json"

# First and last day of each epoch, UTC. Epoch 5 is published as starting on
# 24 March (CAT); its first posts came in late on the 23rd, UTC.
EPOCHS = {
    4: ("2026-01-13", "2026-03-04"),
    5: ("2026-03-23", "2026-07-03"),
    6: ("2026-07-20", "2026-10-21"),
    7: ("2026-11-23", "2027-02-21"),
}

# Said in that epoch's `note`, so a reader sees it without opening this script
DATE_NOTES = {
    4: "Epoch 4 posts carry a date but no time, and the data does not say whether it is "
       "the submission date, so a post near a Monday could belong to the week beside it.",
}
SUBMITTED_NOTE = "A post belongs to the week it was submitted to PoWBoT."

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


def monday(day):
    return day - timedelta(days=day.weekday())


def build(epoch, countries):
    first_day, last_day = (date.fromisoformat(d) for d in EPOCHS[epoch])
    first_monday = monday(first_day)
    total = (monday(last_day) - first_monday).days // 7 + 1

    posts = Counter()
    active = defaultdict(set)
    for s in load(f"tracker-data-epoch{epoch}.json")["submissions"]:
        if s.get("status") != "Processed":
            continue
        day = date.fromisoformat(s["timestamp"][:10])
        if not first_day <= day <= last_day:
            sys.exit(f"Epoch {epoch}: approved post dated {day} is outside {first_day} to {last_day}")
        name, country = split_name(s["project_name"])
        countries.setdefault(name, country)
        posts[name] += 1
        active[name].add((monday(day) - first_monday).days // 7 + 1)

    published = {split_name(p["name"])[0]: p["count"] for p in load(f"stats-epoch{epoch}.json")["top_projects"]}
    if dict(posts) != published:
        differ = sorted(n for n in set(posts) | set(published) if posts.get(n) != published.get(n))
        sys.exit(f"Epoch {epoch}: approved posts differ from stats-epoch{epoch}.json for {', '.join(differ)}")

    weeks = []
    for i in range(total):
        start = first_monday + timedelta(weeks=i)
        weeks.append({
            "week": i + 1,
            "from": max(start, first_day).isoformat(),
            "to": min(start + timedelta(days=6), last_day).isoformat(),
        })
    projects = [{
        "name": n,
        "country": countries.get(n, ""),
        "posts_approved": posts[n],
        "weeks_active": len(active[n]),
        "active_in_weeks": sorted(active[n]),
    } for n in sorted(posts, key=lambda n: (-len(active[n]), n.casefold()))]

    return {
        "epoch": epoch,
        "start": first_day.isoformat(),
        "end": last_day.isoformat(),
        "note": DATE_NOTES.get(epoch, SUBMITTED_NOTE),
        "total_weeks": total,
        "weeks": weeks,
        "projects": projects,
    }


def dump(data):
    """JSON with one week or project per line: small, and readable as text."""
    parts = []
    for key, value in data.items():
        if key == "epochs":
            parts.append('"epochs": [\n' + ",\n".join(dump(v) for v in value) + "\n]")
        elif isinstance(value, list):
            rows = ",\n".join("  " + json.dumps(v, ensure_ascii=False) for v in value)
            parts.append(f'"{key}": [\n{rows}\n]')
        else:
            parts.append(f'"{key}": {json.dumps(value, ensure_ascii=False)}')
    return "{\n" + ",\n".join(parts) + "\n}"


def main():
    frozen = sorted(int(m.group(1)) for p in glob.glob(os.path.join(ROOT, "tracker-data-epoch*.json"))
                    if (m := re.search(r"tracker-data-epoch(\d+)\.json$", p)))
    missing = [n for n in frozen if n not in EPOCHS]
    if missing:
        sys.exit(f"Add the dates of Epoch {', '.join(map(str, missing))} to EPOCHS first")

    countries = {m["name"]: m.get("country", "") for m in load("members.json")["members"]}
    # Latest first: the epoch people ask about most, and the last to go if a tool cuts the file
    epochs = [build(n, countries) for n in reversed(frozen)]
    out = {
        "description": "The weeks in which each project had at least one approved post, for every finished "
                       "epoch from Epoch 4, latest first. Weeks run Monday to Sunday, UTC; part weeks at the "
                       "start or end of an epoch count. Projects with no approved post in an epoch are not "
                       "listed there. Made from the tracker files by scripts/build_epoch_weeks.py.",
        "epochs": epochs,
    }
    text = dump(out) + "\n"
    json.loads(text)
    with open(os.path.join(ROOT, OUT), "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    for e in epochs:
        every = sum(p["weeks_active"] == e["total_weeks"] for p in e["projects"])
        print(f"Epoch {e['epoch']}: {len(e['projects'])} projects, {e['total_weeks']} weeks, {every} active every week")
    print(f"{OUT}: {len(text):,} characters")


if __name__ == "__main__":
    main()
