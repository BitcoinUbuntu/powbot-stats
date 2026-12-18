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

The length comes from the note's imeta tag. Where the note gives none (some
apps leave it out), it is read once from the MP4 itself: a ranged request for
the file's first 64 KB, where the header that records the length usually sits
(a few more small requests if it sits further in), from the known media hosts
only (LENGTH_HOSTS). Nothing else is fetched and no tool is needed beyond Python. A file whose length can't be read is tried
again on the next few runs, then left without one.

Run from the repo root (needs nostr-sdk, the version the bot pins):

    python scripts/resolve_visit_videos.py
    python scripts/resolve_visit_videos.py --tracker tracker-data-epoch7.json

Each --tracker adds a tracker file; posts in none of them are dropped from the
output.

Finished epochs are done once, by hand, into a file of their own committed next
to the frozen tracker (videos.html loads it when that epoch is picked). At each
rollover, once the epoch is frozen:

    python scripts/resolve_visit_videos.py --tracker tracker-data-epoch7.json \
        --out visit-videos-epoch7.json --all-lengths

Run it again to pick up a note the relays did not have the first time.

A note not found within GIVE_UP_AFTER (48 hours) of its first try is left
alone, shown as "Video not found".
After adding a relay that has it, run once with --retry-missing (same --tracker
and --out) to ask about those notes again; a found note is settled for good.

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
import struct
import sys
import urllib.error
import urllib.parse
import urllib.request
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
    # Snort's default relay: Snort users' notes may reach only this one (bot cc32624)
    "wss://relay.snort.social",
    "wss://relay.dwadziesciajeden.pl/",
]
FETCH_TIMEOUT = timedelta(seconds=15)
# A note not found is asked about on every run for this long, then left alone. A span, not a
# count of runs: five runs was 25 minutes, so a relay outage that long marked posts "Video not
# found" for good (audit, 17 Dec 2026).
GIVE_UP_AFTER = timedelta(hours=48)
MAX_TRIES = 5   # entries from before GIVE_UP_AFTER carry only this count

NOTE_RE = re.compile(r"(nevent1[a-z0-9]+|note1[a-z0-9]+)", re.IGNORECASE)
VIDEO_EXT = (".mp4", ".webm", ".mov", ".m4v")
CONTENT_URL_RE = re.compile(r"https://[^\s\"'<>]+", re.IGNORECASE)

# Reading a length from the file, for notes that give none
MP4_TYPES = ("video/mp4", "video/quicktime", "video/x-m4v")
MP4_EXT = (".mp4", ".mov", ".m4v")
CHUNK = 64 * 1024
MAX_READS = 4         # ranged requests per file, at most
MAX_LENGTH_TRIES = 3  # runs that may try a file before it is left without a length
LENGTHS_PER_RUN = 40  # keeps a run well inside the cron's 180 s timeout
HTTP_TIMEOUT = 15
USER_AGENT = "powbot-visit-videos (+https://powbot.africa/videos.html)"

# Lengths are read only from these media hosts (and their subdomains), over https, and a
# redirect is followed only to another of them: a note names any URL it likes, and the reader
# runs on the PoWBoT VPS (and, at rollover, on Glenn's machine), where a redirect could point
# it at an inside address (audit, 17 Dec 2026). blossom.primal.net sends its files from
# r2a.primal.net. A video on another host keeps the length its note gives, or none.
LENGTH_HOSTS = ("primal.net", "nostr.build")


def length_host_ok(url):
    parts = urllib.parse.urlsplit(url)
    host = (parts.hostname or "").lower()
    return parts.scheme == "https" and any(host == h or host.endswith("." + h) for h in LENGTH_HOSTS)


