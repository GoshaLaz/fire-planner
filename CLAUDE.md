# Firebreak planner

Browser tool for planning firebreaks (mineralized strips) when firefighters cannot reach the fire
(mined forests, radiation zones, no roads). It simulates wildfire spread on a grid and finds the
cheapest firebreak that separates the fire from protected objects, using a minimum cut, while
respecting where crews may work and whether they arrive in time.

School research project for GENIUS Olympiad. **Hard deadline: Friday 2026-12-11, evening (Kyiv time).**
Scope is fixed to the MVP below. Prefer simple, working code over generality.

## Context docs

- `docs/problem.md` — problem, MVP solution and value of the project (Ukrainian). Read it when writing the README,
  the itch.io page, in-app texts or anything about the project's purpose.
- `docs/features.md` — MVP feature list (Ukrainian). If it differs from this file, **CLAUDE.md wins**.
- Not loaded automatically; open them only when the task needs them.

## Communication

- Talk to the user in **Ukrainian**.
- Code, identifiers, comments, commit messages and all UI text are in **English**.
- Every code comment is written in English first, with its Ukrainian translation directly below it
  (next line of the same comment block, or a `//` line under a trailing comment). Never remove the English.

## Commands

```bash
npm install
npm run dev        # local dev server (Vite)
npm run build      # type-check + production build into dist/
npx tsc --noEmit   # type-check only
```

Before saying a task is done: run `npx tsc --noEmit` and `npm run build`; both must pass.

## Stack and constraints

- Vite (`vanilla-ts` template) + TypeScript (strict) + HTML/CSS + Canvas 2D.
- **No runtime dependencies.** No UI frameworks, no graph/algorithm libraries. Ask before adding any package.
- Fully client-side static site. No server, no network calls, no accounts.
- `vite.config.ts` must keep `base: './'` (required for itch.io).
- Target: desktop Chrome/Firefox, 200x200 grid, every recompute under ~1 s.

## OOP style (state classes + service classes)

- Use stateful classes for data and UI/canvas controllers (e.g., `GridMap`, `Editor`, `Renderer`).
- Use service classes for stateless or explicit-input computations, including shortest-path / graph algorithms (e.g., `FireService`, `CrewService`, `MinCutService`, `MinHeap`).
- Keep grid layers as typed arrays (`Uint8Array`, `Float32Array`) inside `GridMap` rather than arrays of cell objects.
- Keep algorithm/service classes free of DOM references and accept inputs explicitly.
- Avoid deep inheritance, heavy design patterns, or over-abstraction; keep classes small and direct for the MVP deadline.

## Project structure

```
index.html            canvas, left toolbar, right panel (params + results), bottom timeline
src/style.css         page layout and styles
timeline
src/main.ts           startup, wiring UI to logic
src/config.ts         all tunable constants (fuel speeds, wind factors, crew defaults)
src/grid.ts           map data: size, cell layers, index helpers
src/editor.ts         brushes, ignitions, crew base, pointer handling
src/fire.ts           spread model + multi-source Dijkstra
src/heap.ts           binary min-heap (priority queue)
src/crew.ts           crew arrival time
src/mincut.ts         Dinic max-flow / min-cut with vertex splitting
src/render.ts         drawing map, overlays, animation
src/io.ts             JSON save format, saved maps in localStorage
src/scenarios/*.json  built-in scenarios
docs/                 context docs (problem.md, features.md)
```

Keep algorithm modules (`fire.ts`, `heap.ts`, `crew.ts`, `mincut.ts`) free of DOM code so they stay testable.

## Data model

- Grid `W x H` (default 200x200), cell size `CELL = 10` m, index `i = y * W + x`.
- 8-neighbourhood. Edge length: `CELL` orthogonal, `CELL * Math.SQRT2` diagonal.
- Layers are typed arrays (never arrays of objects):
  - `terrain: Uint8Array` — 0 grass, 1 forest, 2 water, 3 road. Water and road never burn.
  - `zone: Uint8Array` — 0 accessible, 1 inaccessible (fire burns there; no work allowed).
  - `object: Uint8Array` — 1 = protected object cell (burnable, never cuttable).
  - `strip: Uint8Array` — 1 = firebreak (stops fire once the crew has finished it).
  - `fireTime: Float32Array` — fire arrival time in minutes, `Infinity` = never burns.
  - `stripTime: Float32Array` — time the crew finishes each strip cell (min), `Infinity` = never/not a strip.
  - `fireTime`, `stripTime` and `buildOrder: number[]` are simulation results, reset on every edit.
