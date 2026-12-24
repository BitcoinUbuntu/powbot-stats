# Scripts

Run these from the repo root. They use only the Python standard library unless noted.

| Script | What it does | When |
|---|---|---|
| `build_merchants_seen.py` | Writes `merchants-seen.json`, the merchant names from finished epochs (the homepage marks new ones) | Every epoch rollover, after freezing `stats.json` |
| `build_merchants_index.py` | Writes `merchants-index.json`, the index behind the Directory's Merchants tab | Every epoch rollover |
| `build_epoch_weeks.py` | Writes `weeks.json`: the weeks each project was active in every finished epoch, small enough for an LLM to read whole. Stops if its counts differ from `stats-epochN.json` | Every epoch rollover, after freezing the stats and tracker files and checking the dates at the top of the script |
| `make_project_covers.py` | Makes `images/members/<id>/cover.webp`, the title card a visit's video shows before Play (`visit-video.js`): a gallery photo (or a frame picked from the project's own video, `--source`) in two-tone LCD green, the logo round in the bottom-right corner. Keeps existing covers unless `--force`. Needs Pillow | Once for every new member: `--only <id>`. Again with `--force` when a member's logo or gallery changes |

Commit the generated JSON files.

## Scripts the server runs

Three scripts are not in this repo. They live in the bot's repository, in `site_jobs/`, because the server runs them and the server runs no code from this repo. Each is given this repo's folder, or its files, by name.

| Script | What it does | When |
|---|---|---|
| `build_project_merchants.py` | Writes `project-merchants.json`: the merchants each project has paid, with approved posts per epoch, the current one included. Small enough for an LLM to read whole. Stops if its counts differ from the stats files | Twice a day in the server's stats job, after `data_changed.py` says the data changed and before the commit. Also at every epoch rollover, after updating `epoch-config.js`: `python ../telegram-bot/site_jobs/build_project_merchants.py .` |
| `resolve_visit_videos.py` | Writes `visit-videos.json`, the video file behind each approved Nostr post, for the Videos page (`videos.html`). Asks Nostr relays only about posts it has not seen yet. Needs `nostr-sdk`, the version the bot pins | Run by the server every 5 minutes, into the folder served at `api.powbot.africa/data/`. By hand only to refresh the repo copy, the fallback: `python ../telegram-bot/site_jobs/resolve_visit_videos.py --tracker tracker-data.json --out visit-videos.json` |
| `data_changed.py` | Says whether the exported data has meaningfully changed since the last commit, ignoring generation timestamps | Used by the server's twice-daily stats job |
