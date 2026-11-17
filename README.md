# TurboPaint

TurboPaint is a vector art editor for the browser. It takes the look of the **TurboWarp paint editor in dark mode** and adds the tools of a modern illustration app. The colours come from TurboWarp's own theme files (`#111` / `#1e1e1e` / `#2e2e2e` panels, `#333` menu bar, `#ff4c4c` accent). The layout is also TurboWarp's: a costume-style page list, labelled tool rows, a two-column tool grid and pill-shaped inputs. A light theme and purple, blue and green accents are also available.

## Getting started

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in dist/
npm run typecheck
```

### Windows app (.exe)

```bash
npm run dist:win
```

This creates two files in `release/`:

- `TurboPaint-Setup-1.0.0.exe`: an installer. It adds Start-menu and desktop shortcuts and opens `.tpaint` files.
- `TurboPaint-1.0.0-portable.exe`: a single file that runs without installing.

Building on Linux or macOS needs Wine for the installer step. You can also run the **Build Windows app** GitHub Action, which builds on a Windows runner and uploads both files as artifacts. `npm run electron:dev` runs the desktop version without packaging it.

The desktop app uses native Save dialogs for exports and projects. F11 toggles fullscreen. You can pass a `.tpaint`, `.svg` or image file to open it.

**Saving:** Ctrl+S saves `<project name>.tpaint`. The desktop app saves to `Documents/TurboPaint`, or to the file you opened. In Chromium browsers it uses the file-system access API. If a file with that name already exists, TurboPaint asks before overwriting it (once per file per session). Ctrl+Shift+S is Save as….

Your work autosaves to the browser (IndexedDB) and comes back when you reload. **Ctrl+S** saves a `.tpaint` project file.

## Features

**Drawing tools** (keys in brackets)
- Select (V): move, scale and rotate. It has smart guides and Alt+drag duplicates. Double-click a group to edit inside it.
- Reshape (A): edit points and handles. Points follow the pointer exactly, with no grid snapping. **Click a segment to add a point**, drag a segment to bend it, double-click a point to toggle smooth/corner. Drag inside a shape, away from its edge, to move the whole object.
- Pen (P): Bézier curves.
- Pencil (N): thin outlined lines for line art and details. Smooth (Shift+N): brush over a jagged path to even it out. The brush keeps its on-screen size, so zoom in to smooth small details. Closed shapes keep their area while you smooth them.
- **Brush tips**: in the Brush's **Tip** picker choose round, calligraphy, square, chisel, triangle, star, leaf, dot or splatter. Shaped tips are stamped along the stroke, with spacing, scatter, size and angle jitter, and an option to rotate with the stroke.
- **Costume brushes**: use any costume as a brush tip (Library → Brushes, or right-click a page), or draw a new one on a brush page. Strokes made with it update when you edit the costume, and they can be tinted with the Fill colour.
- Brush (B): supports pen pressure (or pressure simulated from mouse speed), smoothing and taper. Strokes merge with touching shapes of the same colour. It can draw inside the selection only, and has mirror, quad and radial **symmetry**.
- Eraser (E): cuts real geometry from shapes and lines.
- Knife (K): slices shapes into separate pieces. Pieces stay separate objects, not a group. They meet exactly at the cut and keep their outline, effects, shading and pattern layers. Open lines are split where you cut them.
- Fill (F): click a shape's middle to fill it or its edge to colour the outline. Clicking on shading or a pattern layer fills the object underneath, and clicking inside an unfilled outline fills it. Alt+click fills the **region where shapes overlap** as a new shape.
- Gradient (G): drag on a shape to set the direction, then drag the end points to adjust.
- **Spray / Stipple (J)**: sprays vector dots. It can stay inside the shape you start on and take a shade of that shape's colour.
- **Blend (W)**: click a shape, hover a second one to preview the morph, then click to blend. Shape, fill, outline, opacity and effect settings all blend, and corners stay sharp. To change the step count later, select the blend and edit **Blend steps** in Properties.
- Text (T), Eyedropper (I), Hand (H or Space), Zoom (Z).
- **Detail aids**: a stabilizer that pulls the line along behind your cursor, brush sizes that can stay constant on screen (zoom in for finer strokes), sub-pixel sizes down to 0.25 px, point X/Y fields while reshaping, Alt+Arrow nudges of 0.1 px, a navigator mini-map when zoomed in, and a pixel grid from 800% zoom.
- **Live shapes**: Rectangle (R) with per-corner radius, Ellipse (O), Polygon (Y), Star (S). Shapes stay editable after resizing.
- Line (L): **connects to other lines**. Start or end on an open line's endpoint and the two become one object. The joint becomes a normal point you can move with Reshape, and meeting both ends closes the shape. Arrowheads are optional.

**Shading**
- Shading is attached to its shape. It moves, scales, rotates, copies, deletes and reorders together with the shape. When you combine shapes (union, subtract and so on), their shading is kept and matching pieces merge.
- **Shade Brush (U)**: paint on a shape to add shadow or highlight that stays clipped inside it. The colour is worked out from the shape's colour, with cool shadows and warm lights. Alt swaps between shadow and light. You can also set softness and a blend mode. **Across shapes** lets one stroke shade every shape it touches. **Unified tone** uses one multiply tone so the shading blends across shapes of different colours. Shading can also be solid, hatched, cross-hatched, dotted or stippled.
- **Auto Shade (Ctrl+Shift+K)**: drag a light dial to cel-shade the selected shapes. Modes are shadow, highlight, both, or rim light. With several shapes selected it can **shade them as one form**, so there's no shading on the inner seams. Shapes in front then cast shadows onto the shapes behind them.
- Gradient shade, Cast shadow, and darken/lighten with a hue shift.
- **Clip to below (Ctrl+Alt+G)**: clipping masks in the style of Photoshop. The clip base's outline is redrawn on top of its shading.
- The colour picker shows a shading ramp, colour harmonies, swatches and recent colours.

**Shape manipulation**: Union, Subtract, Intersect, Exclude and Divide. Also compound paths, break apart, outline stroke, offset path, simplify, smooth, roughen, zig-zag, flatten, reverse and close/open. You can also flip, rotate, align and distribute, use step & repeat or radial repeat, and convert a selection to a bitmap.

**Patterns**
- **Any costume can become a pattern.** Use Patterns → Use this costume as a pattern, or right-click a page. The pattern stays live, so editing that costume updates every place it's used.
- **Pattern pages** let you make patterns in the full editor (Patterns → New pattern page). Every tool, layer, effect and shading feature works there. Art that crosses an edge wraps around to the opposite side, and faint repeats are drawn around the tile so you can see the seams. The bar at the top switches between Grid, Brick and Half-drop repeats, sets the tile size, and returns you to the costume you came from.
- **Paint with patterns.** The colour picker has a **Pattern** tab with built-in and custom patterns, plus scale, angle, line weight, opacity and colour. That paint works for fills, outlines, shapes, the brush and the Fill tool. Patterns are real vector `<pattern>`s, so they stay sharp at any zoom and in exports, and they move, rotate and scale with their object.
- **Pattern Brush** (tap B three times quickly, or use the Patterns menu): paints a pattern that stays inside the shape you start on. Turn on "Across shapes" to paint over several shapes at once.
- **Pattern layers** (Ctrl+Shift+B, or Properties → Pattern layers): stack any number of patterns on an object. Each layer is clipped to the object and has its own pattern, opacity, blend mode, visibility and order. You can select a layer to move it, rotate it or erase parts of it. Clicking an object always selects the object itself; Ctrl+click (or the Layers panel) reaches its pattern layers or shading.
- **Other ways to make patterns:** the quick tile painter (a cell grid with mirror painting) can send its tile to the full editor, and Make pattern from selection (Ctrl+Alt+P) copies artwork onto a new pattern page.

**Pro tools (borrowed from Illustrator, Inkscape, Affinity, Figma, Procreate and Aseprite)**
- **Shape Builder** (Shift+M): drag across the highlighted regions of overlapping shapes to merge them. Alt-drag carves regions away. It works on the selection, or on every shape when fewer than two are selected. The new shape keeps the full style of the shape you started on, including its outline, effects and shading.
- **Width tool** (Shift+W): drag on any outlined path to make it thicker or thinner at that spot. The Appearance panel also has width profiles: taper, bulge, pinch, ink and wave.
- **Round corners** (Alt+Shift+O): rounds the sharp corners of any path.
- **Image Trace** (Ctrl+Alt+T): turns a bitmap into vector shapes, either in colour (with a palette size) or as line art.
- **Recolor Artwork** (Ctrl+Shift+R): swap any colour in the selection or page, and shift hue, saturation or brightness across all of them.
- **Warp** (Ctrl+Alt+W): arc, bulge, flag, wave, fish, rise, squeeze, inflate, twist and perspective, each horizontal or vertical.
- **Symbols** (Ctrl+Alt+K): turn artwork into a reusable symbol. Every instance updates when you edit the symbol (double-click an instance to edit it). You can also swap or detach instances.
- **Rulers and guides** (Ctrl+R): drag guides out of the rulers. Objects snap to them, and dragging a guide back onto a ruler removes it.
- **Lasso selection:** Alt-drag on empty canvas, or switch it on in the mode bar. In Reshape it selects individual points.
- **Calligraphy nib** for the Brush: strokes get thick and thin with direction, at the angle you set.
- **Animation for Scratch costumes:**
  - onion skin (Alt+O)
  - playback preview (Alt+P) with FPS, loop and ping-pong
  - export straight to a **.sprite3** that TurboWarp or Scratch can load (vector, or 2× bitmap), and import .sprite3 files
  - export a sprite-sheet PNG

**Textures**: Pattern / Hatching offers dots, lines, diagonal, crosshatch, grid, checker, waves, scales, bricks, triangles and your own patterns. It can be an overlay, multiply, screen, cut-out, knock-out or use the tile's own colours. **Surface Texture** offers paper, canvas, wood, marble, stone, brushed metal, clouds, leather and sand. There are also Edge Wear / Chalk, Stipple / Dissolve and Grain.

**Effects** are non-destructive, stackable and can be reordered, on any object or layer: Drop Shadow, Inner Shadow, Bevel & Emboss, Long Shadow, Outer and Inner Glow, Outline, Grain, Posterize, Colour Overlay, Adjust Colour, Gaussian and Motion Blur, Roughen/Wave. Every object has 16 blend modes and an opacity setting.

**Layers & pages**: Layers have their own opacity, blend mode and clipping, and can be merged down. You can drag items to reorder or regroup them. The layer tree shows thumbnails. A document can have several pages, like Scratch costumes, and each page has its own size and background.

**Import / export**: Export PNG, JPG or WebP at **1K, 2K, 3K or 4K**, or at a custom scale. You can export the page or just the selection, with or without transparency, for one page or all pages. You can also export SVG or copy the result as a PNG. You can import SVG and images by drag-and-drop or by pasting.

**Fonts**: File → Add font file… (or "+ Add font file…" in any font menu) loads TTF, OTF, WOFF or WOFF2 files. They're saved inside the drawing and embedded in SVG and PNG exports.

**Interface**: drag the edges of the costume list and the right-hand panel to resize them (double-click to reset). Preferences → Interface size scales everything (also Ctrl+Alt+= / Ctrl+Alt+-). Labels collapse to icons when space is short. Layers rename in place with a double-click.

**Performance** (built for 1,000+ objects with effects, patterns, shading and complex paths). The techniques come from how other editors handle big scenes: Excalidraw's static/interactive canvas split, tldraw's culling and spatial checks, and Figma/Penpot raster caching.
- *Chunked layers*: the drawing is a stack of SVG chunks, each a contiguous run of objects in paint order and each its own GPU layer, sized to the area its objects cover. An edit only repaints its chunk. Objects stay in their chunk between renders, and chunks that grow too big are split in two. Chunks never change the look: layers with group effects stay whole, and everything up to the last object with a blend mode stays in the first chunk.
- *Interactive layer split*: when you drag, scale, rotate or reshape, or make a live edit (colour picker, Properties), the objects involved move into their own layer. Only their chunk is divided, so starting a drag is cheap. Moving is pure compositing, scaling and rotating are GPU-transformed and redrawn sharp when you pause, and live edits redraw only the edited objects.
- *Incremental canvas*: each object's markup is cached. Hinted live edits re-check only the objects they touch. Unhinted live edits check the selection every frame plus a rotating slice of everything else, and run a full check as soon as the edit pauses or is committed. Added or removed objects always show at once.
- *Pan & zoom on the GPU*, settling sharp after several quiet frames.
- *Dragging many heavy objects*: measured dragging all 32 top-level groups of the reported drawing (patterns, Distort, shading), on a machine without a GPU.

  | | Before | After |
  |---|---|---|
  | Frames over 50 ms during the drag | 30 | 3 |
  | Freeze on release | 583 ms | about 245 ms |

  - *The dragged layer keeps its own layer when drawing without a GPU*: other layers are merged to save CPU blending, but the dragged layer is moved every frame, and repainting its content (effects and all) every frame cost far more than one blend.
  - *A plain move doesn't rewrite points*: a path's placement changes and its points stay as they are, so the path data, JSON, bounds and hit-test outlines cached on them stay valid. It used to bake the move into every point (194,000 points when moving the whole drawing).
  - *Cached per point list*: path data text is cached per point list. The point checksum and the render context key (which covers the whole pattern/brush/symbol library) are computed once per change instead of once per consumer.
- *Opening costumes*: measured on the reported drawing, from clicking a costume to seeing it.

  | | Before | After |
  |---|---|---|
  | First time | 967 ms | 459 ms |
  | Second time | 653 ms | 358 ms |
  | After that | 566 ms | 152 ms |

  - *Prepared in the background*: costumes you haven't opened yet are prepared in idle time. Each object's markup is built and cached a slice at a time, never more than the idle time the browser offers, along with the thinned geometry used for the quick first image.
  - *No pointless re-checks*: switching costume changes nothing in the drawing, so the render cache's per-object checks and the page-thumbnail check reuse what they computed. A data version is bumped by every real change, but not by switching.
  - *Tiles take over immediately*: on a costume heavy enough for tiles, the live layers are never painted at all (painting them once, effects and all, was the slow part). The quick whole-view image is built right after the frame that shows the switch, without per-object clipping when the whole page is in view.
  - *No needless re-renders*: a sharper pattern bitmap only refreshes the view (nothing in the drawing changed, so every object's cached markup is reused, 10 ms instead of 200–300 ms). The per-object markup cache now has room for the canvas plus the thumbnail and tile variants, so the tiles' variants no longer push the canvas's own entry out.
  - *Each costume keeps its tiles*: when you switch away, a costume's finished tiles (all zoom levels) are kept hidden, with a signature of its content. Switching back shows them straight away if nothing changed, and any part that wasn't finished gets the quick image meanwhile. Up to 3 costumes are kept.
- *Heavy patterns as bitmaps*: a pattern made from a page (or with effects inside) can hold thousands of points and its own effects, and the browser redraws all of it for every pattern cell, in every object using it, on every repaint. Such patterns (markup over 20,000 characters) are defined once and shared by every object that uses it. Earlier, each object carried its own full copy. They're drawn from a WebP bitmap at a size matched to how big a pattern cell shows on screen. When you zoom, a bitmap of the right size is made in the background (the smallest sharp-enough one is used, since big ones are slow to decode), and up to three sizes are kept. A new bitmap only replaces the shared definition, so objects aren't re-rendered. Exports keep the vector pattern.
- *No whole-drawing JSON on every edit*: undo history, the render cache, layer thumbnails, the page-thumbnail check and autosave all needed the drawing's JSON after each change. With long brush strokes (the reported drawing has 194,000 path points), that was 100–250 ms each, several times per stroke. Point lists' JSON is now cached per list and reused while a cheap checksum of the points is unchanged (it also catches in-place edits). Autosave waits for 2 s of quiet.
- *Render cache per style*: each object's markup is cached separately for the canvas, thumbnails/navigator and exports, so drawing a thumbnail no longer throws away the canvas's cache.
- *Thumbnails*: page and layer thumbnails drop path points closer than about a thumbnail pixel.
- *Light panels*: costume and layer thumbnails are turned into small bitmaps in idle time, so hovering, scrolling or repainting the Costumes panel never re-draws a vector copy of the costume. Thumbnails and the navigator draw heavy patterns from their pattern bitmaps instead of re-drawing every pattern cell as vectors (exports still use vectors). The Costumes panel is isolated from the rest of the page's layout and paint.
- *Incremental autosave*: each top-level object is saved as its own record, serialised in idle slices, and only objects that changed are written. Before, the whole drawing (24 MB of JSON for the reported file) was serialised and stored in one go a couple of seconds after every edit, a 60–250 ms freeze each time. Older autosaves still load.
- *Tile loop stops when idle*: a tile whose image never finished decoding could keep the progressive renderer (and the status badge) busy forever; stuck loads are now retried after 5 s, and the progress badge only updates when the progress actually changes.
- *No forced layouts on pointer moves*: the canvas position is cached (updated on resize), and paper.js's view, which handled every mouse move on the page and measured the document each time, is removed (paper.js is only used for geometry). Path bounds and hit-test outlines are cached per point list.
- *Measured on the reported drawing* (CPU drawing, 1440×900):

  | | Before | After |
  |---|---|---|
  | Idle | 46 fps, frames up to 117 ms | 58 fps, max 33 ms |
  | Hover | frames up to 67 ms | 60 fps |
  | Brush stroke | 517 ms freeze | max 150 ms |
  | Starting a drag | 400 ms freeze | 60 fps |
  | Zoom out | frames up to 167 ms | max 83 ms |
  | Zoom/pan back to a visited area | 1.5–6 s to fill in | about 10 ms (cached) |

- *Drawing without a GPU*: Chromium draws on the CPU when there's no usable graphics driver (no GPU, a blocklisted or outdated driver, some remote desktops). Every separately kept layer is then blended by the CPU on every frame, so the layer tricks that make GPUs fast make CPU drawing slower. TurboPaint detects this at startup (from the WebGL renderer, for example SwiftShader) and then keeps the drawing in one layer. It also says so once in a message, and in the status bar tooltip, because updating or enabling the graphics driver helps most. On a 2× high-DPI 1080p screen in CPU mode with a few brush strokes: drawing 104 → 0 late frames, hover, pan and drag 33 → 17 ms median frames. The desktop app also asks Chromium to use the GPU even for blocklisted drivers (`ignore-gpu-blocklist`, GPU rasterization).
- *Pans that don't repaint*: each chunk's layer holds all of its content when that's a sensible size (up to 3× the screen each way; bigger content is clipped with slack around the screen). When a pan settles, a layer that still covers the screen is only moved, so nothing is drawn again; the browser draws just the tiles that scroll into view. Effect regions also keep some slack and only change when a pan goes past it. Panning a 1,000-object scene zoomed 3× in: 65% less raster work, 45% less main-thread work, worst frame 133 → 50 ms, and no frame drop when the pan settles (was 33–100 ms). The picture is pixel-identical to drawing the same view from scratch.
- *Cheap page shadow*: the page's drop shadow is a screen-space box-shadow. It used to be a CSS blur on the page rectangle, which re-blurred the whole zoom-scaled page every frame and was the biggest cost when zoomed in. That took panning at 4× zoom from 5 to 48 fps.
- *Effects only where visible*: each effect's filter region is clipped to the visible area, plus how far the effect reaches. Filters whose output depends on the region size (tiled images, stitched noise) are left whole. Dragged objects get their full region back while they move. Drop Shadow uses the browser's native `feDropShadow`, which gives the same result as the old five-step chain in one optimised step.
- *Unoptimized mode*:
  - Pans move the already-painted layers by whole device pixels, with no scaling or blur. Edge antialiasing can differ by at most a few values out of 255 until the pan settles and repaints.
  - Plain moves are shifted the same way, and the exact position is drawn on release.
  - While zooming, layers skip the off-screen margin, which is restored when zooming stops.
- *Tight paint regions*: effect filters and shading masks are sized to the area they can touch.
- *Panels*: a virtualised Layers list, idle-time thumbnails, a bitmap navigator and an overlay on its own layer.
- *Undo history* is stored per object, and undo reuses unchanged objects.
- **Dynamic / Optimized / Unoptimized** (Preferences → Performance). **Dynamic is the default.**
  - *Dynamic* predicts how long a full repaint of the current page at the current view will take, and switches each visual-affecting optimisation on only when it's needed. The prediction is a cost model of what's on screen: each visible object's on-screen area, weighted by how expensive it is to paint (effects, patterns, masks, outlines, point count), plus a per-object overhead. The model is calibrated against measured repaint times as you work, and frames that come in slower than predicted push the estimate up (that extra halves every 3 seconds). It also plans ahead: the zoom preview considers the view one zoom-out step away, and scale/rotate assumes the selection may grow, so optimisations are ready before the lag starts. Each optimisation has its own trigger:
    - GPU zoom preview: when a repaint of the current view, or of the view one zoom-out step away, is predicted to take over ~10 ms.
    - GPU scale/rotate preview: when repainting the selection (with a margin for it growing) is predicted to take over ~10 ms.
    - Simplified thumbnails and navigator: when the page has many effects.
    - Deferred thumbnails: on very large pages.
    - Progressive detail (see below): when a repaint of the view is predicted slow.
    Features switch off again only once the prediction has stayed below half the threshold for 5 seconds, for example after zooming into a small area or switching to a lighter page. The status bar shows "⚡ Dynamic · N" while N optimisations are active; click it to open the settings.
  - *It watches each action separately.* Frame times are attributed to what you're doing (panning, zooming, moving, scaling/rotating, drawing, editing). The measure is what you actually see: the smoothed frame interval and the share of visibly late frames. If an action is struggling, the optimisations that help *that* action switch on even when the prediction says the drawing is light:
    - slow panning or zooming: zoom preview and progressive detail;
    - slow scaling/rotating: the GPU scale/rotate preview;
    - slow drawing, moving or editing: simplified and deferred thumbnails.
    A very different drawing (another page, a big paste or delete) clears what was measured. The status bar tooltip shows how each action has felt recently (for example "panning 45 fps (30% late frames)").
  - *Progressive detail* spreads slow repaints over several frames instead of stalling:
    - While panning a heavy drawing, objects not yet on screen switch to their plain look (no effects), so the strips that scroll into view are quick to draw. The browser hasn't drawn them yet, so switching costs next to nothing. Their effects come back once the pan pauses.
    - After a zoom, if repaints were actually seen to stall (a frame over ~30 ms right after one), the costliest objects on screen are first drawn without their effects and refined over the next frames. The browser already draws big repaints tile by tile, so this only kicks in when that isn't enough.
    - Effects come back nearest the middle of the screen first, in screen-space cells of a couple of browser tiles. Finishing an area at once means each tile is drawn about once instead of once per object. It pauses while you pan or zoom (anything drawn mid-zoom would be thrown away at the new scale).
    - *Held at 45–60 fps*: refinement is steered by the frame intervals it actually sees, not just by cost estimates. Each frame earns some drawing credit (the model's budget times a gain), and work is only done while there's credit for it. A heavy object waits a few frames and is then drawn alone, instead of something being forced into every frame. A frame later than 22 ms (under 45 fps) halves the gain and pauses refinement for a frame or two, while the browser finishes drawing on its raster threads. Frames near 60 fps raise the gain again. The frame that shows a redrawn view is measured the same way: if it came in late, the next redraw draws less in full straight away, and if it was smooth, a bit more. Measured after panning a 1,000-object heavy scene: refinement runs at 58–59 fps, with the worst frame 33 ms (was 50 ms).
    - Selecting something shows it in full detail immediately.
  - *Progressive tiles*: when Dynamic decides the drawing is heavy, the canvas stops asking the browser to draw everything at once. Drawing everything at once stalls frames. Instead, the canvas draws itself in small square tiles, a few per frame, and you can watch it fill in:
    1. The page background appears straight away in every tile that has nothing to show yet, so the background is never missing while you pan or zoom.
    2. Each tile is drawn plainly first, without effects, nearest the middle of the screen first.
    3. Then each tile gets its full detail (effects), again from the middle out.
    4. Then a ring of tiles around the screen is prepared, so short pans find them ready.

    How it works:
    - *Pacing*: smoothness comes first. A frame that misses its vsync is felt as a stutter even when the average frame rate is high, so the controller aims for no missed frames at all. Any frame over ~19 ms halves the drawing rate and pauses drawing for a couple of frames, and long frames the browser reports itself count too. The status bar shows "drawing N%" while tiles are coming in.
    - *Real costs*: each tile is drawn on the CPU into a scratch canvas, and the browser is made to finish it inside the measured step. Canvases otherwise put drawing off until the frame is painted, which hid the real cost and landed it all in one frame. Only that tile-sized bitmap then goes to the display. With a GPU, the display canvases are GPU canvases, so nothing big is re-uploaded. A costly tile waits until enough per-frame credit has built up, and is then drawn on its own. One tile image decodes at a time.
    - *Measured* (1,000 effect-heavy objects, CPU drawing): after a zoom or pan, the fill-in runs at 60 fps with 0 missed frames. The build before this change missed 3–7 frames and had 50–100 ms frames.
    - *Tile size*: tiles are 64–256 px, chosen from how long full-detail tiles take to draw on this machine, keeping each one under about 4 ms.
    - *What each tile contains*: each tile is drawn from a small SVG holding only the objects that touch it, using the canvas's cached markup.
    - *Fewer layers*: tiles are regions of a few 512 px canvases, not hundreds of separate ones, so the browser has few layers to update.
    - *While zooming*: the previous zoom level stays on screen, scaled, until the new tiles cover it.
    - *When tiles first switch on*: the live drawing stays frozen underneath, and is clipped so the browser doesn't draw beyond it, until tiles cover the screen.
    - *While tiles show*, the live layers are hidden: the browser doesn't draw them at all, and hover and clicks use the shapes' geometry.
    - *Editing*: brush strokes, recolouring, deleting and undo keep working. Only the objects touching the change are drawn live, clipped to exactly the tiles being redrawn, so nothing is drawn twice. Those tiles are redrawn once the edit pauses.
    - *Dragging objects* switches back to the live layers.
    - *Accuracy*: tiles match the live drawing apart from edge antialiasing (about 30 pixels on a 1280×800 view differ noticeably).
  - *Zoomed far in*: measured on the reported drawing (CPU drawing, 3200% and 25600%).
    - *Quick whole-view pass*: as soon as a zoom settles, one low-resolution image of the whole view (a third or a quarter of the resolution, without effects) is drawn in a single go. You see what you're working with in 0.2–0.4 s at any zoom, instead of the previous zoom's blurry scaled-up picture. Full-detail tiles then replace it square by square, and per-tile quick passes are only used for areas a pan newly reveals.
    - *Raster off the main thread*: tiles are drawn into canvases the browser rasterises on its own raster threads (in the GPU process when there is a GPU), the way it draws the live layers. Before, they were drawn on the main thread on the CPU, so effects ran many times slower than in the live layers. That's why switching to the live layers (for example by dragging an object) seemed to finish the drawing instantly. At 25600% on a machine without a GPU: full detail in 8–18 s instead of 37 s, worst frame 133 ms instead of 950 ms. With a GPU, effects are far faster still.
    - *Effects clipped per tile*: each effect's region is clipped to the tile plus the effect's reach. Zoomed in, an object's region can be tens of thousands of pixels across, and every tile was computing all of it, so a Distort's noise ran over about 30,000 px for a 64 px tile. One tile went from 695 ms to 193 ms.
    - *Pattern cells*: a `<pattern>` is drawn by first rendering a whole pattern cell at its on-screen size, which zoomed far in can be over 10,000 px for a sliver that shows. When only a few cells touch a tile, they're drawn directly instead, clipped to the shape. Light patterns are drawn as vectors, and heavy ones from their bitmap.
    - *Sharper pattern bitmaps reach the tiles*: when a sharper pattern bitmap arrives, tiles drawn with a blurrier one are redrawn (they keep showing what they have meanwhile).
    - Result at 25600%: whole view visible after 0.3 s (was 6+ s), full detail after about 8 s (was over 90 s). At 3200%: visible after 0.3 s, full detail after 4–13 s.
  - *Tile cache*: drawn tiles stay as still images after they leave the view, and earlier zoom levels are kept (hidden) when you zoom elsewhere. Panning back to an area, or zooming back to a zoom you were at, shows it instantly (about 10 ms instead of seconds). A budget of 32 million device pixels (about 128 MB) evicts the longest-unseen tiles first, hidden zoom levels before the current one. An edit drops only the cached tiles it touches.
  - *Interactive vs idle pacing*: stutter is only felt while something moves. While you interact (pointer moving, wheel, keys, any gesture), tile drawing is strict: a few ms per frame, backing off on any missed frame. After a quarter second of idle, nothing on screen is moving, so it fills in several times faster, and it drops back to strict the moment you touch anything.
  - *Tile geometry*: each tile gets only the part of each path that can show in it. Polygons are clipped to the tile plus room for outlines and effects, curves crossing the tile edge are flattened to within a quarter device pixel and clipped, and polylines keep only the stretches that cross it. Zoomed out, points closer than a third of a device pixel are dropped. Gradients and width profiles stay whole, since they depend on the whole shape.
  - *Optimized* keeps all of those on all the time.
  - *Unoptimized* draws everything at full quality every frame. In this mode, TurboPaint watches the frame rate while you work; if it stays below 30 fps for about two seconds, it asks **once** whether to switch to Optimized.
  - Optimisations that never change the picture stay on in every mode. An existing install that never explicitly picked a mode moves to Dynamic; an explicit choice is kept.
- *Measured* with 1,000 effect-heavy, overlapping objects in headless Chrome using *software* rendering (a real GPU is faster). Median frame times:

  | Action | Median frame time |
  |---|---|
  | Idle, hover, pan | 17 ms (60 fps) |
  | Move, scale, rotate drags | 17 ms (60 fps) |
  | Box selection, brush strokes | 17 ms (60 fps) |
  | Live edits, hinted or not | 17 ms (60 fps) |
  | Reshape point drags | 17–18 ms |
  | Zoom | about 23–29 ms |

  Zoom is held back by software compositing of the stacked layers, which a GPU does almost for free. The first frame of a drag costs about 100 ms here (one chunk is split), down from about 400 ms. Commit is about 60 ms, undo about 95 ms and click-select about 35 ms.

**Project resolution** (File → Project resolution…, or when creating a drawing): pick a scale ratio (0.5×, 1×, 1.5×, 2×, 3×, 4× or a custom value). Every page and everything on it is scaled, including outlines, effects, patterns, text and guides, so the art looks the same with more room for detail. Scratch / TurboWarp export keeps the original size: the SVG declares the 1× size, and PNG costumes are rendered at Scratch's 2× bitmap resolution. Normal 1× costumes imported from a .sprite3 are scaled up to the project's resolution.

**Merging connected objects** (Union, the Shape Builder's merge, and the Brush's *merge with touching shapes*):
- Pieces that touch, share an edge or sit a hairline apart are fused into one shape, with one continuous outline and no seams or slivers along the joins. The geometry is only reshaped where pieces actually meet.
- The merged object keeps the main shape's look. It also takes an outline from the others if the main shape had none, and any effects the others had (no duplicates), so the shadow, glow and so on apply once to the whole shape.
- Shading and pattern layers of absorbed shapes move onto the merged shape. The Brush now also merges into same-coloured shapes that have outlines or effects, and joins every touching shape at once.

**Fixes in this round**:
- **Brush**: strokes now match the preview (97–99% pixel overlap, against 2–94% before).
  - Outlines are thinned to within a fraction of a screen pixel instead of being curve-fitted with a fixed tolerance in page units. paper.js treats its simplify tolerance as a *squared* distance, so the old values were far looser than intended.
  - Plain strokes are kept exactly as drawn, using the nonzero rule.
  - Self-crossing clean-up for merges and erasing is checked against the original stroke and discarded if it went wrong.
- **Precise picking**: hovering and clicking follow each object's real shape, not its bounding box. The hover highlight traces the object's outline (a group traces each member). If nothing is exactly under the cursor, the nearest object within 5 screen pixels (10 for pen or touch) is picked, so hairlines, outline-only shapes, tiny dots and edges are easy to grab; ties go to the one on top. Box selection and lasso select only objects whose drawn shape they actually touch. Fill, eyedropper and painting tools still use exact hits.
- **Selecting**: clicking a shape always selects the shape, even when it has a pattern layer or shading on top. **Ctrl+click** reaches the pattern layer or shading under the cursor.
- **Groups**:
  - Recolouring a group updates live, without needing to move it first.
  - **Union (Ctrl+Alt+U) on a selected group merges every shape inside it**. There's also a *Merge into one shape* button in the group's Properties.
- **Knife**: cuts shapes inside groups too.
- **Eyedropper**: picks the colour you actually see (effects, overlays, gradients, patterns and blending included). The mode bar can switch back to the object's own paint.
- **Painting tools** (Brush, Pencil, Spray, Shade, Pattern Brush, Color Spot, Lasso Fill, Fill): changing the toolbar colour only changes the tool's colour, not the selected shape.
- **Perspective guides**: click a vanishing point to select it, then press Delete, double-click it, or use its × chip in the mode bar.

**Tool upgrades**:
- **Select**:
  - Ctrl+drag a side handle to **skew**.
  - Ctrl+drag the centre crosshair to move the **rotation pivot**. The pivot snaps to the box corners, edges and centre, and resets when the selection changes.
  - Selected rectangles show **corner-radius dots**. Drag one to round all corners, Alt-drag to round just that corner, Shift to round to whole numbers.
- **Polygon / Star / Rectangle**: press ↑/↓ while drawing to change the number of sides or points, or the corner radius. On stars, ←/→ makes them thinner or fatter.
- **Gradient**: edit colour stops on the canvas:
  - Click the gradient line to add a stop in the colour already at that point, then drag stops to move them.
  - Alt+click or Delete removes a stop.
  - Double-click a stop to give it the Fill colour.
- **Knife**: draw a closed loop to **cut out** the area inside it as its own piece. Both pieces keep their outline, effects and shading.
- **Eyedropper**: Ctrl+click copies an object's whole look (fill, outline, width, cap/join/dash, width profile, effects, opacity, blend) onto the selection.

**Tools for detailed art**:
- **Lasso Fill (Shift+L)**: draw a loop to fill it with the Fill colour. Starting on a shape adds the loop as clipped shading inside it (great for cel shading). Alt+loop erases shading, or carves the shape itself.
- **Color Spot (Shift+U)**: drag inside a shape to drop a soft, blurred spot of colour, clipped to the shape. Several spots blend smoothly like a freeform gradient. Softness and blend mode are in the mode bar, and each spot stays editable.
- **Line-art fill**: with the Fill tool, click between lines to fill the area they enclose, even when the lines are separate strokes with small gaps (set *Close gaps* in the mode bar). The fill goes under the lines so no seams show.
- **Perspective guides**: place up to 3 vanishing points (drag to move, Alt+click to remove). The Line tool snaps toward the vanishing points and to horizontal and vertical.

**Library workflow (patterns, brushes, symbols)**:
- The pages panel groups pages into **Costumes**, **Patterns**, **Brushes** and **Symbols**. Click a section header to collapse it. Each section's **+** makes a new tile. If something is selected, it makes the tile from the selection.
- The round **+** button at the bottom lists everything you can add, including *Brush tip from selection* (Ctrl+Alt+J).
- On a pattern, brush or symbol page, the bar on top always offers **← Back to** your costume (Shift+\`). **Make costume** turns the page back into a normal costume.
- **\`** switches between the current page and the previous one.
- In the brush tip picker, **From selection** makes a tip and starts painting with it, and double-clicking a custom tip opens it for editing. The pattern library in the Fill picker has a **+** tile for new patterns.

**Navigation**: The scroll wheel zooms around the cursor. Shift+scroll pans sideways, and Alt or Space + scroll pans. Trackpad pinch zooms. You can switch the wheel back to panning in Preferences.

**Quality of life**: Preferences (Ctrl+,), including **Return to Select**. When it's on, clicking empty canvas with the Reshape, Text, Fill, Gradient, Eyedropper or Blend tool switches back to the Select tool. Command palette (Ctrl+K). A shortcut list (**?**) where you can rebind every key. History panel, right-click menus, number fields you can drag to change and that accept maths, an outline view, a grid, snap to pixels, and copy/paste appearance.

## Key shortcuts (defaults)

Tools use one key each: V select, A reshape, B brush, N pencil, E eraser, F fill, T text, L line, P pen, I eyedropper, R rectangle, O ellipse, Y polygon, S shade brush, J spray, G gradient, W blend, K knife, H hand, Z zoom.

- **Cycling:** double-tap **R**, **B** or **S** to switch to related tools. R goes rectangle → polygon → star, B goes brush → pencil → pattern brush, and S goes shade brush → spray.
- **Spring-loaded tools:** hold a tool key, use the tool, then let go to return to the previous tool.
- **Presets:** the Shortcuts dialog (**?**) has Illustrator-style and Figma-style presets, and every key can be rebound.

| Action | Key | Action | Key |
|---|---|---|---|
| Undo / Redo | Ctrl+Z / Ctrl+Shift+Z | Group / Ungroup | Ctrl+G / Ctrl+Shift+G |
| Duplicate | Ctrl+D | Forward / Front | Ctrl+] / Ctrl+Shift+] |
| Union / Subtract | Ctrl+Alt+U / Ctrl+Alt+S | Intersect / Exclude | Ctrl+Alt+I / Ctrl+Alt+X |
| Auto shade | Shift+S | Clip to below | Ctrl+Alt+G |
| Opacity 10%…100% | 1 … 9, 0 | Outline width | Shift+[ / Shift+] |
| Brush size | [ / ] | Swap fill & outline | X |
| Edit inside / go up | Enter / Shift+Enter | Select next / previous | Alt+] / Alt+[ |
| Nudge 1 / 10 / 0.1 px | Arrows / Shift / Alt | Lock / Hide | Ctrl+Shift+L / Ctrl+Shift+H |
| Fit / Selection / 100% | Shift+1 / Shift+2 / Shift+0 | Command palette | Ctrl+K or Ctrl+/ |
| Export… / Quick 2K PNG | Ctrl+E / Ctrl+Shift+E | Preferences | Ctrl+, |

The full list is under Help → Keyboard shortcuts.

## Code layout

- `src/model.ts` defines the document model as JSON, which also feeds undo and the save file.
- `src/render.ts` renders to SVG, including clip masks. `src/effects.ts` builds the SVG filters.
- `src/geom.ts` handles matrices and Béziers, using paper.js for geometry. `src/ops.ts` holds booleans, shading, align and repeat.
- `src/tools/*` contains the tools. `src/commands.ts` has the command registry and keymap. `src/ui/*` is the interface.

TurboPaint is not affiliated with TurboWarp or the Scratch Foundation.