- Scenario also holds: `wind {dirDeg, speed}`, `ignitions: number[]` (cell indices), `crewBase: number`,
  `crew {speed (m/min), delay (min), buildRate (m of strip per min)}`.
- Units everywhere: metres, minutes, m/s for wind.
- Wind direction: degrees the wind blows **towards**, 0 = up (north), clockwise. Screen y grows downward.

## Fire model (`fire.ts`)

1. Base rate of spread `R0` per terrain from `config.ts` (e.g. grass 3 m/min, forest 1 m/min).
2. Elliptical spread with wind speed `V`:
   - `Rhead = R0 * (1 + WIND_K * V)`
   - length-to-breadth `LB = 1 + LB_K * V`, eccentricity `e = sqrt(1 - 1 / LB^2)`
   - for angle `theta` between wind direction and edge direction: `R = Rhead * (1 - e) / (1 - e * cos(theta))`
3. Edge `u -> v` exists only if `v` has fuel (not water/road). Travel time `t = len / R`, using `R0` of `v`.
   A strip cell `v` blocks the fire only if it is finished in time: the fire enters it iff `t_v < stripTime[v]`.
4. `fireTime` = multi-source Dijkstra from all ignitions (time 0) with the binary heap.

The graph is directed (wind makes `u -> v` differ from `v -> u`). Do not store edges explicitly; compute neighbours from the index.

## Crew time (`crew.ts`)

`crewTime[i] = crew.delay + walkDist(crewBase, i) / crew.speed`, where `walkDist` is a Dijkstra/BFS distance over
accessible cells that are not water (8-neighbourhood, same edge lengths). Unreachable = `Infinity`.

Strip building (`CrewService.schedule`): **one crew builds all strips** (manual and auto), one cell takes
`CELL / crew.buildRate` min. Order = greedy nearest neighbour: start at the strip cell with the smallest `crewTime`,
then always the nearest unbuilt strip cell. Moving to an adjacent cell is part of building; a jump to a distant
cell costs straight-line distance / `crew.speed`. A cell's start is never earlier than its `crewTime`.
Result: `stripTime` per cell and `buildOrder`. Unreachable strip cells are never built.
Simplifications (state them in the write-up): one crew; greedy order; straight-line jumps between strip parts.

Simulation pipeline (Simulate and after an auto firebreak): `crewTime` -> `schedule` -> fire with `stripTime`.
Without a crew base no strip is built, so strips do not stop the fire.

## Auto firebreak (`mincut.ts`)

Vertex-capacitated min cut, solved by Dinic on typed arrays (CSR-like adjacency):

- Split each burnable cell `v` into `v_in -> v_out` with capacity:
  - `CELL` if cuttable: `zone == accessible`, `object == 0`, not an ignition, not `forbidden`, and
    `crewTime[v] + cellsAhead * CELL / buildRate < fireTime[v]`
    (`fireTime` from the current map with existing strips on their schedule, **without** new auto strips);
  - `INF` otherwise.
- Non-burnable cells (water, road, existing strips that hold the fire) are not in the graph: they are free
  barriers. Existing strips the fire burns through before they are finished are ordinary cells.
- For each 8-neighbour pair of burnable cells: `u_out -> v_in` with `INF`.
- **Protect what can be protected.** First BFS from the ignitions over burnable non-cuttable cells:
  every object cell it reaches is *unprotectable* (no finite cut exists for it). Unprotectable objects
  are left out of the sink; all other objects are protected.
