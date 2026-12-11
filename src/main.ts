import './style.css';
import { MAX_FIREBREAK_ITERATIONS, WIND_SPEED_MAX } from './config.ts';
import { CrewService } from './crew.ts';
import { Editor, isTool } from './editor.ts';
import { FireService } from './fire.ts';
import { GridMap, NO_CELL } from './grid.ts';
import { MapStore, deserializeMap, serializeMap, type SavedMap } from './io.ts';
import minedForest from './scenarios/mined-forest.json';
import riverRoad from './scenarios/river-road.json';
import { MinCutService } from './mincut.ts';
import { Renderer } from './render.ts';
import { Timeline, formatMinutes } from './timeline.ts';

/**
 * Built-in scenarios (same format as saved maps); the first one opens on start.
 * Вбудовані сценарії (той самий формат, що й у збережених карт); перший відкривається при старті.
 */
const SCENARIOS: { name: string; data: SavedMap }[] = [
  { name: 'Mined forest near a village', data: minedForest as SavedMap },
  { name: 'River and road', data: riverRoad as SavedMap },
];

function $<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`${selector} not found`);
  return el;
}

const canvas = $<HTMLCanvasElement>('#map');
const grid = new GridMap();
deserializeMap(SCENARIOS[0].data, grid);
const renderer = new Renderer(canvas, grid);
const editor: Editor = new Editor(canvas, grid, () => redraw());
const timeline: Timeline = new Timeline(
  $<HTMLButtonElement>('#play'),
  $<HTMLInputElement>('#time'),
  $<HTMLOutputElement>('#time-value'),
  () => redraw(),
);
const simStatus = $<HTMLParagraphElement>('#sim-status');
const stripLength = $<HTMLOutputElement>('#strip-length');
const objectResults = $<HTMLUListElement>('#object-results');
const burnedArea = $<HTMLOutputElement>('#burned-area');

/**
 * Fills the results panel from the current simulation (or clears it if there is none).
 * Заповнює панель результатів з поточної симуляції (або очищає її, якщо симуляції немає).
 */
function updateResults(): void {
  objectResults.replaceChildren();
  if (!grid.simulated) {
    objectResults.append(resultRow('No simulation yet', '', 'none'));
    burnedArea.textContent = '—';
    return;
  }
  const { objectArrival, burnedHa } = grid.fireResults();
  if (objectArrival.length === 0) objectResults.append(resultRow('No protected objects', '', 'none'));
  objectArrival.forEach((t, k) => {
    objectResults.append(
      t === Infinity
        ? resultRow(`Object ${k + 1}`, 'Protected', 'safe')
        : resultRow(`Object ${k + 1}`, `Fire arrives in ${formatMinutes(t)}`, 'hit'),
    );
  });
  burnedArea.textContent = `${burnedHa.toFixed(2)} ha`;

  // Strip building: when the crew finishes, and how much the fire burned through before it was finished.
  // Прокладання смуги: коли бригада закінчує і скільки вогонь пропалив до того, як смугу добудовано.
  let finished = 0;
  let unbuilt = 0;
  let breached = 0;
  for (let i = 0; i < grid.size; i++) {
    if (!grid.strip[i]) continue;
    const t = grid.stripTime[i];
    if (t === Infinity) unbuilt++;
    else finished = Math.max(finished, t);
    if (grid.fireTime[i] !== Infinity) breached++;
  }
  if (grid.stripLength() > 0) {
    objectResults.append(
      unbuilt > 0
        ? resultRow('Strip', `${unbuilt * grid.cell} m unreachable`, 'hit')
        : resultRow('Strip finished', formatMinutes(finished), 'none'),
    );
    if (breached > 0) objectResults.append(resultRow('Burned before finished', `${breached * grid.cell} m`, 'hit'));
  }
}

function resultRow(name: string, value: string, kind: 'safe' | 'hit' | 'none'): HTMLLIElement {
  const li = document.createElement('li');
  li.className = kind;
  const a = document.createElement('span');
  a.textContent = name;
  const b = document.createElement('span');
  b.textContent = value;
  li.append(a, b);
  return li;
}

function redraw(): void {
  // An edit dropped the simulation: switch the timeline off.
  // Редагування скинуло симуляцію: вимикаємо таймлайн.
  if (!grid.simulated && timeline.loaded) {
    timeline.reset();
    simStatus.textContent = '';
    updateResults();
  }
  stripLength.textContent = `${grid.stripLength()} m`;
  renderer.time = timeline.time;
  renderer.draw(editor.brushOutline());
}

