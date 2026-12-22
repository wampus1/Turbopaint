# TurboPaint

TurboPaint is a vector art editor for the browser. It takes the look of the **TurboWarp paint editor in dark mode** and adds the tools of a modern illustration app. The colours come from TurboWarp's own theme files (`#111` / `#1e1e1e` / `#2e2e2e` panels, `#333` menu bar, `#ff4c4c` accent). The layout is also TurboWarp's: a costume-style page list, labelled tool rows, a two-column tool grid and pill-shaped inputs. A light theme and purple, blue and green accents are also available.

## Getting started

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in dist/
npm run typecheck
npm test           # build, then run the regression tests in a headless browser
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
- Reshape (A): edit points and handles. Points follow the pointer exactly, with no grid snapping. **Press on a side to add a smooth point there and drag it** (as in Scratch/TurboWarp; the corners at either end stay put); a plain click just adds the point. Ctrl+drag a side bends it without adding a point. Double-click a point deletes it (traditional controls) or toggles smooth/corner; Alt+click always toggles. Drag inside a shape, away from its edge, to move the whole object. Rectangles, ellipses, polygons and stars stay live shapes until you actually edit a point, and when one becomes a plain path its outline keeps its width.
- Pen (P): Bézier curves.
- Pencil (N): thin outlined lines for line art and details. Smooth (Shift+N): brush over a jagged path to even it out. Each point under the brush moves toward the outline's average a little way either side of it, so straight edges stay where they are, corners round off at the brush's size, and shapes never swell. With nothing selected, every path the brush passes over is smoothed. The brush keeps its on-screen size, so zoom in to smooth small details.
- **Brush tips**: in the Brush's **Tip** picker choose round, calligraphy, square, chisel, triangle, star, leaf, dot or splatter. Shaped tips are stamped along the stroke, with spacing, scatter, size and angle jitter, and an option to rotate with the stroke.
- **Costume brushes**: use any costume as a brush tip (Library → Brushes, or right-click a page), or draw a new one on a brush page. Strokes made with it update when you edit the costume, and they can be tinted with the Fill colour.
- Brush (B): supports pen pressure (or pressure simulated from mouse speed), smoothing and taper. Strokes merge with touching shapes of the same colour. It can draw inside the selection only, and has mirror, quad and radial **symmetry**.
- Eraser (E): cuts real geometry from shapes and lines. Erasing through a group splits it into one group per side of the erased gap; gradients carry on across the pieces unchanged.
- Knife (K): slices shapes into separate pieces. Pieces stay separate objects, not a group. They meet exactly at the cut and keep their outline, effects, shading and pattern layers. Open lines are split where you cut them. **Cutting through a group** gives one group per side of the cut, each holding that side's pieces. Pieces keep their gradient exactly as it was (the gradient doesn't restart in each piece), and lines keep their width profile.
- Fill (F): click a shape's middle to fill it or its edge to colour the outline. Clicking on shading or a pattern layer fills the object underneath, and clicking inside an unfilled outline fills it. Alt+click fills the **region where shapes overlap** as a new shape.
- Gradient (G): drag on a shape to set the direction, then drag the end points to adjust.
- **Spray / Stipple (J)**: sprays vector dots. It can stay inside the shape you start on and take a shade of that shape's colour. Started on empty canvas, it sprays freely.
- **Blend (W)**: click a shape, hover a second one to preview the morph, then click to blend. Shape, fill, outline, opacity and effect settings all blend, and corners stay sharp. To change the step count later, select the blend and edit **Blend steps** in Properties.
- Text (T), Eyedropper (I), Hand (H or Space), Zoom (Z).
- **Detail aids**: a stabilizer that pulls the line along behind your cursor, brush sizes that can stay constant on screen (zoom in for finer strokes), sub-pixel sizes down to 0.25 px, point X/Y fields while reshaping, arrow-key nudges that follow the zoom (about one screen pixel per press, so 0.1 px at 800%; Ctrl or Alt for a tenth of that, Shift for ten times), Shift-dragging a point in Reshape lines it up with the shape's other points (dashed guides show which), a navigator mini-map when zoomed in, and a pixel grid from 800% zoom.
- **Live shapes**: Rectangle (R) with per-corner radius, Ellipse (O), Polygon (Y), Star (S). Shapes stay editable after resizing.
- Line (L): **connects to other lines**. Start or end on an open line's endpoint and the two become one object (*Join ends* in the mode bar). The joint becomes a normal point you can move with Reshape, and meeting both ends closes the shape. Arrowheads are optional. *Attach to shapes* (off by default) makes a line end stick to the shape it was drawn onto, so it follows when the shape moves; moving or editing the line itself lets that end go. Lines that are exactly horizontal or vertical now show gradient outlines.

**Shading**
- Shading is attached to its shape. It moves, scales, rotates, copies, deletes and reorders together with the shape. When you combine shapes (union, subtract and so on), their shading is kept and matching pieces merge.
- **Shade Brush (U)**: paint on a shape to add shadow or highlight that stays clipped inside it. The colour is worked out from the shape's colour, with cool shadows and warm lights. Alt swaps between shadow and light. You can also set softness and a blend mode. **Across shapes** lets one stroke shade every shape it touches. **Unified tone** uses one multiply tone so the shading blends across shapes of different colours. Shading can also be solid, hatched, cross-hatched, dotted or stippled.
- **Auto Shade (Ctrl+Shift+K)**: drag a light dial to cel-shade the selected shapes. Modes are shadow, highlight, both, or rim light. With several shapes selected it can **shade them as one form**, so there's no shading on the inner seams. Shapes in front then cast shadows onto the shapes behind them. The **Soft** style gives painterly volume: wider shading pieces blurred into smooth gradients that stay inside each shape and keep full strength at the edges.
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
- **Spine Body tool** (Shift+B): draw a centreline and get a filled, tapered body around it, for limbs, necks, tails, horns, tentacles and branches. Choose the width, a shape (Limb, Tail, Horn, Neck, Tentacle, Claw, Leaf, Club, Even, Bulge) and the ends in the mode bar.
  - The body stays live: reshape, puppet-warp or smooth the line and the body follows.
  - **Works off existing bodies.** Hover near a body of the same colour and the tool shows what a drag will do:
    - Start at or just beyond one of its **ends** to **extend** that part. The new stretch carries on smoothly from the end's direction and width, and a tapering end (a pointed tail) keeps its taper at the new tip.
    - Start beside or on it anywhere else to grow a **branch** out of it, rooted on its centreline so there's no seam.
    - The drag preview shows the finished shape, labelled *Extend* or *Branch*.
    - Mode bar: *Join* (Extend or branch / Branch only / Off), *Any colour* (join bodies of other colours too), *Fit branches* (a branch is never wider than the body where it grows), and *Pressure* (pen pressure sets the width along the stroke).
  - The outline stays clean at any width: tight bends get a rounded outer corner, and the inner side no longer folds into blobs or loops.
  - Selected bodies show diamond width handles along the spine:
    - Drag one to change the width there and slide it along the spine. *Ctrl*-drag changes only the width; *Shift*-drag changes only that side (the body gets separate side profiles).
    - Alt+click the body to add a handle, Alt+click a handle to remove it.
    - **Right-click a handle** for more: the curve into the next point (Smooth, Straight, Round, Hollow), set an exact width, pinch to a point, even it out with its neighbours, add a point before or after, copy this side to the other or shape the sides separately, flip the profile end to end, and the part's ends and overall width.
    - With the Spine tool, the spine's inner points show as circles: drag one to bend the spine, Alt+click to remove it.
  - Every branch has its own width handles; dragging one gives that branch its own shape.
  - **Width profile editor** (Appearance → Shape modifiers → Spine Body): drag the points on a graph of the body's width, double-click to add one, Alt+click to remove one, right-click one to set its curve type or pinch it, or pick a preset. *Shape each side separately* gives the right side its own profile, for asymmetric shapes like a skull with a jaw or a curved blade. Those bodies get a second (blue) set of handles on the canvas.
  - **Blend where parts meet** rounds the creases where a body's parts join, so they flow into each other instead of overlapping. The rounding is worked out only around each join and is only ever added to the outline, so thin points elsewhere (claws, horns, a pointed tail) are never rounded off or broken. Two parts meet with the smaller of their blends, and never more than the thinner part's width allows.
  - **Each part** (under the profile editor, for bodies with more than one centreline): pick a part, then set:
    - *Blend where it meets*: its own blend, or *Crisp* (0) to keep it sharp where it joins.
    - *Own colour*: a colour that fades in from where the part joins, over a set share of its length. Dark claws and horn tips grow out of a lighter body with no seam.
    - *Fold where it comes out*: a soft dark crease where the part emerges from the parts drawn before it, with a pale rim along its edge, so a leg or neck reads as its own form in front of the body.
  - **Path → Merge Bodies** makes separate bodies into one blended body. Each part keeps its own width and shape.
  - **Path → Scales Along Body…** lays scales, belly plates or spots along each centreline. They follow its curve and are clipped to the body. Run it again (with the body or its scales selected) to replace them.
    - *Shrink with the body's width*: at 100% every slice has the same number of rows; lower keeps the scales nearer one size, so narrow parts get fewer rows instead of tiny scales.
    - *Smallest scale*: a thin tail gets fewer, bigger scales instead of rings of tiny ones.
    - *Scatter* breaks up the grid; *Fade towards the edges* makes scales smaller and sparser near the edges.
    - *Parts* (e.g. `1,2,4`) limits them to some parts, or with *All except the listed parts*, leaves those out.
  - Path → Make spine body turns existing lines into bodies.