- Super-source `S -> ignition_in` with `INF`; `object_out -> T` with `INF` for protectable object cells only.
- Max flow is then always finite. BFS from `S` in the residual graph; cut cells = `v_in` reachable and
  `v_out` not reachable. Set them as `strip = 1`, rerun the fire simulation, update results.
- **Check building time** (loop in `main.ts`, at most `MAX_FIREBREAK_ITERATIONS`): schedule old + new strips,
  rerun the fire with `stripTime`. If the fire enters any new strip cell (finished too late), plan again more
  cautiously: `cellsAhead = max(cellsAhead, cut length)` (start: 1) and mark the breached cells `forbidden`.
  Stop with "No firebreak found that the crew can finish before the fire" when a round makes no progress.
- Status message: strip length added, plus "Cannot protect object N, ..." for the unprotectable ones.
- Use the same 8-neighbourhood as the fire model so a diagonal gap can never leak.

## UI (MVP only)

- Tools: terrain brush (grass/forest/water/road), zone brush, object brush, strip brush, eraser,
  ignition point, crew base. Brush sizes: 1, 3, 7, 15.
- Strip brush refuses inaccessible cells.
- Editor undo: Ctrl+Z reverts the last stroke / click / auto firebreak (no redo).
- Wind: two range sliders (direction, speed). Crew speed, delay and build rate: number inputs
  (changing them resets the simulation, since strip finish times change).
- Buttons: Simulate, Find optimal firebreak, Clear strips, scenario selector.
- Saved maps (browser `localStorage`, `MapStore` in `io.ts`, same JSON format): "Save map" asks for a name
  (same name = replace after confirm); "Saved maps…" opens a dialog listing them with Load and Delete, plus "Delete all maps" (after confirm).
  Loading is undoable (map layers only; wind and crew come from the saved map).
- Timeline: play/pause + time slider; a cell is drawn burned when `fireTime <= t`. Timeline end =
  max(last fire arrival, last strip finish).
- Strip animation: a strip cell is drawn solid when `stripTime <= t`, light ("planned") before that, burned if
  the fire got there first. The crew is drawn at the strip cell it is building at `t`.
- Rendering: one pixel per cell in `ImageData`, scaled with `drawImage` and `imageSmoothingEnabled = false`.
  Overlays for inaccessible zone, strips, objects, ignitions, crew base, wind arrow.
- Results panel: per object "Protected" or "Fire arrives in N min"; burned area (ha); strip length (m);
  strip finish time (or length the crew cannot reach); length burned before it was finished.
- Objects = 8-connected groups of object cells, numbered 1..n in reading order (top-to-bottom, left-to-right
  by their first cell); the number is drawn on the map and used in results and messages.

## Out of scope (do not implement unless the user asks)

Hex/Voronoi grids, terrain elevation, ensembles/probabilities, isochrones/heatmaps, hover tooltips, redo,
saving/comparing plans, autosave, zoom/pan, help screens, language switch, spotting, web workers,
real geodata import, mobile layout.

## Save format (`io.ts`)

JSON: `{ version: 1, width, height, cell, wind, crew, crewBase, ignitions, terrain, zone, object, strip }`.
Layers are stored as strings, one digit per cell, row by row. Built-in scenarios use the same format and are
loaded with a normal `import` from `src/scenarios/`.
Scenarios: `mined-forest.json` ("Mined forest near a village", opens on start) and `river-road.json`
("River and road": the auto firebreak stitches the gap between a river and a road). They are listed in
`SCENARIOS` in `main.ts` and chosen with the "Load scenario…" selector (loading is undoable).

## Deploy

`npm run package` = `npm run build` + `firebreak-planner.zip` in the project root with the **contents** of `dist/`
(`index.html` at the zip root; needs the `zip` command). Upload it to itch.io as an HTML project,
"played in the browser", viewport 1280x800, fullscreen button on. Live page: https://gosha-xe1ox.itch.io/firebreak-planner. `public/test.js` is copied to `dist/` unchanged.

## Working style

- Work in small steps that leave the app runnable; the user commits after each step.
- Do not refactor or add features beyond the current task and this file's scope.
- When something conflicts with this file or the deadline, say so briefly and propose the simpler option.