// Tool and brush size radio buttons.
// Перемикачі інструментів і розміру пензля.
document.querySelectorAll<HTMLInputElement>('input[name="tool"]').forEach((input) => {
  input.checked = input.value === editor.tool;
  input.addEventListener('change', () => {
    if (isTool(input.value)) editor.tool = input.value;
    redraw();
  });
});
document.querySelectorAll<HTMLInputElement>('input[name="brush"]').forEach((input) => {
  input.checked = Number(input.value) === editor.brushSize;
  input.addEventListener('change', () => {
    editor.brushSize = Number(input.value);
    redraw();
  });
});

$<HTMLButtonElement>('#clear-strips').addEventListener('click', () => editor.clearStrips());
$<HTMLButtonElement>('#clear-map').addEventListener('click', () => editor.edit(() => grid.clear()));

// Wind sliders.
// Повзунки вітру.
const windDir = $<HTMLInputElement>('#wind-dir');
const windSpeed = $<HTMLInputElement>('#wind-speed');
const windDirValue = $<HTMLOutputElement>('#wind-dir-value');
const windSpeedValue = $<HTMLOutputElement>('#wind-speed-value');
windSpeed.max = String(WIND_SPEED_MAX);

function updateWind(): void {
  grid.wind.dirDeg = Number(windDir.value);
  grid.wind.speed = Number(windSpeed.value);
  windDirValue.textContent = `${grid.wind.dirDeg}°`;
  windSpeedValue.textContent = `${grid.wind.speed} m/s`;
  grid.resetFire();
  redraw();
}
windDir.addEventListener('input', updateWind);
windSpeed.addEventListener('input', updateWind);

// Fire simulation.
// Симуляція вогню.
const fire = new FireService();
const crew = new CrewService();
const minCut = new MinCutService();
const crewTime = new Float32Array(grid.size);

/**
 * Runs crew schedule + fire model on the current map and shows it on the timeline.
 * Запускає графік бригади + модель вогню на поточній карті й показує результат на таймлайні.
 */
function runFire(): void {
  crew.run(grid, crewTime);
  grid.buildOrder = crew.schedule(grid, crewTime, grid.stripTime);
  fire.run(grid, grid.fireTime); // uses grid.stripTime: strips stop fire only once built
  // використовує grid.stripTime: смуги зупиняють вогонь лише після будівництва
  grid.simulated = true;
  let end = 0;
  for (const t of grid.fireTime) if (t !== Infinity && t > end) end = t;
  for (const i of grid.buildOrder) end = Math.max(end, grid.stripTime[i]);
  updateResults();
  timeline.load(end); // redraws
  // перемальовує
}

function simulate(): void {
  if (grid.ignitions.length === 0) {
    simStatus.textContent = 'Place at least one ignition point.';
    return;
  }
  const start = performance.now();
  runFire();
  let text = `Simulated in ${(performance.now() - start).toFixed(0)} ms.`;
  if (grid.crewBase === NO_CELL && grid.stripLength() > 0) text += ' No crew base: strips are not built.';
  simStatus.textContent = text;
}
$<HTMLButtonElement>('#simulate').addEventListener('click', simulate);

// Auto firebreak.
// Автоматична смуга.

/**
 * Cheapest firebreak the crew can finish in time, or null if re-planning did not converge.
 * Найдешевша смуга, яку бригада встигне добудувати, або null, якщо перепланування не зійшлося.
 */