- **Wet Brush** (Shift+O, watercolour blots): drag to lay soft, cloud-edged blots of pigment that vary in size, shade and shape. Blots are stretched along the direction you move and spaced by distance, so a quick drag still makes a continuous stroke instead of a row of dots. Each stroke is one group of blots, so you can enter it to move or recolour single blots. *Glaze* builds overlapping blots up darker; *Lift* paints pale back-runs.
- **Paint inside** (Alt+Shift+I, also in the Brush, Pencil and Wet Brush mode bars): a stroke stays inside the object it starts on. It is clipped to that object's drawn outline, including live modifiers, and stays its own editable object.
- **Width tool** (Shift+W): drag on any outlined path to make it thicker or thinner at that spot. The Appearance panel also has width profiles: taper, bulge, pinch, ink and wave.
- **Round corners** (Alt+Shift+O): rounds the sharp corners of any path.
- **Image Trace** (Ctrl+Alt+T): turns a bitmap into vector shapes, either in colour (with a palette size) or as line art.
- **Recolor Artwork** (Ctrl+Shift+R): swap any colour in the selection or page, and shift hue, saturation or brightness across all of them.
- **Warp** (Ctrl+Alt+W): arc, bulge, flag, wave, fish, rise, squeeze, inflate, twist and perspective, each horizontal or vertical.
- **Symbols** (Ctrl+Alt+K): turn artwork into a reusable symbol. Every instance updates when you edit the symbol (double-click an instance to edit it). You can also swap or detach instances.
- **Rulers and guides** (Ctrl+R): drag guides out of the rulers. Objects snap to them, and dragging a guide back onto a ruler removes it.
- **Traditional controls** (Preferences, on by default): the tools feel like Scratch/TurboWarp's. Corner handles keep proportions (Shift resizes freely), Shift snaps angles to 45°, double-clicking a point deletes it, and a brush stroke that merges into a shape keeps that shape's place in the stacking order. Off: corner handles resize freely (Shift keeps proportions), Shift snaps to 15°, double-click toggles smooth/corner, and a merged shape comes to the top.
- **Eraser like Scratch:** pieces a stroke cuts apart become separate objects (each keeps a copy of its shading), and when the stroke touches something selected, only the selection is erased.
- **Fill preview:** hovering a shape with the Fill tool shows it in the new colour before you click (nothing is recorded until you do).
- **Lasso selection:** Alt-drag on empty canvas, or switch it on in the mode bar. In Reshape it selects individual points.
- **Calligraphy nib** for the Brush: strokes get thick and thin with direction, at the angle you set.
- **Animation for Scratch costumes:**
  - onion skin (Alt+O)
  - playback preview (Alt+P) with FPS, loop and ping-pong
  - export straight to a **.sprite3** that TurboWarp or Scratch can load (vector, or 2× bitmap), and import .sprite3 files
  - export a sprite-sheet PNG, or import one and slice it into costumes (File → Scratch / TurboWarp → Import sprite sheet…)
  - **Tween to next costume…** adds in-between costumes that morph shapes, colours, outlines and effects
  - **Set rotation centre** (drag the crosshair; it snaps to the page and selection centres). It is used for .sprite3 export and read on import.
  - **Selection to new costume** moves the selected art onto a new costume in the same place
- **More in the existing tools** (kept in the mode bar, popovers and menus rather than new toolbox buttons):
  - **Reshape**: click a side to add a smooth point, Alt+click for a sharp one. Drag the dot inside a selected corner to round it. Dragged points snap to other points and centres (Ctrl: free). Split at point (Alt+X) and Join ends (Ctrl+J).
  - **Select**: Ctrl+drag a corner to **free distort**. Moves snap to the page centre. Dragging an edge past the opposite edge flips the object.
  - **Brush / Pencil**: per-tool stabilizer and pressure curve (Precision popover), Alt+click to pick a colour, and Draw behind.
  - **Eraser**: erase everything, lines only or fills only. **Fill**: closes small gaps in line art.
  - **Smooth**: a **Simplify** mode that removes points that barely change the shape.
  - **Shapes**: Polygon also makes live arrows, speech bubbles and hearts. Polygon sides and star points stay editable in Properties.
  - **Line / Pen**: dashed and dotted lines. Pen has Curve mode, and starting on the end of an open line continues it.
  - **Symmetry** (mirror, quad or radial) works for shapes, lines and pen paths as well as brushes.
  - **Text**: put text on a path, Title style (thick outline and shadow), and convert text to shapes.
  - **Tool presets**: save and recall a tool's settings from its mode bar.
- **Actions (macros):** Edit → Actions → Record action, then use any commands (menus, shortcuts, the command palette, the quick wheels) and stop.
  - An action replays them in order as one undo step, optionally once for each selected object.
  - Each action is a command, so it can have a shortcut, a quick-wheel slice and a command-palette entry.
  - Manage actions to rename them, reorder or remove steps, and run them.
