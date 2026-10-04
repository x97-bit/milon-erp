#!/usr/bin/env python3
"""Build every Milon brand asset from the official logo.

Source (never modified): client/public/brand/milon-store-logo.png

Outputs (client/public/brand/):
  milon-store-logo-light.png   full logo, transparent background, black wordmark (light surfaces, print)
  milon-store-logo-dark.png    full logo, transparent background, white wordmark (dark surfaces)
  milon-octopus-mark.png       octopus symbol only, transparent (small placements)
  favicon.ico / favicon-*.png  browser and Electron icons (octopus symbol)
  apple-touch-icon.png         iOS home-screen icon (symbol on the dark brand tile)
  icon-192.png / icon-512.png  PWA icons (symbol on the dark brand tile)

The drawing, typeface and colours are preserved. The script only removes the flat white
background, recolours the black wordmark to white for the dark variant, and crops the symbol.

Requirements: python3 with pillow, numpy, scipy
Usage:        python3 scripts/brand/build_brand_assets.py
"""
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[2]
BRAND = ROOT / "client" / "public" / "brand"
SRC = BRAND / "milon-store-logo.png"

# Layout of the official artwork (2000 x 2000 px)
SYMBOL_BOX = (237, 262, 1763, 1372)  # octopus symbol
WORDMARK_ROWS = (1400, 1566)  # "MILON STORE" (black lettering)
TEXT_TOP = 1380  # everything below belongs to the wordmark / edition line

TILE_TOP = (29, 26, 58)  # #1d1a3a, dark brand tile (gradient start)
TILE_BOTTOM = (14, 13, 28)  # #0e0d1c, dark brand tile (gradient end)


def remove_background(img: np.ndarray) -> np.ndarray:
    """Return RGBA with the flat white background (and enclosed gaps) made transparent."""
    h, w, _ = img.shape
    mn, mx = img.min(2), img.max(2)
    white = (mn >= 236) & ((mx - mn) <= 14)
    lab, n = ndi.label(white)
    border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    bg = np.isin(lab, list(border))

    # Enclosed white areas: gaps between tentacles and letter counters become transparent,
    # white highlights painted inside the octopus stay opaque.
    lum = 0.299 * img[..., 0] + 0.587 * img[..., 1] + 0.114 * img[..., 2]
    gaps = []
    for cid, sl in enumerate(ndi.find_objects(lab), start=1):
        if sl is None or cid in border:
            continue
        y0, y1 = max(0, sl[0].start - 6), min(h, sl[0].stop + 6)
        x0, x1 = max(0, sl[1].start - 6), min(w, sl[1].stop + 6)
        m = lab[y0:y1, x0:x1] == cid
        ring = ndi.binary_dilation(m, iterations=4) & ~ndi.binary_dilation(m, iterations=1)
        ring_lum = lum[y0:y1, x0:x1][ring]
        if ring_lum.size and ((ring_lum < 90).mean() > 0.45 or sl[0].start > TEXT_TOP):
            gaps.append(cid)
    bg |= np.isin(lab, gaps)

    # Soft anti-aliased edge: un-blend a thin band from white using the nearest solid colour.
    band = ndi.binary_dilation(bg, iterations=3) & ~bg
    solid = ~bg & ~band
    _, (iy, ix) = ndi.distance_transform_edt(~solid, return_indices=True)
    fg = img[iy, ix]
    weights = 255.0 - fg
    est = (255.0 - img) / np.clip(weights, 1.0, None)
    a_band = np.clip((est * weights).sum(2) / np.clip(weights.sum(2), 1.0, None), 0.0, 1.0)

    alpha = np.ones((h, w))
    alpha[bg] = 0.0
    alpha[band] = a_band[band]
    rgb = img.copy()
    rgb[band] = fg[band]
    return np.dstack([rgb, alpha * 255.0]).round().clip(0, 255).astype(np.uint8)


def white_wordmark(rgba: np.ndarray) -> np.ndarray:
    """Recolour the black "MILON STORE" lettering to white for dark backgrounds."""
    out = rgba.copy()
    y0, y1 = WORDMARK_ROWS
    region = out[y0:y1]
    rgb = region[..., :3].astype(int)
    neutral = (rgb.max(2) - rgb.min(2)) < 40
    region[..., :3][neutral] = 255
    out[y0:y1] = region
    return out


def square(img: Image.Image, pad_ratio: float, mode: str = "RGBA", fill=(0, 0, 0, 0)) -> Image.Image:
    side = int(max(img.size) * (1 + pad_ratio * 2))
    canvas = Image.new(mode, (side, side), fill)
    canvas.alpha_composite(img, ((side - img.width) // 2, (side - img.height) // 2))
    return canvas


def brand_tile(mark: Image.Image, size: int, mark_ratio: float) -> Image.Image:
    """Symbol centred on the dark brand gradient tile (full-bleed square)."""
    t = np.linspace(0.0, 1.0, size)[:, None]
    diag = (t + t.T) / 2.0
    grad = np.zeros((size, size, 3))
    for c in range(3):
        grad[..., c] = TILE_TOP[c] + (TILE_BOTTOM[c] - TILE_TOP[c]) * diag
    tile = Image.fromarray(grad.round().astype(np.uint8), "RGB").convert("RGBA")
    m = mark.copy()
    m.thumbnail((int(size * mark_ratio), int(size * mark_ratio)), Image.Resampling.LANCZOS)
    tile.alpha_composite(m, ((size - m.width) // 2, (size - m.height) // 2))
    return tile.convert("RGB")


def padded_bbox(img: Image.Image, pad_ratio: float) -> tuple[int, int, int, int]:
    """Bounding box of the visible artwork, padded and clamped to the canvas."""
    x0, y0, x1, y1 = img.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox()
    pad = int(max(x1 - x0, y1 - y0) * pad_ratio)
    return (max(0, x0 - pad), max(0, y0 - pad), min(img.width, x1 + pad), min(img.height, y1 + pad))


def fit(img: Image.Image, size: int) -> Image.Image:
    out = img.copy()
    out.thumbnail((size, size), Image.Resampling.LANCZOS)
    return out


def main() -> None:
    original = np.array(Image.open(SRC).convert("RGB")).astype(np.float64)
    light = Image.fromarray(remove_background(original), "RGBA")
    dark = Image.fromarray(white_wordmark(np.array(light)), "RGBA")

    # Trim the empty margins of the artwork so the logo keeps its visual size in compact
    # layouts (the login card must fit on one screen); a 2% transparent pad remains.
    full_box = padded_bbox(light, pad_ratio=0.02)
    fit(light.crop(full_box), 800).save(BRAND / "milon-store-logo-light.png", optimize=True)
    fit(dark.crop(full_box), 800).save(BRAND / "milon-store-logo-dark.png", optimize=True)

    mark = square(light.crop(SYMBOL_BOX), pad_ratio=0.02)
    fit(mark, 320).save(BRAND / "milon-octopus-mark.png", optimize=True)

    for size in (16, 32, 48):
        fit(mark, size).save(BRAND / f"favicon-{size}.png", optimize=True)
    fit(mark, 256).save(BRAND / "favicon.ico", sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])

    brand_tile(mark, 180, 0.84).save(BRAND / "apple-touch-icon.png", optimize=True)
    brand_tile(mark, 192, 0.80).save(BRAND / "icon-192.png", optimize=True)
    brand_tile(mark, 512, 0.80).save(BRAND / "icon-512.png", optimize=True)
    print("Brand assets written to", BRAND)


if __name__ == "__main__":
    main()
