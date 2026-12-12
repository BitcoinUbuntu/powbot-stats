"""
Build visit-videos.json: the video file behind each approved Nostr post, for
the Videos page (videos.html).

A Nostr post is a note on relays; its video sits on a media host (mostly
blossom.primal.net) and the note names it in an `imeta` tag. Looking that up
from visitors' browsers would mean every visitor opening relay connections, so
it is done here once and the page reads one small file. The page streams the
video from its own host when someone presses play: nothing is copied or hosted
by us.

Notes never change once published, so a note looked up once is never looked up
again: the existing file is the cache, and each run only asks the relays about
posts it has not seen (and retries a few times for ones not found yet).

The file holds post URL -> video URL, type, size and length. No post text, no
amounts, nothing the tracker does not already show apart from the video's URL.

Run from the repo root (needs nostr-sdk, the version the bot pins):

    python scripts/resolve_visit_videos.py
    python scripts/resolve_visit_videos.py --tracker tracker-data-epoch7.json

Each --tracker adds a tracker file; posts in none of them are dropped from the
output, so after a rollover pass the frozen file as well as the live one.

On the server (root crontab, every 5 minutes, 2 minutes after export_data.sh),
it reads the fresh export and writes next to it, where Caddy serves it as
api.powbot.africa/data/visit-videos.json. Never point --out into
/opt/powbot-stats: an uncommitted change there stops the twice-daily push.

    /opt/telegram-bot/venv/bin/python /opt/powbot-stats/scripts/resolve_visit_videos.py \
        --tracker /opt/powbot-data/tracker-data.json --out /opt/powbot-data/visit-videos.json
"""

import argparse
import asyncio
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# The relays the bot reads posts from (telegram-bot bot.py, nostr_relays), so a
# post the bot could check can be found here too. Relay hints in a post's
# nevent are added on top.
RELAYS = [
    "wss://relay.damus.io",
    "wss://relay.primal.net",
    "wss://nos.lol",
    "wss://relay.ditto.pub",
    "wss://relay.nostr.net",
    "wss://relay.fountain.fm",
    "wss://nostr-01.yakihonne.com",
    "wss://nostr-02.yakihonne.com",
    "wss://relay.dwadziesciajeden.pl/",
]
FETCH_TIMEOUT = timedelta(seconds=15)
MAX_TRIES = 5   # a note not found after this many runs is left alone

NOTE_RE = re.compile(r"(nevent1[a-z0-9]+|note1[a-z0-9]+)", re.IGNORECASE)
VIDEO_EXT = (".mp4", ".webm", ".mov", ".m4v")
CONTENT_URL_RE = re.compile(r"https://[^\s\"'<>]+", re.IGNORECASE)


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def is_video_url(url):
    path = url.split("?", 1)[0].split("#", 1)[0].lower()
    return path.endswith(VIDEO_EXT)


def video_from_event(event):
    """The note's first video: from an imeta tag, else a video link in the text."""
    for tag in event.tags().to_vec():
        parts = tag.as_vec()
        if not parts or parts[0] != "imeta":
            continue
        fields = {}
        for part in parts[1:]:
            key, _, value = part.partition(" ")
            fields.setdefault(key, value.strip())
        url = fields.get("url", "")
        mime = fields.get("m", "")
        if not url.startswith("https://"):
            continue
        if not (mime.startswith("video/") or (not mime and is_video_url(url))):
            continue
        video = {"video": url, "type": mime or None}
        width, _, height = fields.get("dim", "").partition("x")
        if width.isdigit() and height.isdigit():
            video["width"], video["height"] = int(width), int(height)
        try:
            video["duration"] = round(float(fields["duration"]), 1)
        except (KeyError, ValueError):
            pass
        return video
    for url in CONTENT_URL_RE.findall(event.content()):
        url = url.rstrip(".,)")
        if is_video_url(url):
            return {"video": url, "type": None}
    return None


def nostr_posts(tracker_paths):
    """post_url -> note id (bech32) for every approved Nostr post."""
    posts = {}
    for path in tracker_paths:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        for sub in data.get("submissions", []):
            url = sub.get("post_url") or ""
            if sub.get("status") != "Processed":
                continue
            match = NOTE_RE.search(url)
            if match:
                posts[url] = match.group(1)
    return posts


async def fetch_videos(wanted):
    """{post_url: bech32} -> {post_url: video dict or None}."""
    from nostr_sdk import Client, EventId, Filter, Nip19Event, RelayUrl

    ids, by_hex, hints = [], {}, set()
    for url, bech in wanted.items():
        try:
            if bech.lower().startswith("nevent1"):
                decoded = Nip19Event.from_bech32(bech)
                event_id = decoded.event_id()
                hints.update(str(r) for r in (decoded.relays() or []))
            else:
                event_id = EventId.parse(bech)
        except Exception as e:
            print(f"  skip {url}: {e}", file=sys.stderr)
            continue
        ids.append(event_id)
        by_hex.setdefault(event_id.to_hex(), []).append(url)

    found = {}
    if not ids:
        return found

    client = Client()
    for relay in RELAYS + sorted(h for h in hints if h.startswith("wss://")):
        try:
            await client.add_relay(RelayUrl.parse(relay))
        except Exception:
            pass
    await client.connect()
    try:
        # Relays cap how many ids one filter may hold: ask in batches
        for start in range(0, len(ids), 100):
            events = await client.fetch_events(Filter().ids(ids[start:start + 100]), FETCH_TIMEOUT)
            for event in events.to_vec():
                for url in by_hex.get(event.id().to_hex(), []):
                    found[url] = video_from_event(event)
    finally:
        await client.disconnect()
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--tracker", action="append",
                        help="tracker file to read (repeatable; default tracker-data.json)")
    parser.add_argument("--out", default=os.path.join(ROOT, "visit-videos.json"))
    args = parser.parse_args()
    trackers = args.tracker or [os.path.join(ROOT, "tracker-data.json")]

    posts = nostr_posts(trackers)

    old = {}
    if os.path.exists(args.out):
        with open(args.out, encoding="utf-8") as f:
            old = json.load(f).get("posts", {})

    # Keep what is settled; ask again about anything not found yet
    entries = {url: old[url] for url in posts if url in old}
    wanted = {url: bech for url, bech in posts.items()
              if url not in entries
              or (not entries[url].get("video") and entries[url].get("tries", 0) < MAX_TRIES
                  and not entries[url].get("no_video"))}

    if wanted:
        print(f"Asking relays about {len(wanted)} post(s)...")
        found = asyncio.run(fetch_videos(wanted))
        for url in wanted:
            if url in found and found[url]:
                entries[url] = found[url]
            elif url in found:
                # The note exists but names no video: settled, never asked again
                entries[url] = {"video": None, "no_video": True}
            else:
                tries = entries.get(url, {}).get("tries", 0) + 1
                entries[url] = {"video": None, "tries": tries}

    with_video = sum(1 for e in entries.values() if e.get("video"))
    output = {
        "last_updated": now_iso(),
        "about": "Video files behind approved Nostr posts, from each note's imeta tag. "
                 "Built by scripts/resolve_visit_videos.py.",
        "posts": dict(sorted(entries.items())),
    }
    tmp = args.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=1, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, args.out)
    print(f"{len(posts)} approved Nostr post(s), {with_video} with a video -> {os.path.relpath(args.out, ROOT)}")


if __name__ == "__main__":
    main()
