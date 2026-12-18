"""Make each project's video cover: images/members/<id>/cover.webp.

The cover is what a visit's video screen shows before Play (visit-video.js),
so it has to read as a title card for the project, never as a frame of the
visit it sits on: the background is turned into a soft two-tone green in the
site's LCD colours, and the project's logo sits large in the bottom-right
corner, round as in the directory, where every crop the player makes keeps
it (the image is anchored there).

1280x720 WebP (SCALE 2), about 20 to 60 KB. Background, in order:
  1. --source <id>=<image>   a picture chosen by hand (for example a frame
                             from one of the project's own videos, picked from
                             a contact sheet: no wallet screens, blur or
                             close-up faces)
  2. the project's first gallery photo in members.json (or the one named
     in GALLERY_PICK, where the first is a close-up or a wallet screen)
  3. none: the logo on the plain LCD panel colour

Existing covers are kept unless --force, so a hand-picked cover is never
overwritten by a re-run. A new member needs one run:

    python scripts/make_project_covers.py --only <id>

and a member whose gallery or logo changed: add --force. No QR or pay code
goes on a cover: too small to scan, and it could pass for the merchant's.
"""
import argparse
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Made at twice the size the screens were first drawn for (640x360), so a
# cover stays sharp at its largest (the homepage's featured visit, about
# 630 px wide) on phones and high-density screens. Every size below is in
# 640x360 units, times SCALE.
SCALE = 2
W, H = 640 * SCALE, 360 * SCALE
QUALITY = 72
# How soft the photo is, in 640x360 pixels. 2.2 at first, which looked
# muddy at the featured size; 0.6 since 12 Dec 2026 (Glenn's pick from a
# side-by-side): faces and places read, and it still sits back as a backdrop
BLUR = 0.6

# Design tokens (css/powbot.css, light theme): the LCD greens
INK = (40, 50, 34)          # --text, the darkest ink
HEADING = (55, 68, 47)      # --heading
NIGHT = (207, 229, 190)     # --night, the glass
PANEL = (192, 217, 176)     # --panel
GRID = (55, 68, 47, 18)     # --grid, faint ink between the pixels

# Which gallery photo to use where the first one doesn't suit (1-based)
GALLERY_PICK = {
    'bitcoin-dombo': 4,     # the first is a close-up portrait
    'btc-shule': 7,         # the first is a seminar seen from behind
}

# Where the picture sits in the cover: (zoom, x, y). zoom 1 fills the cover
# with as much of the picture as fits; more crops in. x and y place the crop
# across what is left over (0 = left/top edge, 1 = right/bottom). The Play
# panel covers the middle (about x 160-480, y 95-265 of 640x360) and the logo
# the bottom-right corner, so faces are framed above, beside or below the
# panel. Set for the picture each cover uses: pick another, frame it again.
DEFAULT_FRAME = (1, 0.5, 0.4)
FRAMING = {
    'afribit-kibera':         (1, 0.5, 1),   # the seated row lifted
    'bitbiashara':            (1.1, 0.6, 0.3),   # the shop sign above the panel
    'bitcoin-anambra':        (1.2, 0.7, 0.9),   # faces above the panel
    'bitcoin-aves':           (1.35, 0.8, 1),   # faces above the panel
    'bitcoin-chama':          (1.2, 1, 0.6),   # faces above the panel
    'bitcoin-dombo':          (1.2, 0.5, 1),   # helmets above the panel
    'bitcoin-dua':            (1.2, 0.2, 0.5),   # the back row above the panel
    'bitcoin-ekiti':          (1.3, 0.5, 0.9),   # faces above the panel
    'bitcoin-famba':          (1.1, 0.5, 0.7),   # faces above the panel
    'bitcoin-kampala':        (1.1, 1, 1),   # faces above the panel
    'bitcoin-nextgen':        (1.3, 0, 0.3),   # video frame: the man left of the panel
    'bitcoin-sisonke':        (1.35, 0.6, 0.7),   # faces above and beside the panel
    'bitcoin-tofo':           (1.3, 1, 0.3),   # video frame: the woman left of the panel
    'bitcoin-victoria-falls': (1.4, 1, 0.25),   # her face left of the panel
    'bitfiasi-initiative':    (1, 0.5, 1),   # faces above the panel
    'bitkwa':                 (1, 0.5, 1),   # faces above the panel
    'bitjr-academy':          (1.25, 0, 1),   # video frame: crops out their watermark, top right
    'btc-shule':              (1.7, 0.1, 0.1),   # a face either side of the panel
    'calabar-bitcoin-club':   (1, 0.5, 0.2),   # faces below and beside the panel
    'college-btc':            (1.35, 0.8, 1),   # faces above the panel
    'lwandi-bitcoin':         (1.1, 0.3, 0.9),   # faces above the panel
    'sats-and-stories':       (1.2, 0, 0.5),   # video frame: faces above the panel
}

