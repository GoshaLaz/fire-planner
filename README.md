# Firebreak planner

A browser tool for planning **firebreaks** (mineralized strips) when firefighters cannot reach the fire:
mined forests, radiation zones, swamps, areas without roads. It simulates how a wildfire spreads over a map,
then finds the **shortest firebreak that separates the fire from protected objects**. It uses a minimum cut on
a graph and plans only where a crew is allowed to work and can finish the strip before the fire arrives.

School research project for the GENIUS Olympiad.

**Try it online:** <https://gosha-xe1ox.itch.io/firebreak-planner>. It runs in the browser; nothing to install.

Українська версія: [README.uk.md](README.uk.md).

## The problem

Often a fire cannot be fought where it burns. People and machinery cannot get there because of mines,
radioactive contamination, swamps, steep slopes or missing roads, or because a crew would not arrive in time.
The fire then has to be stopped with firebreaks where crews *can* work, and in time. Today that decision is
mostly made by intuition. The most pressing example is mined forests in Ukraine, but the problem is universal.

This project turns the question "where do we cut a firebreak if we cannot reach the fire?" into a graph
problem that can be solved exactly, and shows the answer on a map.

## Running on itch.io

Open <https://gosha-xe1ox.itch.io/firebreak-planner> in desktop Chrome or Firefox and press **Run game** if the page shows it.
Use the **fullscreen button** under the app for the best view (the app is laid out for 1280 × 800).
Maps you save there stay in your own browser.

## Running the project locally

Requirements: **Node.js 20.19+ or 22.12+** (developed with Node 24) and npm. No runtime dependencies: the app
is plain TypeScript, HTML, CSS and Canvas 2D.

```bash
npm install          # once: installs the dev tools (Vite, TypeScript)
npm run dev          # development server with hot reload, open the printed URL (usually http://localhost:5173)
```

Other commands:

```bash
npx tsc --noEmit     # type-check only
npm run build        # type-check + production build into dist/
npm run preview      # serve the production build from dist/ (usually http://localhost:4173)
npm run package      # build + firebreak-planner.zip with the contents of dist/ (needs the `zip` command)
```

The built site is fully static: no server, no network calls, no accounts. It works in desktop Chrome and Firefox.

### Publishing on itch.io

1. `npm run package` creates `firebreak-planner.zip` (with `index.html` at the root of the archive).
2. On itch.io: *Create new project* → *Kind of project*: **HTML** → upload the zip → tick
   **"This file will be played in the browser"**.
3. Embed options: viewport **1280 × 800**, **fullscreen button** on.

`vite.config.ts` uses `base: './'` (relative paths), which itch.io needs.

## How to use

1. **Pick a map.** The app opens with the built-in scenario *Mined forest near a village*. *Load scenario…*
   also offers *River and road*. You can also draw your own map.
2. **Edit the map** with the left toolbar:
   - **Terrain:** grass, forest, water, road. Water and road do not burn.
   - **Zone:** *No access* (fire burns there, but no work is allowed: mines, contamination) and *Access*.
   - **Object:** protected objects (villages, farms). Touching object cells form one object. Objects are
     numbered on the map.
   - **Strip:** draw a firebreak by hand (only in accessible cells).
   - **Eraser:** clears the cell.
   - **Ignition:** where the fire starts (double-click an ignition to remove it).
   - **Crew base:** where the crew starts.
   - **Brush size:** 1, 3, 7 or 15 cells. **Ctrl+Z** undoes the last action.
3. **Set the conditions** on the right panel: wind direction and speed; crew walking speed, departure delay
   and build rate (metres of strip per minute).
4. **Simulate** shows where the fire goes and when. **Play** or drag the timeline to watch the fire spread
   and the crew building the strips.
5. **Find optimal firebreak** adds the shortest strip the crew can finish in time. The *Results* panel shows,
   for every object, whether it is protected or when the fire arrives. It also shows the burned area, strip
   length and when the strip is finished.
6. **Save map** / **Saved maps…** keep your maps in the browser (`localStorage`). *Clear map* starts from an
   empty map.

## How it works

The map is a grid of 200 × 200 cells, each 10 m × 10 m (a 2 × 2 km area). Every cell has 8 neighbours.
A step costs 10 m to a side neighbour and 10·√2 m to a diagonal one.

### 1. Fire spread (`src/fire.ts`)

- Each terrain has a base rate of spread `R0`: grass 3 m/min, forest 1 m/min, water and road 0 (no fuel).
- Wind stretches the fire into an ellipse. For wind speed `V` (m/s):
  - head rate `Rhead = R0 · (1 + 0.3·V)`;
  - length-to-breadth ratio `LB = 1 + 0.2·V`;
  - eccentricity `e = √(1 − 1/LB²)`;
  - rate in a direction at angle `θ` to the wind: `R = Rhead · (1 − e) / (1 − e·cos θ)`.
- Moving from cell `u` into cell `v` takes `length / R`. `R0` is taken from `v`, the cell being entered.
- **Fire arrival time** in every cell is found with a **multi-source Dijkstra** from all ignitions, using
  a binary heap (`src/heap.ts`). The graph is directed (with wind, `u → v` differs from `v → u`) and is
  never stored: neighbours are computed from the cell index.
