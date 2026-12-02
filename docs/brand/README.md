# Brand assets

**Source of truth:** `packages/brand/logo.svg` and `packages/brand/icon.svg`.
`apps/admin/public/brand/` holds copies the panel serves.

## Why these are vectors

DENDO supplied the mark on 2026-08-25 as a **248×142 PNG screenshot**. App
icons are generated up to 1024×1024, and iOS rejects an App Store icon below
that — upscaling a 248px raster would be visibly soft on every device, and the
file was not square.

The geometry was redrawn from the silhouette profile sampled out of that
screenshot, and the colours were sampled from it too, so the palette is the
brand's own rather than a guess:

| Role | Colour |
|---|---|
| Shoulder, left | `#2f6fbe` → `#3f86c4` |
| Shoulder, right | `#3b7fb0` → `#5aa9c2` |
| Main peak, shadowed face | `#2a5fa4` → `#4285a2` |
| Main peak, lit face | `#5fb79b` → `#9ad3ac` |
| Base wedge | `#1f4a86` |
| Flag | `#3b68b3` |
| Ground | `#f4f7fb` |

The original is kept at `logo-source.png` for reference.

**If a higher-resolution original exists, use it.** This redraw is faithful but
it is a reconstruction; the designer's file is preferable if anyone has it.

## The two files

| File | Use |
|---|---|
| `logo.svg` | the mark alone, tight bounds — login screens, headers |
| `icon.svg` | square, mark inset on the brand ground — favicon, app icons |

`icon.svg` insets the mark deliberately. Android crops an icon to a circle and
iOS to a squircle, so anything near the edge is cut off.

## Naming

**Dendo People** wherever a person reads it. `DendoPeople` survives only as the
bundle identifier and Xcode target — those are permanent identities, and
changing them makes the installed app a different app on every device.