- **Customizable toolbox:** right-click the toolbox (or Preferences → Customize toolbox) to reorder and hide tools, and to add menu tools such as Measure, Stamp, Puppet warp, Rotation centre or Hand.
- **Transform each** (Object → Transform → Transform each…, Ctrl+Alt+Shift+D): scale, rotate and move every selected object around its own centre, with random size, rotation and position variation. It previews live.
- **Align and distribute:** align to the selection, the page, or a key object (the first selected one, which stays put). Distribute with spacing gives an exact gap.
- **Select same:** fill, outline, either colour, whole appearance, effects, kind of object, opacity and blend, size, or name.
- **Text styles:** save a text's look (font, size, colours, outline, effects…) under a name in Properties, and apply it to other text.
- **Palettes:** from the ⋯ beside Swatches in the colour picker:
  - import GIMP .gpl, .hex or .txt palettes;
  - export the swatches as .gpl (Krita, Inkscape, Aseprite and GIMP read it);
  - add every colour the artwork uses.
- **Custom pen pressure:** in the Precision popover, set the response curve, the lightest touch's size, and how hard you press for full size.
- **Snapping settings:** View → Snap to: object edges, centres, page, guides; and the snap distance.
- **Effect costumes (custom effects):** Effects → Custom → New effect costume…
  - **What it is:** a costume whose recipe of steps is a custom effect. Use it on any object like a built-in effect; edit the costume and every object using it updates.
  - **Steps:**
    - Sources: colour, noise, gradient, the costume's Artwork.
    - Shape: blur, move, grow/shrink, recolour, opacity, edge band.
    - Colour: levels, channel to grey, brightness to transparency, colour matrix.
    - Combine: blend modes, combine/mask, mix, arithmetic.
    - Distort: displace, 3×3 kernels.
    - Light: matte and shiny lighting.
    - Any built-in effect as a single step.
  - **Inputs:** each step reads the previous step, the object, its silhouette, the Artwork, or any earlier step, so a recipe can branch and recombine.
  - **Artwork:** draw on the effect costume with any tool. The drawing is the Artwork input (a texture, a splatter mask, a light or displacement map), stretched over the object, tiled, or centred.
  - **Controls:** click ★ beside a step's setting and every object using the effect gets its own slider for it.
  - **Getting started:** templates (Neon glow, Sticker, Glossy, Lit emboss, Wobble, Grunge, Texture overlay). The builder shows a live preview.
  - **From an existing stack:** "Turn effects into an effect costume" converts an object's effect stack into one, to keep building on it.
  - **Cost:** a custom effect compiles to the same SVG filter you would write by hand. The Artwork image is made once and reused until the costume changes.
- **New effects:** Pixelate, Halftone (0° or 45° screen), Chromatic Aberration, Line Art (edges), Gooey Merge, Gradient Map, Threshold, Invert, Sharpen.
  - **Mix and Blend:** every effect has a Mix amount and a Blend mode for how it combines with the effects before it.
  - **Effect styles:** the ✦ button in Effects saves a stack under a name and applies it to other objects.
- **Shape modifiers (live):** Grow / Shrink, Round Corners, Roughen, Zig-Zag / Wave, Pucker & Bloat, Twist, Mirror, Radial Copies, Spine Body, Ridge and Cloud.
  - **Roughen** has *Scales*: big bumps with smaller ones on them (rocks, torn paper, coastlines), not just one size of wobble.
  - **Ridge** turns a shape into the ground below a fractal skyline: mountains, hills, a city edge. Settings are peaks, height, roughness, detail, sharp peaks and seed. Object → Generate → New ridge makes one across the page.
  - **Cloud** turns the outline into round billows of varied size riding on bigger lobes. Object → Generate → New cloud bank makes one.
  - **Spine Body** turns a line into a filled, tapered body around it (see the Spine tool). It has a width-profile graph, separate side profiles and blending between parts.
  - **Non-destructive:** they stack in Properties and the path keeps its own points (Reshape edits those, and the modifiers apply on top).
  - **Apply:** Path → Apply shape modifiers bakes them in.
  - **Cost:** the modified outline is cached, so moving or restyling never recomputes it.
- **Tool size and strength from the keyboard:**
  - **Hold Q and move the mouse**: left/right changes the tool's size, up/down its strength (opacity, density, smoothing, amount: whatever that tool's strength is). A readout follows the pointer. Let go of Q to keep the values, or press Esc to put them back. A quick tap of Q opens both sliders.
  - **[ and ]**: smaller / bigger. **, and .**: weaker / stronger. These work for every painting and shaping tool (Brush, Pencil, Eraser, Shade, Spray, Wet Brush, Smooth, Spine Body, Pattern Brush, Colour Spot and more).