# Patches of a picture that must not show: a merchant's pay QR in the frame.
# (left, top, right, bottom) in 640x360 cover units, blurred flat.
HIDE = {
    'bitcoin-githurai': [(248, 72, 280, 111)],   # the cafe's "scan to pay" QR
}

# The logo badge: round like the directory's card logos (members.html,
# .card-logo), bottom right, a third of the height
BADGE, MARGIN, RING = 124 * SCALE, 20 * SCALE, 3 * SCALE
LINE_STRONG = (123, 140, 110)   # --line-strong over --night, flattened


def trim_bars(img):
    """Cut the black bars a phone adds around a video (a landscape clip
    posted in a portrait frame, say), so only the picture is cropped."""
    mask = ImageOps.grayscale(img).point(lambda v: 255 if v > 16 else 0)
    box = mask.getbbox()
    if not box:
        return img
    left, top, right, bottom = box
    # Bars run edge to edge: above and below the picture, or beside it
    if right - left >= 0.98 * img.width and bottom - top < 0.95 * img.height:
        return img.crop((0, top, img.width, bottom))
    if bottom - top >= 0.98 * img.height and right - left < 0.95 * img.width:
        return img.crop((left, 0, right, img.height))
    return img


def prepare(img):
    return trim_bars(ImageOps.exif_transpose(img).convert('RGB'))


def crop_box(sw, sh, frame=DEFAULT_FRAME):
    """The part of a sw x sh picture a cover shows, for a frame of
    (zoom, x, y): see FRAMING."""
    zoom, x, y = frame
    scale = max(W / sw, H / sh) * zoom
    ww, wh = W / scale, H / scale
    left, top = x * (sw - ww), y * (sh - wh)
    return (left, top, left + ww, top + wh)


def cover_crop(img, frame=DEFAULT_FRAME):
    """Fill the cover with the part of the picture its frame names."""
    img = prepare(img)
    box = crop_box(img.width, img.height, frame)
    return img.resize((W, H), Image.LANCZOS, box=box)


def hide(img, boxes):
    """Blur each box flat, so no code in the picture can be read."""
    for box in boxes:
        box = tuple(round(v * SCALE) for v in box)
        img.paste(img.crop(box).filter(ImageFilter.GaussianBlur(8 * SCALE)), box)
    return img


def two_tone(img):
    """A photo turned title card: soft, grey, then mapped from dark ink to a
    mid green, with the contrast pulled down so it never looks like footage."""
    grey = ImageOps.grayscale(img.filter(ImageFilter.GaussianBlur(BLUR * SCALE)))
    grey = ImageOps.autocontrast(grey, cutoff=2)
    return ImageOps.colorize(grey, black=INK, white=(128, 152, 112), mid=(74, 92, 63))