- A firebreak cell stops the fire **only if the crew has finished it before the fire arrives**.

### 2. Crew (`src/crew.ts`)

- **Arrival time:** `crewTime[i] = delay + walkingDistance(base, i) / speed`. The walking distance comes from
  Dijkstra over accessible cells that are not water.
- **Building schedule:** one crew builds all strips. Each cell takes `10 m / buildRate` minutes. The crew starts
  at the strip cell it reaches first, then always moves to the nearest unbuilt strip cell (greedy nearest
  neighbour). A jump to a distant part of the strip costs the straight-line distance / walking speed.
- The simulation pipeline is: crew arrival → building schedule → fire spread with the finish times of the strips.

### 3. Optimal firebreak (`src/mincut.ts`)

Finding the shortest firebreak is a **minimum vertex cut** between the fire and the objects. It is solved as
a max-flow problem with **Dinic's algorithm** on typed arrays:

- Every cell that can burn is split into `v_in → v_out`. The capacity is **10** (the cost of cutting that cell)
  if the crew may cut it, otherwise **∞**. A cell may be cut if it is accessible, is not an object or an
  ignition, and the crew can arrive and build it before the fire gets there.
- Neighbouring cells are joined by `u_out → v_in` with capacity ∞. These are the same 8-neighbour moves the
  fire can make, so a diagonal gap can never leak.
- A super-source feeds the ignitions; protected object cells drain into a super-sink.
- Water, roads and existing strips that hold are not in the graph: they are free natural barriers. The cut
  therefore "stitches" a strip between a river and a road instead of surrounding the whole object.
- After the max flow, the cut cells are those whose `in` node is reachable from the source in the residual
  graph but whose `out` node is not. By the max-flow/min-cut theorem this is the shortest firebreak possible
  under these rules.
- **Protect what can be protected:** an object the fire can reach through cells nobody can cut is reported as
  impossible to protect. It is left out, and the other objects are still protected.
- **Building-time check** (`planFirebreak` in `src/main.ts`): the plan is simulated with the real building
  schedule. If the fire breaks through a part of the strip before it is finished, the plan is repeated more
  cautiously (cells must leave time to build the whole strip; breached cells are excluded), up to 10 times.

Each recompute takes under about 1 second on a 200 × 200 map.

## Code structure

```
index.html            page layout: toolbar, map canvas, timeline, parameters and results
public/test.js        small console script, copied to the build unchanged
src/main.ts           start-up and wiring of the UI to the logic; firebreak planning loop
src/config.ts         all tunable constants (rates of spread, wind factors, crew defaults)
src/grid.ts           GridMap: map size and cell layers (typed arrays), object numbering, results
src/editor.ts         Editor: brushes, ignitions, crew base, pointer input, undo
src/fire.ts           FireService: elliptical spread model + multi-source Dijkstra
src/heap.ts           MinHeap: binary min-heap (priority queue) on typed arrays
src/crew.ts           CrewService: crew arrival time and strip building schedule
src/mincut.ts         MinCutService: Dinic max flow / min vertex cut
src/render.ts         Renderer: drawing the map, fire, strips, crew and overlays on the canvas
src/timeline.ts       Timeline: play/pause and the time slider
src/io.ts             JSON save format, saved maps in localStorage
src/scenarios/*.json  built-in scenarios
src/style.css         page styles
docs/                 project concept and feature list (Ukrainian)
```

The design is simple object-oriented code:

- **State classes** hold data or control the UI: `GridMap`, `Editor`, `Renderer`, `Timeline`.
- **Service classes** do the computations from explicit inputs: `FireService`, `CrewService`, `MinCutService`,
  `MinHeap`. They have no DOM code, so they can be tested on their own.
- Map layers are typed arrays (`Uint8Array`, `Float32Array`) indexed by `i = y · width + x`, not arrays of
  objects. This keeps a 40 000-cell map fast.

Every code comment is in English, with a Ukrainian translation directly below it.

### Map format

Saved maps and built-in scenarios use the same JSON:

```json
{ "version": 1, "width": 200, "height": 200, "cell": 10,
  "wind": { "dirDeg": 90, "speed": 4 },
  "crew": { "speed": 50, "delay": 30, "buildRate": 10 },
  "crewBase": 36169, "ignitions": [19055, 24062],
  "terrain": "1111…", "zone": "0011…", "object": "0000…", "strip": "0000…" }
```

Layers are strings with one digit per cell, row by row.

- **Terrain:** 0 grass, 1 forest, 2 water, 3 road.
- **Zone:** 0 accessible, 1 no access.
- **Object and strip:** 0 or 1.
- **Wind direction** is where the wind blows **towards**, in degrees: 0 = north (up), clockwise.
- **Units:** metres, minutes and m/s.

## Simplifications and limitations

- Flat terrain: no slope or elevation. Fuel is only grass or forest, with fixed rates of spread.
- Constant wind during the whole fire. No spotting (sparks jumping over a firebreak).
- A strip is one cell (10 m) wide and stops the fire completely once finished.
- One crew; a greedy building order; straight-line moves between separate parts of the strip.
- The result is deterministic (no probabilities or ensembles).
- Desktop browsers only; fixed 200 × 200 map without zoom.

The model is meant to compare plans and show the idea, not to predict a real fire precisely.