- **Tool actions in the mode bar:** a tool's one-shot commands sit as buttons at the end of its mode bar (for example Auto shade, Gradient shade, Cast shadow, Darker and Lighter for the Shade Brush; Make body, Merge and Scales for Spine Body), so you don't have to look for them in the menus.
- **Recent colours beside Fill / Outline:** the six most recent colours (topped up with the document's swatches) sit next to the Fill and Outline buttons for every tool. Click one for the Fill, Shift+click or right-click for the Outline. With a shape selected and a non-painting tool, it recolours the selection, like the Fill button.
- **Tidier Properties:** Appearance shows Fill, Outline, width, Opacity and Blend. Line ends, corners, width profile, dash and fill rule fold into *Outline & fill details*, which remembers whether you left it open and names any setting that isn't the default (e.g. "Dashed · Taper") while closed. Effects are now visible without scrolling on a 900-pixel-tall screen, and Shape tools no longer shows a row of greyed-out buttons when fewer than two shapes are selected.
- **The drawing stays centred when the window or panels change size** (it used to drift, and could end up off screen after shrinking the window).
- **Pin any menu command:** hover a menu item and click its pin to put it in the top bar as a button. Right-click a pinned button to unpin it. Pins are listed first in the More menu too.
- **The mode bar stays one row:** when a tool's settings don't fit, the rest go behind a **»** button instead of taking space from the canvas, and the toolbox shrinks its buttons to keep every tool on screen on short windows.
- **Panels:** the Effects and Shape tools panels have just a **+** button (no suggestion chips taking up room).
- **Customizable quick wheels:** Edit → Customize quick wheels… (also in Preferences). For the project wheel and each tool's wheel:
  - choose 4, 8 or 12 slices;
  - click a slice in the preview and pick any of the tool's settings, a colour action, a tool, or any menu command;
  - move slices around, or reset.
- **Quick wheels:**
  - **Tool wheel:** hold the left button still on the canvas (about ⅓ s) to open a wheel of the current tool's most used modes and settings.
    - **Same directions on every wheel:** right is bigger or thicker, left is smaller or thinner, and down is Pick colour (click anywhere to sample it) or Back to the previous tool. Up is the tool's main mode, such as Merge for the Brush, Fill/Outline for Fill, Arrow end for Line or Corners/Curve for Pen. The diagonals hold the next most used settings: smoothing, pressure, Draw inside, a quick switch to the Eraser.
    - **Shape tools:** the four directions switch between Rectangle, Ellipse, Polygon (again: arrow / bubble / heart) and Star. The diagonals adjust the shape (rounder, more sides or points), toggle Filled / Outlined like Scratch, and pick a colour.
    - **Select:** paste, delete, duplicate, group/ungroup, to front / back, flip, select all.
    - **Reshape:** smooth / corner points, delete, join, split, close, all points, lasso.
    - **Text:** bigger / smaller, bold, italic, alignment, title style, to shapes.
  - **No flashing:** moving over the slices only changes which one is highlighted. Before, the wheel was rebuilt and replayed its pop-in each time.
  - **Click or hold:** a quick click opens a wheel and leaves it open, so you can click a slice (click outside or press Esc to close). Holding the button opens it while held: let go over a slice to pick it, or in the middle to close it. The left-button wheel stays open if you let go soon after it appears. Repeated button events from some mice no longer make the wheel flicker open and shut.
  - **Mouse side buttons:** Back opens the tool wheel and Forward opens the project wheel, at the pointer; they never act as a click. This also works with mouse drivers that send the side buttons as Browser Back / Forward keys. Preferences → *Mouse side buttons* can switch them to Undo / Redo, or off.
  - **Project wheel:** the right button. Up is Undo (Redo beside it), right / left are the next / previous costume, and down is **Menu…** (the full right-click menu). It also has Duplicate costume, Onion skin, Play costumes, Export, Grid, Snapping, and Fit view (or Zoom to selection, or Straighten view when the view is turned).
  - **Choosing:** flick towards a slice and let go to pick it. Or let go in the middle and click slices; steppers like Bigger stay open for repeated clicks. Esc, the middle or a click outside closes it.
  - **Where a hold opens it:** drawing tools open it wherever you hold still; anything the press already did is undone. Select, Reshape, Pen and Gradient open it only on empty canvas, so pressing on an object and pausing before you drag still works. Spray never opens it, because holding still builds up paint.
  - **Preferences:** turn either wheel off, or change the hold time.
- **More tool upgrades:**
  - **View:**
    - Turn the canvas with Shift+Space+drag. Alt+, and Alt+. turn it in 15° steps, and Alt+0 resets.
    - Flip the view with Alt+F, to check proportions.
    - Both change the view only, never the drawing.
  - **Number fields** take maths and relative changes: `12*3`, `*2`, `+10`, `50%`.
  - **Reshape:**
    - Selecting two or more points shows a dashed box: drag its corners to scale them and its knob to turn them.
    - The Points menu has Symmetric handles, Straighten or Curve segments, and Align / Space evenly.
    - Dragged points also snap to other shapes' outlines and to guides.
  - **Select:**
    - Free distort scales outlines too, and says when it skipped text or images.
    - Rotation snaps to square and to other objects' angles (Ctrl: free).
    - Drag the diamond on a star to change its inner radius.
    - Drag the marker on text on a path to slide the text along it.
  - **Brush:**
    - Editable strokes: a line with a width profile that you can reshape, re-thicken and recolour later.
    - Add to the selected shape, whatever its colour.
  - **Pencil:** fill closed shapes automatically, and pen pressure sets the line's width.
  - **Eraser:** Shift erases in a straight line. A pen's eraser end erases with any tool.
  - **Line:**
    - Arrowhead styles (open, triangle, dot, bar) and a size setting.
    - Alt draws from the centre.
    - Line ends that start or finish on a shape stay attached and follow it when it moves.
  - **Pen:**
    - Hold Space while dragging to move the point.
    - Curve mode previews the next curve before you click.
  - **Spray:** spray copies of an object, sized by each dot and turned at random.
  - **Pattern Brush:** Follow stroke turns the pattern with each stroke.
  - **Smooth:** Keep corners. **Knife:** a gap between the pieces. **Shape Builder:** Paint mode gives merged regions the Fill colour.
  - **Width:** Shift+drag changes one side only.
  - **Fill:**
    - Ctrl+click recolours every shape of that colour.
    - Gradients start where you click.
  - **Gradient:** with several shapes selected, one gradient runs across all of them.
  - **Eyedropper:**
    - Average a 3×3, 5×5 or 9×9 area.
    - Pick from anywhere on screen.
    - The mode bar shows recent colours.
  - **Shade Brush:**
    - Auto mode lights the side facing Auto Shade's light and shades the rest.
    - Pen pressure sets the strength.
  - **Lasso Fill:** Straight mode, clicking corner to corner.
  - **Color Spot:** drag a spot's middle to move it, or its ring to resize it.
  - **Blend:** Ease (in Properties), and Object → Blend along path.
  - **Ellipse:** pie, chord and arc slices (in Properties).
  - **Text:** drag with the Text tool to make a text box whose lines wrap (Box width in Properties).
  - **Perspective Guides (Shift+P):** a perspective drawing mode, modelled on a real eye and picture plane. See *Perspective drawing* below.
  - **Menu tools:**
    - Puppet warp bends limbs like a joint instead of stretching them.
    - Stamp varies size, angle and colour, and Alt+click picks a new stamp.
    - Measure snaps to points.
    - Repeat along path can use spacing, with the size and opacity changing towards the last copy.
    - Onion skin and playback line costumes up by their rotation centres, as Scratch does.
- **Menu tools:**
  - **Object → Repeat along path…**: copies spaced along a path, optionally turned to follow it.
    - *Stand on the edge, pointing out*: each copy's base sits on the path and it points away from it, for spikes, teeth, claws, frills and fences. *Other side* points them inward.
    - Distance from the edge; first and last size, plus *Bigger in the middle*; random size and angle; leaving the ends of an open path free.
    - *Along*: the guide line, the **left or right edge of a Spine Body** (or of a line), or the guide's **whole outline**, so spikes stand on a body's real edge without a separate guide. *Body part* picks a branch, *From* / *To* limit the run to part of the way, and *Behind the guide object* puts the copies under it. The preview updates as you change the settings.
  - **Object → Membrane between bones…**: select two or more lines that meet at a joint (wing or fin bones, cape folds, umbrella ribs). It fills between them, from the joint out along the first bone, sagging in scallops between the tips and back along the last. It goes behind the bones. Settings: sag of the first and last edge (the edges between change evenly), curve, several *scallops* on each edge, and a *torn edge* with small, uneven bites.
  - **Object → Mirrored Twin (linked)…**: a mirrored copy across the page's centre, or beside or below the selection, that stays linked. Edit either one (points, width, colours, effects, moving it) and the other follows. Both are real objects, so Membrane, gradients and clipping work on each. Groups are linked part by part. *Unlink Mirrored Twin* ends the link. The twin's effects use their own random seeds, so watercolour, textures and grain aren't an exact mirror image, while its outline stays mirrored.
  - **Object → Stamp selection**: click or drag to stamp copies.
  - **Object → Transform → Puppet warp**: pin a shape, then drag the pins to bend it.
  - **View → Measure**: shows distance, angle and offset.

**Textures**: Pattern / Hatching offers dots, lines, diagonal, crosshatch, grid, checker, waves, scales, bricks, triangles and your own patterns. It can be an overlay, multiply, screen, cut-out, knock-out or use the tile's own colours. **Surface Texture** offers paper, canvas, wood, marble, stone, brushed metal, clouds, leather and sand. There are also Edge Wear / Chalk, Stipple / Dissolve and Grain. Surface Texture can be *tinted*, running from a colour you pick to white, so a multiply or overlay texture adds pigment instead of greying the colour.

**Watercolour** (Texture group): wobbly edges, pigment pooled darker along the edges, soft granulation, and blooms (pale back-runs with dark rims where the water pushed the pigment). Every layer is the shape's own colour made denser or paler, so it never turns grey. *Ragged bloom edges* frays the blooms into cauliflower shapes, and *Blooms gather at the edges* makes them collect near the shape's edges, where water pools.

**Effects** are non-destructive, stackable and can be reordered, on any object or layer: Drop Shadow, Inner Shadow, Bevel & Emboss, Long Shadow, Outer and Inner Glow, Outline, Grain, Posterize, Colour Overlay, Adjust Colour, Gaussian and Motion Blur, Roughen/Wave. Every object has 16 blend modes and an opacity setting.

**Light & atmosphere effects** (Effects → Light). On an object they sit on its box; on a layer, on the whole page. Settings that don't apply to the current choice are hidden (for example, spot settings appear only for spot lights).
- **Lighting**: a *point*, *spot* (aim point, cone angle, focus) or *sun* (direction, height) light with any colour.
  - *Reach* fades the light out with distance, for pools of light.
  - *Mode*: **light & shade** lights the art like an exposure: lit parts can get brighter than the art itself, and unlit parts fall to the *shadow level*, tinted by a *shadow colour* (cool shadows under a warm light look natural). **add light** only brightens. **coloured glow** adds the light's colour even onto dark areas.
  - *Glow in the air*: a soft halo of the light's colour around the light, as if it lit the air.
  - *Surface*: flat, *shape* (each shape bulges) or *painted* (the art's own brightness becomes relief, so brush strokes catch the light). *Shine* adds a specular glint.
- **Rim Light**: a lit band along the edges that face the light. It is brightest at the edge and fades smoothly inward, and edges parallel to the light stay dark (light direction, width, softness, colour). *Less on light colours* fades it on pale parts, so a light rim never becomes a white halo on a pale tail. Inner Glow has the same option.
- **Light Rays**: rays from any source point (direction, spread, count, length, width, softness, seed). *Natural* style draws many thin shafts of uneven width, brightness and length, like sunlight through cloud. *Beams* is a cleaner fan of tapered rays over a faint cone of scattered light. Both fade in smoothly at the source and out along their length. They screen over the art, sit inside it, or screen inside it.
- **Light Shafts (god rays)**: volumetric light. The bright parts of the art near the source (or the whole shape) stream outward, and dark shapes between the source and a pixel block the light, so rays pour past silhouettes, leaves and window frames. Settings: source point, brightness threshold, source size, length, colour, intensity, smoothness and softness. Put a Glow Orb before it in the stack to give it a sun to stream from.
- **Glow Orb**: a light seen directly (sun, moon, lamp, candle, magic): a white-hot core, a glow of its colour and a wide faint haze.
- **Light Spots**: *dappled* light through leaves, rippling water *caustics* (two layers of bright veins, brighter in patches), or *sparkles*, with size, coverage, softness and colour. Dapples and caustics get a soft glow around them.
- **Particles**: dust, embers, snow, fireflies, bokeh or star glints, with count, size and variety, glow, and where they gather (everywhere, an edge, or the centre). *Depth of field* makes some specks near (bigger, softer, fainter) and some far (small, sharp). Bokeh discs have soft, slightly brighter rims. Seeded, so they stay put.
- **Lens Flare**: a white-hot core and glow, soft tapered streaks, a smooth halo ring (optionally rainbow), an optional wide anamorphic streak, and soft-edged ghosts reflected through the centre.
- **Bloom**: the bright parts glow, with a tight glow plus a *wide halo* (threshold, size, strength).
- **Fog / Mist / Haze**: drifting fractal cloud, or a smooth haze with *Clouds* at 0. It rises from an edge (or covers evenly), with fade, wispiness and colour.
- **Colour Grade**: split toning. Shadows lean to one colour and highlights to another, with balance and strength, blended as soft light, overlay, colour or multiply & screen.
- **Vignette**: darkens (or tints) towards the edges, oval or round.
- **Smooth falloffs**: every light, glow, vignette and fade follows an eased curve instead of a straight ramp, so there are no visible rings, and light effects end with a fine grain (±1 colour level) that hides 8-bit banding in dark gradients.
- **Light handles**: with the Select or Reshape tool, the light of a Lighting, Light Rays, Light Shafts, Glow Orb or Lens Flare effect shows as a small sun on the canvas. A spot light also gets an aim dot. Drag them to move the light (this works on rotated objects too). With nothing selected, the active layer's lights are shown. View → Show light handles turns them off.
- **Light presets** (Effects → Light presets, or the + menu in Effects): Golden hour, Moonlit night, Misty morning, Underwater, Torchlight, Magic glow, Snowfall, Dusty sunbeams, Stormy, God rays and Candlelight. With objects selected, the stack is added to their effects. With nothing selected, it becomes a new adjustment layer that grades everything below. Every step stays editable.

**Light sources** (Effects → Add light source, or the Light sources section of the page panel with nothing selected): a sun or lamp placed on the page. In any light effect, set **Follow light** to it and the light drives the effect:
- Lighting, Light Rays, Lens Flare, Light Shafts and Glow Orb take their position from it.
- Rim Light, Bevel and a sun-type Lighting aim at it from each object, so every shape gets its rim on the side that faces the light, with no angles to work out.
- Drop, Inner and Long Shadow fall away from it, and keep their distance.
- *Use the light's colour* tints the effect with the light.

Drag the sun on the canvas (Select or Reshape tool) and every effect that follows it updates together. Removing a light keeps its followers where it left them.

**Depth haze**: each layer has a *Depth haze* slider (layer settings, with nothing selected). It fades the layer towards the page's *Haze colour*, so you can stack mountain ranges or forests by distance and change the haze colour once for all of them. It is also an effect (Light → Depth Haze).

**Effects on some parts of a group**: a group's effect can apply to only some of its parts (the effect's *Parts* button). It is still placed across the whole group, so a texture or light runs on continuously across those parts. *All except the ticked parts* turns this around, for example to wobble a wing's membrane with Roughen / Wave while keeping the bones crisp.

**Spread one gradient across selection** (Object menu): fills every selected shape with one gradient, as if they were one shape, so there are no seams where they meet. It uses the first gradient found, or makes one from the first colour.

**Checking the picture** (View menu, editor only; exports are unaffected):
- **Grey values** (Alt+G): shows light and dark without colour.
- **Silhouette** (Alt+K): draws everything flat dark, to check that shapes read.
- **Solo**: the *S* button on an effect shows only that effect, with every other effect in the drawing hidden. Click it again, or use View → Stop soloing effect.

**Effect cost**: each effect in the list shows an estimate of the time it adds to a full redraw at the current zoom, coloured green, amber or red. The estimate uses this computer's measured speed, so it points at whatever is making a big drawing slow.

**Adjustment layers** (Layer → New adjustment layer): a layer whose effects apply to **every layer below it**. Use it to grade a whole painting at the end: Adjust Colour, Gradient Map, Lighting, Fog, Vignette, Bloom and the rest. Objects on the adjustment layer itself are drawn on top, unaffected. With no object selected, the Properties panel shows the active layer's effects and the *Adjust all layers below* switch. Each effect's Mix sets its strength. Hide the layer (eye icon) while painting if a heavy grade slows a big drawing down.

**Soft brush**: the Brush's **Soft** slider feathers every stroke (the preview shows the feather too). Use it for painterly blending, glazes, glows and atmosphere. Soft strokes merge only with strokes of the same colour and softness, so hard edges stay hard.

**Print** (File → Print): for anything with a physical size, such as cards, posters, flyers, mats and banners.
- **Print setup…** sizes the page in inches, mm or cm. You set the bleed, a safe margin, the corner radius, a working detail (page units per inch) and the print DPI. Presets cover large formats (24 × 14 in mat or banner, desk mat, mouse pad, 24 × 36 in poster), cards (poker, tarot, business card, postcard) and paper (A4, A3, Letter, 18 × 24 in poster). Existing art can be scaled to fit.
  - Vector art stays sharp at any DPI, so a page at 100 units per inch edits quickly and still exports at 300 DPI. For example, a 24 × 14 in page with bleed is 2450 × 1450 units and prints at 7350 × 4350 px.
- **Print guides** on the canvas: the area that gets cut off (bleed and rounded corners) is shaded, the trim line is red and the safe line is blue. View → Show print guides toggles them.
- **Export for print** (also the *Print* size in Export): 150, 300 or 600 DPI, with the bleed included (for the printer) or the final size only. The DPI is written into the PNG (pHYs) and JPG (JFIF) so print shops read the right physical size. Large exports are rendered in overlapping tiles, so effects match exactly across tile edges.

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
- *Light sources*: objects whose effects follow a light are found once per redraw (not searched for one by one). Moving a light re-renders only the objects that follow it; every other object's cached markup is reused.
- *Live modifiers stay cached*: Spine Body, Ridge and Cloud outlines are cached like the other modifiers, by outline and settings. Moving or restyling those shapes never rebuilds them.
- *Light shafts from a bitmap*: Light Shafts read across the whole page, and the browser draws the canvas in raster tiles, recomputing such an effect once per tile (seconds per repaint on a big page). On the canvas, a layer's shaft light is drawn once into a bitmap in the background and used as an image; while what's under it changes, the previous bitmap stays up until the new one is ready. Exports compute the effect exactly. The encoded images that light effects draw are also reused while their settings stay the same.
- *Light panels*: costume and layer thumbnails are turned into small bitmaps in idle time, so hovering, scrolling or repainting the Costumes panel never re-draws a vector copy of the costume. Thumbnails and the navigator draw heavy patterns from their pattern bitmaps instead of re-drawing every pattern cell as vectors (exports still use vectors). The Costumes panel is isolated from the rest of the page's layout and paint.
- *Incremental autosave*: each top-level object is saved as its own record, serialised in idle slices, and only objects that changed are written. Before, the whole drawing (24 MB of JSON for the reported file) was serialised and stored in one go a couple of seconds after every edit, a 60–250 ms freeze each time. Older autosaves still load.
- *Tile loop stops when idle*: a tile whose image never finished decoding could keep the progressive renderer (and the status badge) busy forever; stuck loads are now retried after 5 s, and the progress badge only updates when the progress actually changes.
- *Dragging many loose objects*: the selection outline used to measure every selected object from the page on every frame of a drag (hundreds of forced layouts with many ungrouped objects); measured bounds are now reused while the drawing is unchanged. Dragged objects get their own GPU layer even when they span several of the drawing's chunks, or come from different places in the stacking order: each run of dragged objects and each run of objects in between gets its own layer, in order, so the drag stays exact (up to 48 runs; runs that don't touch can share a layer).
- *Fast Union*: big unions (many detailed shapes) are computed by background workers, several at once, while the app stays responsive (a small progress box appears if it takes a moment). Shapes are united pairwise, smallest first, instead of each being merged into one ever-growing outline; the gap-closing pass only runs on pieces that actually come close to each other; shading is clipped only against the nearby part of the merged shape, also in the workers. Merging the whole reported costume (256 shapes, 194,000 points) went from about 24 s of frozen app to about 8–10 s of background work; four of its parts from 3.6 s to 1.5 s.
- *Thumbnails one at a time*: out-of-date page thumbnails keep showing the old picture and are redrawn in idle time, one page per idle slot.
- *Instant brush strokes over detailed drawings*: a new stroke (or any plain new shape on top of everything) is painted straight onto the progressive tiles' existing pixels, on screen and in the cached tiles (other zoom levels, areas away from the view) alike. Before, every tile the stroke covered was cleared, the whole drawing underneath was drawn live (effects and all) and then re-rendered tile by tile, which took seconds for a big stroke over a detailed costume, and every cached tile was thrown away, so panning or zooming back afterwards had to redraw everything. Other edits now keep cached tiles that the change doesn't touch.
- *Brush merges without a redraw*: a stroke that merges into touching shapes of the same colour is painted onto the tiles (plain shapes), or the merged object alone is rendered over them (with shading or effects), with the stroke painted at once meanwhile. The stroke's self-crossings are resolved directly instead of uniting it with a copy of itself (about 10× faster; a big looping stroke went from 1.2 s to 0.4 s).
- *New objects with effects*: anything added on top of everything (pasted, duplicated, drawn) with effects, shading or a blend mode is rendered on its own, once, as one picture over all the tiles it touches, and drawn over them a few tiles per frame, instead of the drawing underneath being redrawn.
- *Tiles survive drags*: a drag works on the live layers, but the tiles are parked meanwhile, and the edit it ends with only drops the tiles it touches.
- *Lighter live edits*: a slider, the colour picker or a nudge changes only the objects it names, so only what was memoised about those objects (point checksums, render keys, bounds) is forgotten, instead of a new drawing version making the whole costume be checksummed, keyed and measured again on every frame (on the reported costume that was most of the script time of an edit). Render-cache keys, the pattern-library key and layer-thumbnail keys use each object's signature (JSON with point lists replaced by checksums) instead of its full JSON.
- *Tighter edit areas*: an object with effects marks only as much around it as its effects actually reach (each filter records it), not a fixed 40-unit margin, so fewer tiles are redrawn after an edit (back to full detail about a third sooner on the reported costume).
- *No seams in inner effects*: each effect region is clipped to the tile (or the view) plus how far the effects reach, but inner shadows, inner glows and bevels reach nowhere outward while still blurring inward, so their region was cut right at the tile edge and the shading appeared along tile borders (blocky patches after zooming or panning). Filters now also record how far they read (data-in), and clipping keeps at least that much; shapes are cut for tiles just beyond what their effects read, instead of a fixed margin.
- *Cheaper tile building*: each tile's SVG is turned into a blob URL by a small worker (encoding 100 KB+ of markup per tile was a large share of the main thread's time while tiles fill in); the per-sub-path bounds that every tile needs for clipping long paths are cached until the points change, and path data uses a faster number rounding. Filling the reported costume's view after a zoom went from about 7.5 s (2.4 s of main-thread script) to about 4.4 s (1 s).
- *Panning without graphics acceleration*: right after switching to tiles, the live layers stay up as a backdrop until tiles cover the screen. Without graphics acceleration they weren't kept as separate layers, so every frame of a pan repainted the whole drawing under the tiles (1,500 shapes: 130 ms a frame). They're only ever moved and scaled, so they now keep their own layer, and a pan frame takes about 50 ms.
- *Hit testing builds outlines on demand*: hover, click and marquee picking used to flatten every curve on the page after each edit and every big zoom change (about 100 ms at 1,500 shapes, on the first hover after a zoom). Now each object keeps just its control-point box, and its outline is flattened the first time a pick actually reaches that box.
- *One parse per edit*: the canvas used to parse each changed object's markup separately. It now parses all of them in one go and splits the result, which halves the parsing cost of a large recolour or undo.
- *Cached colour parsing*: colours given as names or hsl() used to create a canvas for every lookup. Parsed colours (and normalised hex values) are now cached, which matters for big imported SVGs.
- *Navigator image*: the mini-map image is only rebuilt while the navigator is showing (it was redrawn from the whole page after every edit, even when hidden).
- *Leaner code*: about 100 lines of unused functions were removed.
- *Deep zoom with heavy effects*: two fixes for drawings with watercolour and big blurs (zooming in used to stall for minutes and the shapes vanished).
  - The live layers hidden under the tiles were only made invisible, and the browser still ran their effects on every zoom step, over an area that grows with the zoom (a single wheel step took 18 s at 3,500%). They are now taken out of rendering altogether while tiles show them. Only a layer holding an object you're editing is drawn, and measuring still works. A wheel step now takes under 0.1 s at any zoom.
  - At deep zoom, an object whose effects reach far (watercolour, big blurs) is drawn once at a capped resolution and its tiles use that picture, instead of every tile recomputing the effect over a huge area: about 3.4 s → under 10 ms per tile at 1,600%. Zooming to 25,600% now fills the screen in about 2 s.