class _KnownHostsOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not length_host_ok(newurl):
            raise urllib.error.HTTPError(req.full_url, code, "redirect to a host not in LENGTH_HOSTS",
                                         headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_opener = urllib.request.build_opener(_KnownHostsOnly)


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


def read_range(url, start, length):
    """Bytes start..start+length-1 of url, and the file's total size."""
    if not length_host_ok(url):
        raise ValueError("not a known media host")
    req = urllib.request.Request(url, headers={
        "Range": f"bytes={start}-{start + length - 1}", "User-Agent": USER_AGENT})
    with _opener.open(req, timeout=HTTP_TIMEOUT) as resp:
        if resp.status != 206:
            raise ValueError("host does not serve part of a file")
        total = int(resp.headers.get("Content-Range", "").rsplit("/", 1)[-1])
        return resp.read(length), total


def mp4_length(url):
    """Seconds, from the MP4's movie header (moov > mvhd), or None.

    Walks the top-level boxes by their headers, reading 64 KB at a time from
    where the next box starts, so the video data itself is never downloaded.
    """
    offset, buf, buf_at, total = 0, b"", 0, None
    for _ in range(MAX_READS):
        if not buf_at <= offset < buf_at + len(buf) - 16:
            buf, total = read_range(url, offset, CHUNK)
            buf_at = offset
        while offset + 16 <= buf_at + len(buf):
            i = offset - buf_at
            size, kind = struct.unpack(">I4s", buf[i:i + 8])
            header = 8
            if size == 1:
                size, header = struct.unpack(">Q", buf[i + 8:i + 16])[0], 16
            elif size == 0:
                size = total - offset
            if kind == b"moov":
                if i + size > len(buf):           # read the whole box (small: an index)
                    if size > 4 * CHUNK:
                        return None
                    buf, _ = read_range(url, offset, size)
                    buf_at, i = offset, 0
                child = i + header
                cs, ck = struct.unpack(">I4s", buf[child:child + 8])
                while ck != b"mvhd" and cs >= 8 and child + cs + 8 <= i + size:
                    child += cs
                    cs, ck = struct.unpack(">I4s", buf[child:child + 8])
                if ck != b"mvhd":
                    return None
                version = buf[child + 8]
                if version == 1:
                    scale, dur = struct.unpack(">IQ", buf[child + 28:child + 40])
                else:
                    scale, dur = struct.unpack(">II", buf[child + 20:child + 28])
                seconds = dur / scale if scale else 0
                return round(seconds, 1) if 0 < seconds < 6 * 3600 else None
            if size < header or offset + size >= total:
                return None
            offset += size
    return None


def is_mp4(entry):
    if entry.get("type"):
        return entry["type"].lower() in MP4_TYPES
    return entry["video"].split("?", 1)[0].lower().endswith(MP4_EXT)


def fill_lengths(entries, limit=LENGTHS_PER_RUN):
    """Read a length from the file for videos whose note gave none."""
    todo = [url for url, e in entries.items()
            if e.get("video") and "duration" not in e and is_mp4(e) and length_host_ok(e["video"])
            and e.get("length_tries", 0) < MAX_LENGTH_TRIES][:limit]
    if todo:
        print(f"Reading the length of {len(todo)} video file(s)...")
    for url in todo:
        entry = entries[url]
        try:
            seconds = mp4_length(entry["video"])
        except Exception as e:
            print(f"  length of {entry['video']}: {e}", file=sys.stderr)
            seconds = None
        if seconds:
            entry["duration"] = seconds
            entry.pop("length_tries", None)
        else:
            entry["length_tries"] = entry.get("length_tries", 0) + 1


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


def still_asking(entry, now):
    """A note not found yet is asked about again until GIVE_UP_AFTER from its first try."""
    since = entry.get("since")
    if not since:  # written before the span: the old count of runs decides
        return entry.get("tries", 0) < MAX_TRIES
    first = datetime.strptime(since, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    return now - first < GIVE_UP_AFTER


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--tracker", action="append",
                        help="tracker file to read (repeatable; default tracker-data.json)")
    parser.add_argument("--out", default=os.path.join(ROOT, "visit-videos.json"))
    parser.add_argument("--all-lengths", action="store_true",
                        help=f"read every missing length now, not {LENGTHS_PER_RUN} a run (a one-off backfill)")
    parser.add_argument("--retry-missing", action="store_true",
                        help="ask again about notes given up on "
                             f"({GIVE_UP_AFTER.total_seconds() / 3600:.0f} hours after the first try; "
                             "once, after adding a relay)")
    args = parser.parse_args()
    trackers = args.tracker or [os.path.join(ROOT, "tracker-data.json")]

    posts = nostr_posts(trackers)

    old = {}
    if os.path.exists(args.out):
        with open(args.out, encoding="utf-8") as f:
            old = json.load(f).get("posts", {})

    # Keep what is settled; ask again about anything not found yet
    entries = {url: old[url] for url in posts if url in old}
    now = datetime.now(timezone.utc)
    wanted = {url: bech for url, bech in posts.items()
              if url not in entries
              or (not entries[url].get("video") and not entries[url].get("no_video")
                  and (args.retry_missing or still_asking(entries[url], now)))}

    if wanted:
        print(f"Asking relays about {len(wanted)} post(s)...")
        found = asyncio.run(fetch_videos(wanted))
        if not found:
            # Every relay unreachable looks exactly like this: nostr-sdk raises nothing
            print(f"  warning: no relay returned any of the {len(wanted)} note(s)", file=sys.stderr)
        for url in wanted:
            if url in found and found[url]:
                entries[url] = found[url]
            elif url in found:
                # The note exists but names no video: settled, never asked again
                entries[url] = {"video": None, "no_video": True}
            else:
                before = entries.get(url, {})
                entries[url] = {"video": None, "tries": before.get("tries", 0) + 1,
                                "since": before.get("since") or now.strftime("%Y-%m-%dT%H:%M:%SZ")}

    fill_lengths(entries, None if args.all_lengths else LENGTHS_PER_RUN)

    with_video = sum(1 for e in entries.values() if e.get("video"))
    output = {
        "last_updated": now_iso(),
        "about": "Video files behind approved Nostr posts, from each note's imeta tag "
                 "(a length the note leaves out is read from the file's header). "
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
