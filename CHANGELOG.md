# Changelog

## 0.5.0-beta.8 — 2026-12-30

### Added

- Paste a copied image, or copied image files, on the import screen with Ctrl+V (⌘V on a Mac): no
  need to save a screenshot first. A message explains what to do when there is no image to paste.
- "Copy SVG" next to "Download SVG" puts the SVG code on the clipboard, edits included.

### Fixed

- On the import screen, the arrows of "SVG size budget" and "Parameters" no longer stick out of
  their card in a narrow column.

## 0.5.0-beta.7 — 2026-12-30

### Added

- Rectangles, sharp or with round corners and at any angle, are recognised as exact shapes and can
  be edited in the Shapes tab: move, resize, rotate, and set the corner radius. The plain background
  and stray pixels are left out.

### Improved

- Auto chooses the drawing, not the copy of the pixels. It now compares each result with the image
  enlarged smoothly, and prefers fewer points and paths. On 103 drawings kept aside for the check,
  results are closer to the original drawing and have 3.5 times fewer paths, in slightly less time.
- Auto compares fewer settings, chosen to differ: gradients are looked for in every image, not
  only in those that seem shaded, glows and translucent areas included, and thin black-and-white
  drawings are also traced in colour. Images up to 100 px are also traced from a smooth enlargement.
- Small detailed images are flagged for review more often: Auto no longer hides details too small
  to be drawn behind an exact copy of their pixels.
- New tracing engine (VTracer-Next 098fd18): outlines follow the edges of the source more closely,
  with fewer nodes. It is slower, by about a quarter on a 512 px image.
- Flat artwork saved as JPEG comes out cleaner in Auto: its flat colours are found again even under
  strong compression, and edges redrawn between them are compared too ("Redrawn edges" in the trial
  list). Logos and icons come out with fewer shapes and closer to the original.

## 0.5.0-beta.6 — 2026-11-13

### Added

- Rings (annulus) are recognised as one exact shape with a real hole and can be edited in the
  Shapes tab: move the ring, move or resize the hole, resize the outer circle.