- *SVG import fixed*: importing any SVG had stopped working ("Could not read that SVG").
- *Sharp zoom-in*: once everything on screen is finished and nothing happens for a couple of seconds, the view at 2.5× the zoom is prepared in the background, tile by tile (it stops for any gesture, edit or view change). Zooming in then shows that level, scaled down and sharp, while the new zoom's tiles come in, instead of the current one blown up; on the reported costume the picture half a second after zooming in is about 8× closer to the final one.
- *Union skips enclosed shapes*: shapes lying wholly inside another one (eyes, markings, details) are left out of the union geometry (they're still merged away); merging the whole reported costume went from about 8–10 s to under 5 s with the same result.

### Perspective drawing

Perspective Guides (Shift+P) helps with 1-, 2- and 3-point perspective. It works like the perspective rulers in Clip Studio Paint, Krita's assistants, Procreate's Drawing Assist and Illustrator's perspective grid, in TurboPaint's own form.

- **Setups:** the 1-pt, 2-pt and 3-pt buttons place the points on an eye level.
  - In 2-pt and 3-pt the points sit just off the page, which keeps distortion low.
  - In 3-pt the third point sits far below the page, for a view looking down. Drag it above the horizon for a view looking up.
  - You can also click to place up to 3 points yourself. Shift places a point on the horizon.
- **Horizon (eye level):** drawn as a dashed line through points 1 and 2, or level through a single point.
  - Drag it to raise or lower the eye level. The points on it move with it.
  - Shift-drag a point to slide it along the horizon.
- **Grid:** a floor, left wall or right wall in true perspective. In 1-point the walls are the back wall and the side wall.
  - Set the grid step in the mode bar. Drag the ◆ to move the grid.
  - Lines toward each point take that point's colour.
  - The grid stops before its squares get too small to read, so it does not fill up at the horizon.
- **Assist strokes (Alt+Shift+A):** Brush, Pencil, Eraser, Shade and Pattern brush strokes lock to the perspective direction they start in.
  - That direction is toward a vanishing point, upright, or level (level only in 1-point).
  - Hold Ctrl as you start a stroke to draw freely.
  - In 3-point, upright lines run to the third point.
- **Snap lines:** Line tool ends snap toward the points, within 8°.
- **Pattern in perspective:** turns the pattern fill or pattern layers of the selected objects into real tiles on the grid plane. Use it from the Perspective tool bar or Object → Transform.
  - A patterned wall or floor then recedes toward its vanishing points, clipped to the object.
  - It works for built-in and custom patterns, and their outlines thin with distance.
  - *Selection onto plane* does this automatically for shapes that have patterns.
  - SVG can't bend a repeating pattern, which is why it is made of real tiles.
- **On grid:** rectangles, ellipses, polygons and stars are drawn on the grid plane, with their corners under the pointer. Hold Ctrl to draw flat.
- **Selection onto plane:** lays the selected shapes onto the grid plane, with the bottom-left corner staying put. Curves are split so they bend correctly.
  - Whenever the page has vanishing points (even with the guides hidden), the Select tool's bar starts with a Floor / wall picker and an **Onto plane** button. You don't need to switch tools to turn the selected objects into a floor or wall.
  - Right-click a selection → **Perspective** → *Onto the floor*, *Onto the back wall* or *Onto the side wall*, or *Pattern in perspective*.
  - Walls stand where the object is: the wall's base sits on the floor under the object's bottom-left corner and recedes toward the vanishing point, instead of running through the grid origin.
- **Quick access:**
  - While the guides are shown, each drawing tool's mode bar has a small Assist, On grid or Snap switch.
  - Alt+Shift+P shows or hides the guides.
  - The radial wheel has the same switches.
- **How it works:** the vanishing points fix a viewing distance and a centre of vision.
  - With 2 points, the eye sees both at 90° to each other.
  - With 3 points, the centre of vision is the triangle's orthocentre.
  - Every grid line and plane shape is projected through that model, so depth spacing is correct (as with the diagonal method), not just evenly spaced.

### Pattern pages and imported images
- **Pattern controls:** while editing a pattern tile (or a brush tip, symbol or effect costume), its controls sit in the status bar under the canvas instead of floating over the art.
- **Repeats:** the repeat preview is drawn faded *under* the tile, so it never covers what you're editing.
- **Pattern layers:** **+** opens a chooser with your own patterns first (named after their costume), then the built-in ones, plus *Draw a new pattern* and *From selection*.
- **Imported images:** pictures now keep their size at every zoom and their selection box matches them. Before, an image was sized as a percentage of whichever canvas chunk it was drawn in.

### Tool polish
- **Esc cancels any drag:** with the button still held, Esc calls off what the drag was doing: a brush stroke, a smoothing pass, a shape, a gradient, a moved vanishing point, and so on. Nothing is added to the history.
- **Select**
  - A click with a few pixels of mouse jitter no longer nudges the object.
  - Alt+click without dragging no longer leaves a hidden copy on top. Esc during an Alt+drag takes the copy back instead of keeping it.
  - Very small objects can be dragged by their middle. Before, the scale handles covered them completely.
  - A press on a handle that doesn't move adds no empty Scale/Rotate step to the history.
- **Reshape:** clicking a point to select it no longer moves it slightly or snaps it onto a neighbour. The drag starts after 3 pixels.
- **Brush / Pencil:** hold Shift to see a dashed preview of the straight line from the last stroke's end before you click.
- **Rectangle, Ellipse, Polygon, Star, Line**
  - Hold Space while dragging to move the shape instead of resizing it.
  - A plain click makes nothing at any zoom. Before, a twitch at low zoom left a tiny shape.
- **Pen**
  - Ctrl+Z while placing points removes the last point, like Backspace.
  - Hovering the first point shows *close shape*.
- **Eyedropper:** rest the pointer to see a swatch by the cursor. The top half is the colour you'd pick and the bottom half is the current Fill, with the hex value below.
- **Knife:** coming back to the start of a stroke shows *cut out*, so you know letting go cuts out the loop.
- **Text:** existing text is outlined on hover, so you can see that a click will edit it.
- **Blend:** a shape that's already selected counts as the first click. Esc starts over.
- **Width:** double-click a width point to reset it to the normal width.
- **Measure:** drag either end of the last measurement to adjust it.
- **Puppet Warp**
  - Pins show a move cursor.
  - After an undo, the next drag starts from the shape as it is now, instead of jumping back to the undone warp.
- **Stamp:** the cursor preview is the stamp's own outline, not a box.

### PDF and Illustrator files
- **Export PDF** (Export dialog → PDF, or File → Export PDF) writes every costume as a page, sized from the costume's print resolution.
  - Shapes, outlines, gradients and dashes stay vector, so the PDF stays sharp and editable in other apps.
  - Only what PDF can't describe becomes a picture, and only around that object: blurs and other effects, masks, blend modes and text.
  - Choose *Flatten* in the dialog to make each page one picture instead.
- **Import PDF / .ai** (File → Open or Import) turns each PDF page into a costume of editable shapes, keeping fills, outlines, line ends, dashes, transparency and gradients. A fill and outline written separately are joined back into one shape.
  - Text and embedded pictures can't become shapes. When a page has any, the whole page is also added underneath as a hidden picture (Layers), so nothing is lost and it can be shown or traced.
  - Illustrator files must be saved with *Create PDF Compatible File* turned on (the default).

### Leaner toolbox
- Related tools now share a slot, so the default toolbox has 14 buttons instead of 29 and every button keeps a comfortable size on small screens:
  - Reshape / Smooth / Width
  - Brush / Pattern Brush / Wet Brush / Paint
  - Pencil / Spine
  - Eraser / Knife
  - Fill / Gradient
  - Line / Pen
  - Rectangle / Ellipse / Polygon / Star
  - Shade / Colour Spot / Lasso Fill / Spray
  - Shape Builder / Blend
- A small corner mark shows a slot holds more tools. Hold the slot, right-click it, or click it again while it's active to choose another. The slot then shows the tool you picked.
- Shortcut keys still reach every tool directly.
- Right-click the toolbox → *Group related tools* turns this off. A customized toolbox (Customize toolbox…) always shows every tool you chose.

### Pen tilt
- With a pen that reports tilt (most Wacom, XP-Pen, Huion and Surface pens), the calligraphy nib turns with the pen, like a real broad-edged pen.
- Shaped tips follow the pen's lean when *Follow stroke* is off.
- Laying the pen over widens round brush strokes, like shading with the side of a pencil.
- Turn it off under the brush's pressure options: *Pen tilt turns the nib and widens strokes*.

### Paint (pixels)
- **Paint tool** (Shift+J, in the Brush slot) is a pixel brush for soft, painterly work: build-up, blending, smudging. Modes:
  - **Paint:** a soft round brush. Pen pressure sets the size and how much paint goes down. Overlaps within one stroke build up to the chosen Opacity.
  - **Erase:** removes paint softly.
  - **Smudge:** drags the paint along.
  - **Blur:** softens what's under the brush.
- Controls: *Hardness* (soft ↔ crisp edge), *Opacity* and Size ([ and ]). Alt+click picks the colour you see.
- Strokes go into a **paint layer**, a picture object that can be moved, scaled, clipped, given effects, blended and exported like anything else.
  - Strokes go to the selected picture (so imported photos can be painted on too), else the paint layer under the pointer.
  - *New layer* starts a fresh one. Without any, the first stroke makes a page-sized paint layer at twice the page resolution.
- Every stroke is one undo step.

### Text
- **Styled words inside one text.** Select letters while editing to make them bold, italic, underlined, struck through, superscript or subscript, a different colour, or bigger and smaller. Each word keeps its own style.
  - A small formatting bar appears over the text while you edit, with B, I, U, S, x², x₂, A− / A+, colour swatches and Clear.
  - Shortcuts:
    - Ctrl+B, Ctrl+I, Ctrl+U: bold, italic, underline
    - Ctrl+Shift+X: strikethrough
    - Ctrl+Shift++ / Ctrl+=: superscript / subscript
    - Ctrl+> / Ctrl+<: bigger / smaller
  - Lines with bigger letters get more room. Spell check underlines typos while you edit.
  - Pasted text comes in plain.
  - Editing the text in the Properties panel keeps each style on its letters.
- **Justify** (the fourth alignment button): in a text box, each line except a paragraph's last spreads its words to fill the box width.
- **Letter case:** UPPERCASE, lowercase or Title Case for display. The text keeps what you typed, so you can switch back.
- **Warp:** set a text along an **Arc**, a **Wave** or a **Circle**, with a Bend slider (negative bends the other way). It stays editable text, unlike converting it to shapes.
- **Find & replace** (Edit menu, Ctrl+F) searches the text on every costume. Options: match case, whole words. Find next goes to each match, then replace in the selection or everywhere. Styles stay on their letters.

### Faster effects
- **Outline and Outer Glow** grow the shape with blurs instead of a morphology filter, whose cost rose with the zoom. They draw about 3× faster at 300% zoom, and outline corners are now round, like a sticker outline. Existing outlines look slightly different at sharp corners.
- **Filling the screen with effects** (opening a drawing, panning to a new area, zooming) is about 3× faster: 0.6 s instead of 1.8 s for 60 objects with shadows, glows, bevels and textures, with the same smooth frames.
  - Tiles used to start at the smallest size before anything was measured. Each tile has a fixed cost, so small tiles meant more total work for no smoother frames.
  - Tiles now start larger and shrink only on measured cost.
  - While you're not touching anything, more tiles are prepared at once, and the quick low-detail pass is skipped when full detail is cheap.

### Regression tests
- `npm test` builds the app and runs `tests/cases.mjs` in a headless browser. The tests check what tools and commands actually do to the document:
  - Flyouts and shortcut keys
  - Shape tools, undo and redo
  - Brush strokes and Esc cancelling a drag
  - Select clicks and drags
  - Pen tilt
  - Paint, erase and undo, checked pixel by pixel
  - Styled text, re-editing, find & replace, warp and justify
  - The fast outline effect
  - PDF export and import round trip
  - Save and reopen
- `node tests/run.mjs paint` runs only the tests whose names match.
- The tests need Playwright: `npm i --no-save playwright && npx playwright install chromium`. An installed Chrome or Edge works too.
- GitHub runs them on every push (`.github/workflows/test.yml`).
