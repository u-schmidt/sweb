# Sweb — Threaded S

The selected mark is a continuous S with three nodes: two cream endpoints and an amber junction. It represents a story thread and its connections. The vector version uses simple gradients instead of the concept image's sculpted shading so the silhouette remains legible at small sizes.

## Assets

- `app-icon.svg`: editable square master, with a plum rounded tile and transparent outer padding. All desktop icons are generated from this file.
- `app-icon.png`: 512 px export for previews and general use.
- `website-mark.svg`: flat transparent mark for the website.
- `threaded-s.svg`: transparent colour mark for light backgrounds.
- `threaded-s-monochrome.svg`: transparent single-colour mark for print or tinting.
- `threaded-s-reversed.svg`: transparent cream/amber mark for dark backgrounds.
- `preview.png`: visual comparison, including 16, 32, 64 and 128 px icon samples.

The small gaps around the nodes are vector masks, so they reveal the actual background. The logo has no font dependency. Retain the outer padding of the app icon and scale the logo proportionally; do not stretch it or add a second rounded tile.

Colours: plum tile `#633965` → `#352039` → `#211624`; cream `#FFF7E7` → `#E9DDC7`; amber `#FFDA89` → `#E9A53F`. The flat light-background mark uses `#39223E` and `#E5AD51`.

## Regeneration

From the repository root, using the installed Tauri CLI:

```sh
./ui/node_modules/.bin/tauri icon assets/brand/app-icon.svg --output /tmp/sweb-threaded-s-icons
cp /tmp/sweb-threaded-s-icons/32x32.png /tmp/sweb-threaded-s-icons/128x128.png /tmp/sweb-threaded-s-icons/128x128@2x.png /tmp/sweb-threaded-s-icons/icon.icns /tmp/sweb-threaded-s-icons/icon.ico src-tauri/icons/
cp /tmp/sweb-threaded-s-icons/icon.png assets/brand/app-icon.png
cp assets/brand/app-icon.svg ui/public/favicon.svg
```

Only desktop outputs are installed; Tauri's generated mobile assets stay in the temporary folder. The bundle configuration explicitly includes PNG, macOS ICNS and Windows ICO assets. The UI uses the same SVG as its favicon and header mark.

The icon formats, transparency and PNG dimensions have been checked, and the assets inspected at large and small sizes. Build a new application bundle to see the installed Dock/app icon; a running development app or OS icon cache may retain the previous icon.