- Pieces the engine cuts off a shape (a crescent's tapered tips, outline slivers, glows) now move
  with it.
- JPEG artifacts and noise are cleaned before Auto traces opaque artwork: JPEG logos come out
  several times lighter (a logo saved at quality 75: 233 KB → 74 KB) with a more faithful result.
  Photographs, transparent images and clean files are left alone.
- Coverage benchmark harness (`scripts/coverage/`).

### Improved

- Auto keeps simple linear and radial gradients that it used to flatten.
- Detailed flat icons are much lighter (resolved anti-aliasing: e.g. 70 KB → 12 KB) with smoother
  edges, and native pixel art is traced exactly.
- A circle partly hidden and split into same-colour pieces is recognised and can be moved without
  leaving a hole.

### Fixed

- Groups made in the Groups tab no longer disappear from the export after a shape or colour edit;
  when an edit removes paths, a notice says so and undo restores them.
- Clicking the selected shape in the list no longer deselects it.
- A thin paper-coloured ring could appear around small discs cut by a band.
## 0.5.0-beta.5 — 2026-11-12

### Added

- Crescents (moons) are recognised as one exact shape and can be edited in the Shapes tab: drag
  the body to move it, the outer handles to resize it, and the dashed inner circle's centre and
  rim grip to reshape the bite. Gestures stop at the last valid crescent.

### Improved

- Auto keeps smooth curves on curved logos: the polygon trace is only chosen when it is clearly
  more faithful.

### Fixed

- A refused shape value (for example a crescent whose circles would no longer cross) no longer
  stays displayed in its field.

## 0.5.0-beta.4 — 2026-11-12

### Added

- Edit screen tabs: Colours, Shapes and Groups, so grouping for animation is one click away.
- Visual shape editing on one large canvas: recognised circles and ellipses are outlined in the
  Shapes tab and highlighted on hover; the selection has resize handles and, for ellipses, a
  rotation handle; drag to move, arrow keys to nudge (Shift ×10), Escape to deselect, with a live
  redraw while dragging.
- Undo and redo for edits (buttons, Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y), per image.
- "Compare with the original image" replaces the permanent Before view.

### Improved

- Download, Apply to all and undo / redo sit in the Edit header; palette presets and themes are
  merged into one list.
- Moving or shrinking a recognised shape no longer uncovers a hole: the engine now leaves the
  region underneath whole, and completes discs hidden by anti-aliased, nearly opaque shapes.

### Fixed

- Palette filters, presets and themes did nothing on traces of near-opaque images (common with
  exported PNG and WebP files).
- The grouping distance showed a long unrounded number.

## 0.5.0-beta.3 — 2026-11-12

### Improved

- Import screen: the "Vectorise" button sits at the bottom of the drop card, next to the images it
  acts on; in Auto mode the Parameters card is folded, and the optional SVG size budget stays folded
  until you set one.

## 0.5.0-beta.2 — 2026-11-12

### Changed

- The web app, desktop app and CLI now trace with the VTracer-Next engine instead of VTracer 1.
- The VTracer-Next engine module is distributed under the VTracer-Next License 1.0
  (`public/licenses/vtracer-next.txt`) instead of MIT. SVGs it produces remain free for any use,
  commercial included; integrating the module in a commercial product needs written permission.
  The rest of RastaVec stays under Apache-2.0.
- Auto-Tune weighs fidelity, banding, file weight and editability together and has no size budget
  by default ("no size limit" in the app, `--max-size 0` in the CLI); a budget you set still flags
  oversized results for review.

### Added

- TIFF import (first full-size page, orientation and premultiplied alpha handled); BMP is now listed
  among the supported formats.
- Shapes panel in the Edit screen: select, move and resize the circles and ellipses the engine
  recognised (including partly hidden ones), recolour them and their gradient stops, undo the edits,
  or send them to Animate as one group per shape.
- Gradient-painted paths can be grouped and animated, and palette filters recolour gradient stops.
- Auto-Tune tries a simplified gradient trace (far fewer shapes for a little fidelity) and tries
  gradients on cut-out art with a transparent canvas.

### Improved

- Gentle gradients are kept instead of flattened, and banded skies become one smooth gradient.
- Two- and three-colour logos are treated as flat art and faint antialiasing pixels no longer become
  paths: a one-colour logo goes from 712 paths and 67 KiB to 27 paths and 6.7 KiB.
- Translucent flat shapes that cross each other come out as one shape each with its own opacity.

### Fixed

- Watershed clustering keeps the opacity of translucent regions without darkening antialiased opaque
  shapes, and drops fully transparent pixels consistently.
- macOS desktop app: vectorisation no longer stays stuck at "decoding" (the engine is loaded
  statically in the worker). 0.5.0-beta.1 was tagged but never published for this reason.

## 0.4.0-beta.1 — 2026-11-08

### Added

- Optional local MobileSAM mask proposals using a user-selected ONNX encoder/decoder pair; masks can be previewed and used to preselect existing geometric groups.
- CLI `--diff-summary-json` reports an 8×8 difference grid and the largest error hotspots.

### Improved

- Small-image batches vectorize in a bounded worker pool; SVG rendering is routed through the browser canvas and cancellation keeps the previous batch results.

## 0.3.0-beta.6 — 2026-11-08

### Added

- Optional Watershed colour clustering with adjustable detail in the app and CLI.

### Improved

- Auto compares a polygon-traced candidate for non-pixel artwork and selects it when the existing
  fidelity-and-size score improves; custom presets and pixel-art workflows keep their prior behavior.
- Auto's ranking includes mean color error. It tests conservative solid-fill calibration and, for
  flat artwork, a dominant-source-palette refinement. Palette refinement is retained only when
  visible difference and mean color error both improve without changing silhouette or path structure.
- Auto tests merging adjacent same-fill paths to reduce SVG object count. It keeps the candidate
  only when a fresh render preserves visible difference, silhouette, alpha, and color metrics.
- Re-measure grouped and pivot-adjusted SVGs so exported metrics and size review describe the output.

### Fixed

- Protect CSV exports from spreadsheet formulas and filenames containing control characters.
- Require actual motion across distinct keyframes before enabling group-animation playback or export.
- Explain failed image handoffs from converter landing pages and how to retry the import.
- Reject CLI Watershed options with binary presets, where clustering is fixed to black and white.
- Build the ignored VTracer WebAssembly adapter when starting the local dev server.

## 0.3.0-beta.5 — 2026-11-07

### Added

- Group review for proximity-based and spatial path groups, with editable hierarchy, names,
  optional roles, pivots, protection, merge/split controls and ZIP metadata export.
- Animation editor with editable pivots, rotation and vertical-motion keyframes, role-driven
  walk cycles, pose sequences and looping animated SVG export.
- Build the browser and desktop tracing backend from the official VTracer 1.0.0-alpha.4 Rust
  crate as WebAssembly; the CLI continues to use the native Rust package.

### Improved

- Preserve SVG paint order and rendered appearance while grouping; keep rotated or skewed paths
  out of proximity calculations and support axis-aligned scale/translation transforms.
- Build and type-check the WebAssembly backend in local scripts and CI.
- Expand grouping limits and safeguards, and keep the CLI type-check scoped to its Node-compatible
  shared engine modules.
