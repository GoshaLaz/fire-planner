import type { Crew, GridMap, Wind } from './grid.ts';

/**
 * Save format (also used by built-in scenarios). Layers: one digit per cell, row by row.
 * Формат збереження (його використовують і вбудовані сценарії). Шари: одна цифра на клітинку, рядок за рядком.
 */
export interface SavedMap {
  version: 1;
  width: number;
  height: number;
  cell: number;
  wind: Wind;
  crew: Crew;
  crewBase: number;
  ignitions: number[];
  terrain: string;
  zone: string;
  object: string;
  strip: string;
}

function layerToString(layer: Uint8Array): string {
  let s = '';
  for (let i = 0; i < layer.length; i++) s += layer[i];
  return s;
}

function stringToLayer(s: string, out: Uint8Array): void {
  if (s.length !== out.length) throw new Error('Layer size does not match the map.');
  for (let i = 0; i < out.length; i++) out[i] = s.charCodeAt(i) - 48;
}

/**
 * Converts the editable map (plus wind and crew) to the save format.
 * Перетворює карту (разом із вітром і бригадою) у формат збереження.
 */
export function serializeMap(grid: GridMap): SavedMap {
  return {
    version: 1,
    width: grid.width,
    height: grid.height,
    cell: grid.cell,
    wind: { ...grid.wind },
    crew: { ...grid.crew },
    crewBase: grid.crewBase,
    ignitions: grid.ignitions.slice(),
    terrain: layerToString(grid.terrain),
    zone: layerToString(grid.zone),
    object: layerToString(grid.object),
    strip: layerToString(grid.strip),
  };
}

/**
 * Loads saved data into `grid`. Throws if the data does not fit this map.
 * Завантажує збережені дані в `grid`. Кидає помилку, якщо дані не підходять до цієї карти.
 */
export function deserializeMap(data: SavedMap, grid: GridMap): void {
  if (data.version !== 1) throw new Error('Unknown map version.');
  if (data.width !== grid.width || data.height !== grid.height || data.cell !== grid.cell) {
    throw new Error(`Map size ${data.width}x${data.height} is not supported.`);
  }
  stringToLayer(data.terrain, grid.terrain);
  stringToLayer(data.zone, grid.zone);
  stringToLayer(data.object, grid.object);
  stringToLayer(data.strip, grid.strip);
  grid.ignitions = data.ignitions.slice();
  grid.crewBase = data.crewBase;
  grid.wind = { ...data.wind };
  grid.crew = { ...data.crew };
  grid.resetFire();
}

export interface StoredMap {
  name: string;
  /**
   * Unix time, ms.
   * Unix-час, мс.
   */
  savedAt: number;
  data: SavedMap;
}

const STORAGE_KEY = 'firebreak-planner.maps';

/**
 * Maps saved in the browser (localStorage), newest first.
 * Карти, збережені в браузері (localStorage), найновіші першими.
 */
export class MapStore {
  list(): StoredMap[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const maps = raw ? (JSON.parse(raw) as StoredMap[]) : [];
      return Array.isArray(maps) ? maps : [];
    } catch {
      return [];
    }
  }

  get(name: string): StoredMap | undefined {
    return this.list().find((m) => m.name === name);
  }

  /**
   * Saves under `name`, replacing a map with the same name. Throws if the browser storage is full.
   * Зберігає під назвою `name`, замінюючи карту з такою самою назвою. Кидає помилку, якщо сховище браузера заповнене.
   */
  save(name: string, data: SavedMap): void {
    const maps = this.list().filter((m) => m.name !== name);
    maps.unshift({ name, savedAt: Date.now(), data });
    this.write(maps);
  }

  remove(name: string): void {
    this.write(this.list().filter((m) => m.name !== name));
  }

  /**
   * Deletes every saved map.
   * Видаляє всі збережені карти.
   */
  clear(): void {
    localStorage.removeItem(STORAGE_KEY);
  }

  private write(maps: StoredMap[]): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(maps));
    } catch {
      throw new Error('Browser storage is full: delete some saved maps.');
    }
  }
}