def lcd_grid(img, step=4 * SCALE):
    """The faint pixel grid of the site's screens."""
    layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for x in range(0, img.width, step):
        d.line([(x, 0), (x, img.height)], fill=GRID, width=SCALE)
    for y in range(0, img.height, step):
        d.line([(0, y), (img.width, y)], fill=GRID, width=SCALE)
    return Image.alpha_composite(img.convert('RGBA'), layer).convert('RGB')


def logo_badge(logo_path):
    """The logo filling a circle, with a thin ring, drawn 4x and scaled down
    for smooth edges. Returns the badge and its mask."""
    k = 4
    size = BADGE * k
    badge = Image.new('RGB', (size, size), LINE_STRONG)
    inner = size - 2 * RING * k
    logo = ImageOps.exif_transpose(Image.open(logo_path)).convert('RGBA')
    logo = ImageOps.fit(logo, (inner, inner), Image.LANCZOS)
    face = Image.new('RGB', (inner, inner), NIGHT)
    face.paste(logo, (0, 0), logo)
    face_mask = Image.new('L', (inner, inner), 0)
    ImageDraw.Draw(face_mask).ellipse((0, 0, inner - 1, inner - 1), fill=255)
    badge.paste(face, (RING * k, RING * k), face_mask)
    mask = Image.new('L', (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    return badge.resize((BADGE, BADGE), Image.LANCZOS), mask.resize((BADGE, BADGE), Image.LANCZOS)


def make_cover(member, source=None):
    logo = os.path.join(ROOT, member['logo_url'])
    gallery = [g for g in (member.get('gallery') or []) if os.path.exists(os.path.join(ROOT, g))]
    pick = GALLERY_PICK.get(member['id'], 1)
    if len(gallery) >= pick:
        gallery = gallery[pick - 1:]
    if source:
        bg, kind = lcd_grid(two_tone(hide(cover_crop(Image.open(source), FRAMING.get(member['id'], DEFAULT_FRAME)), HIDE.get(member['id'], [])))), 'picked'
    elif gallery:
        bg, kind = lcd_grid(two_tone(hide(cover_crop(Image.open(os.path.join(ROOT, gallery[0])), FRAMING.get(member['id'], DEFAULT_FRAME)), HIDE.get(member['id'], [])))), 'gallery'
    else:
        bg, kind = lcd_grid(Image.new('RGB', (W, H), PANEL)), 'logo only'
    badge, mask = logo_badge(logo)
    x, y = W - MARGIN - BADGE, H - MARGIN - BADGE
    # A drop shadow in the site's pixel style (--lcd: offset, hard edge)
    bg.paste(Image.new('RGB', (BADGE, BADGE), INK), (x + 4 * SCALE, y + 4 * SCALE), mask.point(lambda v: v * 110 // 255))
    bg.paste(badge, (x, y), mask)
    return bg, kind


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--only', action='append', help='member id (repeatable); default: every member')
    ap.add_argument('--source', action='append', default=[], metavar='ID=IMAGE', help='background picked by hand')
    ap.add_argument('--force', action='store_true', help='replace covers that exist')
    args = ap.parse_args()

    members = json.load(open(os.path.join(ROOT, 'members.json'), encoding='utf-8'))['members']
    sources = dict(s.split('=', 1) for s in args.source)
    unknown = set(args.only or []) | set(sources)
    unknown -= {m['id'] for m in members}
    if unknown:
        sys.exit('Not in members.json: ' + ', '.join(sorted(unknown)))

    for m in members:
        if args.only and m['id'] not in args.only:
            continue
        out = os.path.join(ROOT, 'images', 'members', m['id'], 'cover.webp')
        if os.path.exists(out) and not args.force and m['id'] not in sources:
            print(f'kept    {m["id"]}')
            continue
        img, kind = make_cover(m, sources.get(m['id']))
        os.makedirs(os.path.dirname(out), exist_ok=True)
        img.save(out, 'WEBP', quality=QUALITY, method=6)
        print(f'made    {m["id"]}  ({kind}, {os.path.getsize(out) // 1024} KB)')


if __name__ == '__main__':
    main()