function planFirebreak(): { cut: number[]; unprotectable: number[] } | null {
  const size = grid.size;
  crew.run(grid, crewTime);

  // The map as it is now: existing strips are built on schedule, the fire may break through unfinished ones.
  // Карта як є зараз: наявні смуги будуються за графіком, вогонь може прорватися крізь недобудовані.
  const stripTime = new Float32Array(size);
  const baseFire = new Float32Array(size);
  crew.schedule(grid, crewTime, stripTime);
  fire.run({ ...fireInput(grid.strip), stripTime }, baseFire);
  // Only strips that actually hold are free barriers for the cut.
  // Лише смуги, які справді втримують вогонь, є безкоштовними бар'єрами для розрізу.
  const barrier = new Uint8Array(size);
  for (let i = 0; i < size; i++) barrier[i] = grid.strip[i] && baseFire[i] === Infinity ? 1 : 0;

  const forbidden = new Uint8Array(size);
  const testStrip = new Uint8Array(size);
  const testFire = new Float32Array(size);
  const cellBuildTime = grid.cell / grid.crew.buildRate;
  // A cell is cuttable only if the crew can arrive and build `cellsAhead` cells there before the fire.
  // Start optimistic (1 cell); after a failed plan of K cells require time for all K of them.
  // Клітинку можна різати, лише якщо бригада встигне прийти й побудувати там `cellsAhead` клітинок до вогню.
  // Починаємо оптимістично (1 клітинка); після невдалого плану з K клітинок вимагаємо часу на всі K.
  let cellsAhead = 1;
  for (let iter = 0; iter < MAX_FIREBREAK_ITERATIONS; iter++) {
    const result = minCut.run({
      width: grid.width,
      height: grid.height,
      cell: grid.cell,
      terrain: grid.terrain,
      zone: grid.zone,
      object: grid.object,
      strip: barrier,
      ignitions: grid.ignitions,
      fireTime: baseFire,
      crewTime,
      buildTime: cellsAhead * cellBuildTime,
      forbidden,
    });
    // Check the plan with real building times: all strips (old + new) on one crew schedule.
    // Перевіряємо план із реальним часом будівництва: усі смуги (старі + нові) в одному графіку бригади.
    testStrip.set(grid.strip);
    for (const i of result.cut) testStrip[i] = 1;
    crew.schedule({ ...grid, strip: testStrip }, crewTime, stripTime);
    fire.run({ ...fireInput(testStrip), stripTime }, testFire);
    const breached = result.cut.filter((i) => testFire[i] !== Infinity);
    if (breached.length === 0) return result;

    // The fire got through. Plan again, more cautiously.
    // Вогонь прорвався. Плануємо ще раз, обережніше.
    let progress = false;
    if (result.cut.length > cellsAhead) {
      cellsAhead = result.cut.length;
      progress = true;
    }
    for (const i of breached) {
      if (!forbidden[i]) progress = true;
      forbidden[i] = 1;
    }
    if (!progress) break;
  }
  return null;
}

function fireInput(strip: Uint8Array) {
  const { width, height, cell, terrain, ignitions, wind } = grid;
  return { width, height, cell, terrain, strip, ignitions, wind };
}

function findFirebreak(): void {
  if (grid.ignitions.length === 0) {
    simStatus.textContent = 'Place at least one ignition point.';
    return;
  }
  if (grid.crewBase === NO_CELL) {
    simStatus.textContent = 'Place the crew base.';
    return;
  }
  const { label, count } = grid.objectLabels();
  if (count === 0) {
    simStatus.textContent = 'Place at least one protected object.';
    return;
  }

  const start = performance.now();
  const result = planFirebreak();
  const ms = (performance.now() - start).toFixed(0);
  if (!result) {
    runFire();
    simStatus.textContent =
      `No firebreak found that the crew can finish before the fire (${ms} ms). ` +
      'Try a faster crew, a shorter delay or a closer crew base.';
    return;
  }

  const lost = [...new Set(result.unprotectable.map((i) => label[i]))].sort((a, b) => a - b);
  if (result.cut.length > 0) {
    editor.edit(() => {
      for (const i of result.cut) grid.strip[i] = 1;
    });
  }
  runFire();

  const parts: string[] = [];
  if (result.cut.length > 0) parts.push(`Firebreak added: ${result.cut.length * grid.cell} m (found in ${ms} ms).`);
  if (lost.length > 0) {
    parts.push(
      `Cannot protect object ${lost.join(', ')}: the fire reaches it through cells ` +
        `the crew cannot cut in time (inaccessible, or the strip cannot be finished before the fire).`,
    );
  }
  if (result.cut.length === 0 && lost.length === 0) parts.push('All objects are already protected.');
  else if (result.cut.length === 0 && lost.length < count) parts.push('The other objects are already protected.');
  simStatus.textContent = parts.join(' ');
}
$<HTMLButtonElement>('#optimize').addEventListener('click', findFirebreak);

// Crew parameters: they change when strips are finished, so the simulation becomes stale.
// Параметри бригади: від них залежить, коли добудовано смуги, тож симуляція застаріває.
type CrewKey = 'speed' | 'delay' | 'buildRate';
const crewInputs: [HTMLInputElement, CrewKey][] = [];

function bindCrewInput(id: string, key: CrewKey, min: number): void {
  const input = $<HTMLInputElement>(id);
  crewInputs.push([input, key]);
  input.addEventListener('change', () => {
    const v = Number(input.value);
    if (input.value !== '' && Number.isFinite(v) && v >= min) {
      grid.crew[key] = v;
      grid.resetFire();
      redraw();
    }
    input.value = String(grid.crew[key]);
  });
}
bindCrewInput('#crew-speed', 'speed', 1);
bindCrewInput('#crew-delay', 'delay', 0);
bindCrewInput('#crew-build', 'buildRate', 1);

/**
 * Shows the map's wind and crew parameters in the inputs.
 * Показує в полях вітер і параметри бригади з карти.
 */
