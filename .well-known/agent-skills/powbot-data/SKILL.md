---
name: powbot-data
description: Read PoWBoT's public data from powbot.africa. Use to answer questions about Bitcoin circular economy projects in Africa that post proof-of-work videos of paying local merchants in bitcoin, such as this epoch's standings, a project's or merchant's history, the countries taking part, or past epochs.
metadata:
  site: https://powbot.africa
  api-catalog: https://powbot.africa/.well-known/api-catalog
  openapi: https://powbot.africa/openapi.json
---

# PoWBoT data

PoWBoT tracks Bitcoin circular economy projects across Africa. Each project
films itself paying a local merchant in bitcoin and posts the video on X or
Nostr. Approved posts are counted per project, merchant and country, in
epochs of about three months. powbot.africa shows the standings; everything
it shows comes from public JSON files, with no key or sign-in needed.

## Where the data is

All files are on `https://powbot.africa/`. The current epoch's, refreshed
twice a day at 07:07 and 19:07 UTC:

| File | What it holds |
|------|---------------|
| `stats.json` | The current epoch: totals, projects, merchants, countries, daily counts |
| `tracker-data.json` | Every submission this epoch: project, merchant, post link, status, time (UTC) |
| `visit-videos.json` | Video files for approved Nostr posts, keyed by post link |

The site itself shows fresher figures than these files: allow for up to
twelve hours of difference, and quote `generated_at` (stats) or
`last_updated` (tracker) as the time of the data.

One file covers finished epochs and the current one together:

| File | What it holds |
|------|---------------|
| `project-merchants.json` | The merchants each project has paid, with its approved posts at each one per epoch, from the Epoch 4 testing period on. About 30 KB. Its current-epoch counts are as of its `last_updated` |

Files that change only by hand:

| File | What it holds |
|------|---------------|
| `members.json` | The member projects: name, country, city, tagline, description, links |
| `merchants-index.json` | Every merchant from finished epochs: country, projects, posts per epoch, first post |
| `stats-epochN.json` | Final standings of each finished epoch from Epoch 4, such as `stats-epoch6.json` |
| `weeks.json` | The weeks each project was active in every finished epoch from Epoch 4, with its country and approved posts. Small |
| `tracker-data-epochN.json` | Each finished epoch's submissions from Epoch 4, such as `tracker-data-epoch6.json` (`tracker-data-epoch4t.json` is the Epoch 4 testing period) |
| `stats-historical.json` | Epochs 1 to 3 and the Epoch 4 testing period |
| `epoch-config.js` | The current epoch's number, name, start and end (UTC) |

## Which file to read

Start with the small files. Many tools cut a page off at about 100,000
characters, and most tracker files are longer than that.

| Question | File |
|----------|------|
| Standings, projects or countries this epoch | https://powbot.africa/stats.json |
| Which merchants a project has paid, and how often | https://powbot.africa/project-merchants.json |
| Which projects have paid a merchant | https://powbot.africa/project-merchants.json |
| Weeks active in a finished epoch, weeks missed, who posted every week | https://powbot.africa/weeks.json |
| Single posts, rejections, or weeks active this epoch | `tracker-data.json`, or `tracker-data-epochN.json` for a finished epoch (up to 2 MB) |

`stats.json` runs just past 100,000 characters: projects come first, so
standings survive a cut, but the merchants at the end and `generated_at` may
not. For the merchants this epoch, use `project-merchants.json`.

If you can't load the whole of a file you need, say so and name the file. Don't
estimate, and don't count from part of it: the person can download it and
attach it.

## Counting the way the site does

- **Posts approved** this epoch: the sum of `count` over `stats.top_projects`.
- **Projects** taking part: the length of `stats.top_projects`. **Merchants**:
  the length of `stats.top_merchants`. **Countries**: `stats.countries`, each
  with its project count.
- In the tracker, `status` is `Processed` for an approved post, `Rejected`
  for a rejected one, and `Pending Review` or `Approved` while it waits.
  Approval rate = approved / (approved + rejected).
- **Weeks active**: the Monday to Sunday weeks (UTC) with at least one approved
  post, by the time it was submitted. Part weeks at the start or end of an epoch
  count; `weeks` under each epoch in `weeks.json` gives their dates.
- A project often posts the same visit on X and on Nostr. The site pairs them
  into one visit, but counts and standings count posts.
- Rules tightened from Epoch 6, so post counts are not comparable across
  epochs. Compare projects within one epoch instead.
- Project names in the tracker read `Name (Country) 🇰🇪`; in `members.json`
  the name stands alone. Match on the name without country or flag.
- The data holds counts, not amounts. Report counts of posts, projects,
  merchants and countries.

## Linking to the site

- A project: `https://powbot.africa/profile.html?id=<id>`, where `id` is the
  project's name as a slug (`Bitcoin Chama` becomes `bitcoin-chama`), as in
  `members.json`.
- A merchant: `https://powbot.africa/merchant-profile.html?id=<slug of the merchant name>`.
- Submissions: `https://powbot.africa/tracker.html?epoch=<epoch>&project=<name>`;
  `epoch` takes a number, `4t` or `all`, and `merchant=<exact name>` filters
  to one merchant.
- The project directory: `https://powbot.africa/members.html`.