function syncParamInputs(): void {
  windDir.value = String(grid.wind.dirDeg);
  windSpeed.value = String(grid.wind.speed);
  windDirValue.textContent = `${grid.wind.dirDeg}°`;
  windSpeedValue.textContent = `${grid.wind.speed} m/s`;
  for (const [input, key] of crewInputs) input.value = String(grid.crew[key]);
}

// Saved maps (browser storage).
// Збережені карти (сховище браузера).
const mapStore = new MapStore();
const mapsDialog = $<HTMLDialogElement>('#maps-dialog');
const mapsList = $<HTMLUListElement>('#maps-list');
const mapsEmpty = $<HTMLParagraphElement>('#maps-empty');
const mapsStatus = $<HTMLParagraphElement>('#maps-status');

function saveMap(): void {
  const name = prompt('Map name:', `Map ${mapStore.list().length + 1}`)?.trim();
  if (!name) return;
  if (mapStore.get(name) && !confirm(`Replace the saved map "${name}"?`)) return;
  try {
    mapStore.save(name, serializeMap(grid));
    simStatus.textContent = `Map "${name}" saved.`;
  } catch (e) {
    simStatus.textContent = (e as Error).message;
  }
}

/**
 * Replaces the map (plus wind and crew) with `data` as one undoable edit. Returns an error message or null.
 * Замінює карту (разом із вітром і бригадою) на `data` однією дією, яку можна скасувати. Повертає текст помилки або null.
 */
function applyMap(data: SavedMap): string | null {
  // Read into a scratch map first, so broken data never leaves the editor half-changed.
  // Спочатку читаємо в тимчасову карту, щоб пошкоджені дані не залишили редактор наполовину зміненим.
  const loaded = new GridMap();
  try {
    deserializeMap(data, loaded);
  } catch (e) {
    return (e as Error).message;
  }
  grid.wind = loaded.wind;
  grid.crew = loaded.crew;
  editor.edit(() => grid.restore(loaded.snapshot())); // undoable; redraws
  // можна скасувати; перемальовує
  syncParamInputs();
  return null;
}

function loadMap(name: string): void {
  const stored = mapStore.get(name);
  if (!stored) return;
  const error = applyMap(stored.data);
  if (error) {
    mapsStatus.textContent = `Cannot load "${name}": ${error}`;
    return;
  }
  mapsDialog.close();
  simStatus.textContent = `Map "${name}" loaded.`;
}

function renderMapsList(): void {
  const maps = mapStore.list();
  mapsList.replaceChildren();
  mapsEmpty.hidden = maps.length > 0;
  for (const m of maps) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = m.name;
    name.title = m.name;
    const date = document.createElement('span');
    date.className = 'date';
    date.textContent = new Date(m.savedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
    const load = document.createElement('button');
    load.className = 'small';
    load.type = 'button';
    load.textContent = 'Load';
    load.addEventListener('click', () => loadMap(m.name));
    const del = document.createElement('button');
    del.className = 'small';
    del.type = 'button';
    del.textContent = 'Delete';
    del.addEventListener('click', () => {
      if (!confirm(`Delete the saved map "${m.name}"?`)) return;
      mapStore.remove(m.name);
      renderMapsList();
    });
    li.append(name, date, load, del);
    mapsList.append(li);
  }
  deleteAllMaps.disabled = maps.length === 0;
}

const deleteAllMaps = $<HTMLButtonElement>('#delete-all-maps');
deleteAllMaps.addEventListener('click', () => {
  const n = mapStore.list().length;
  if (!confirm(`Delete all ${n} saved maps? This cannot be undone.`)) return;
  mapStore.clear();
  renderMapsList();
  mapsStatus.textContent = 'All saved maps deleted.';
});

// Built-in scenario selector: loads the chosen scenario, then shows the placeholder again.
// Вибір вбудованого сценарію: завантажує вибраний сценарій і знову показує підказку.
const scenarioSelect = $<HTMLSelectElement>('#scenario');
SCENARIOS.forEach((sc, k) => scenarioSelect.add(new Option(sc.name, String(k))));
scenarioSelect.addEventListener('change', () => {
  const sc = SCENARIOS[Number(scenarioSelect.value)];
  scenarioSelect.value = '';
  if (!sc) return;
  const error = applyMap(sc.data);
  simStatus.textContent = error ? `Cannot load "${sc.name}": ${error}` : `Scenario "${sc.name}" loaded.`;
});

$<HTMLButtonElement>('#save-map').addEventListener('click', saveMap);
$<HTMLButtonElement>('#open-maps').addEventListener('click', () => {
  mapsStatus.textContent = '';
  renderMapsList();
  mapsDialog.showModal();
});

syncParamInputs();
updateResults();
updateWind();
