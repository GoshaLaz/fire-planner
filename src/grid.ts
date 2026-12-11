import { CELL, DEFAULT_CREW, DEFAULT_WIND, GRID_H, GRID_W, Terrain, Zone } from './config.ts';

export interface Wind {
  /**
   * Direction the wind blows towards, degrees, 0 = north, clockwise.
   * Напрямок, куди дме вітер, у градусах, 0 = північ, за годинниковою стрілкою.
   */
  dirDeg: number;
  /**
   * m/s
   * м/с
   */
  speed: number;
}

export interface Crew {
  /**
   * Walking speed, m/min.
   * Швидкість ходьби, м/хв.
   */
  speed: number;
  /**
   * Departure delay, min.
   * Затримка виїзду, хв.
   */
  delay: number;
  /**
   * Strip building rate, m of strip per min.
   * Темп прокладання смуги, м смуги за хв.
   */
  buildRate: number;
}

/**
 * Marker for "no cell" (e.g. crew base not placed).
 * Позначка «немає клітинки» (наприклад, базу бригади не поставлено).
 */
export const NO_CELL = -1;

/**
 * Editable map state saved for undo.
 * Стан карти, який можна редагувати; зберігається для скасування (undo).
 */
export interface MapSnapshot {
  terrain: Uint8Array;
  zone: Uint8Array;
  object: Uint8Array;
  strip: Uint8Array;
  ignitions: number[];
  crewBase: number;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * 8-neighbourhood offsets and edge lengths (in cells; multiply by `cell` for metres).
 * Зсуви 8-сусідства і довжини ребер (у клітинках; помножте на `cell`, щоб отримати метри).
 */
export const NEIGHBOUR_DX = Int8Array.of(1, 1, 0, -1, -1, -1, 0, 1);
export const NEIGHBOUR_DY = Int8Array.of(0, 1, 1, 1, 0, -1, -1, -1);
export const NEIGHBOUR_LEN = Float64Array.of(
  1,
  Math.SQRT2,
  1,
  Math.SQRT2,
  1,
  Math.SQRT2,
  1,
  Math.SQRT2,
);

/**
 * Map data: a W x H grid of square cells, every layer is a typed array indexed by `y * W + x`.
 * Дані карти: сітка W x H квадратних клітинок, кожен шар — типізований масив з індексом `y * W + x`.
 */
export class GridMap {
  readonly width: number;
  readonly height: number;
  /**
   * Cell side in metres.
   * Сторона клітинки в метрах.
   */
  readonly cell: number;
  /**
   * Number of cells (`width * height`).
   * Кількість клітинок (`width * height`).
   */
  readonly size: number;

  /**
   * Terrain type per cell, see `Terrain`.
   * Тип місцевості кожної клітинки, див. `Terrain`.
   */
  readonly terrain: Uint8Array;
  /**
   * Accessibility per cell, see `Zone`.
   * Доступність кожної клітинки, див. `Zone`.
   */
  readonly zone: Uint8Array;
  /**
   * 1 = protected object cell (burnable, never cuttable).
   * 1 = клітинка захищеного об'єкта (горить, різати не можна).
   */
  readonly object: Uint8Array;
  /**
   * 1 = firebreak (never burns).
   * 1 = мінералізована смуга (не горить).
   */
  readonly strip: Uint8Array;
  /**
   * Fire arrival time in minutes, `Infinity` = never burns.
   * Час приходу вогню в хвилинах, `Infinity` = ніколи не горить.
   */
  readonly fireTime: Float32Array;
  /**
   * Time a strip cell is finished by the crew, min; `Infinity` = never (or not a strip / not simulated).
   * Час, коли бригада добудовує клітинку смуги, хв; `Infinity` = ніколи (або це не смуга / симуляції не було).
   */
  readonly stripTime: Float32Array;
  /**
   * Strip cells in the order the crew builds them (from the last simulation).
   * Клітинки смуги в порядку, в якому їх будує бригада (з останньої симуляції).
   */
  buildOrder: number[] = [];

  wind: Wind = { ...DEFAULT_WIND };
  crew: Crew = { ...DEFAULT_CREW };
  /**
   * Ignition cell indices.
   * Індекси клітинок займання.
   */
  ignitions: number[] = [];
  /**
   * Crew base cell index or `NO_CELL`.
   * Індекс клітинки бази бригади або `NO_CELL`.
   */
  crewBase = NO_CELL;
  /**
   * True when `fireTime` holds a simulation of the current map.
   * True, коли `fireTime` містить симуляцію поточної карти.
   */
  simulated = false;

  constructor(width = GRID_W, height = GRID_H, cell = CELL) {
    this.width = width;
    this.height = height;
    this.cell = cell;
    this.size = width * height;
    this.terrain = new Uint8Array(this.size);
    this.zone = new Uint8Array(this.size);
    this.object = new Uint8Array(this.size);
    this.strip = new Uint8Array(this.size);
    this.fireTime = new Float32Array(this.size).fill(Infinity);
    this.stripTime = new Float32Array(this.size).fill(Infinity);
  }

  index(x: number, y: number): number {
    return y * this.width + x;
  }

  xOf(i: number): number {
    return i % this.width;
  }

  yOf(i: number): number {
    return Math.floor(i / this.width);
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  /**
   * Fire can enter the cell: not water, not road, not a firebreak.
   * Вогонь може зайти в клітинку: не вода, не дорога, не смуга.
   */
  isBurnable(i: number): boolean {
    const t = this.terrain[i];
    return t !== Terrain.Water && t !== Terrain.Road && this.strip[i] === 0;
  }

  isAccessible(i: number): boolean {
    return this.zone[i] === Zone.Accessible;
  }

  /**
   * Sets `layer` to `value` in the rectangle [x0, x0 + w) x [y0, y0 + h), clipped to the grid.
   * Записує `value` у шар `layer` у прямокутнику [x0, x0 + w) x [y0, y0 + h), обрізаному межами сітки.
   */
  fillRect(layer: Uint8Array, x0: number, y0: number, w: number, h: number, value: number): void {
    const xa = Math.max(0, x0);
    const ya = Math.max(0, y0);
    const xb = Math.min(this.width, x0 + w);
    const yb = Math.min(this.height, y0 + h);
    for (let y = ya; y < yb; y++) {
      layer.fill(value, y * this.width + xa, y * this.width + xb);
    }
  }

  /**
   * Splits object cells into separate objects (8-connected groups), numbered 1..count in reading order.
   * `label[i]` = object number of cell `i`, 0 = not an object.
   * Ділить клітинки об'єктів на окремі об'єкти (8-зв'язні групи), пронумеровані 1..count у порядку читання.
   * `label[i]` = номер об'єкта клітинки `i`, 0 = не об'єкт.
   */
  objectLabels(): { label: Int32Array; count: number } {
    const label = new Int32Array(this.size);
    const queue = new Int32Array(this.size);
    let count = 0;
    for (let start = 0; start < this.size; start++) {
      if (!this.object[start] || label[start]) continue;
      count++;
      label[start] = count;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      while (head < tail) {
        const u = queue[head++];
        const ux = this.xOf(u);
        const uy = this.yOf(u);
        for (let k = 0; k < 8; k++) {
          const vx = ux + NEIGHBOUR_DX[k];
          const vy = uy + NEIGHBOUR_DY[k];
          if (!this.inBounds(vx, vy)) continue;
          const v = this.index(vx, vy);
          if (this.object[v] && !label[v]) {
            label[v] = count;
            queue[tail++] = v;
          }
        }
      }
    }
    return { label, count };
  }

  /**
   * Results of the current simulation: fire arrival time at each object (min, `Infinity` = protected),
   * indexed by object number - 1, and burned area in hectares.
   * Результати поточної симуляції: час приходу вогню до кожного об'єкта (хв, `Infinity` = захищений),
   * з індексом «номер об'єкта - 1», і площа згорілого в гектарах.
   */
  fireResults(): { objectArrival: number[]; burnedHa: number } {
    const { label, count } = this.objectLabels();
    const objectArrival = new Array<number>(count).fill(Infinity);
    let burned = 0;
    for (let i = 0; i < this.size; i++) {
      const t = this.fireTime[i];
      if (t === Infinity) continue;
      burned++;
      const k = label[i];
      if (k && t < objectArrival[k - 1]) objectArrival[k - 1] = t;
    }
    return { objectArrival, burnedHa: (burned * this.cell * this.cell) / 10_000 };
  }

  /**
   * Total firebreak length, m: number of strip cells x cell side.
   * Загальна довжина смуги, м: кількість клітинок смуги x сторона клітинки.
   */
  stripLength(): number {
    let n = 0;
    for (let i = 0; i < this.size; i++) n += this.strip[i];
    return n * this.cell;
  }

  /**
   * Forgets the simulated fire (the map changed, results are stale).
   * Забуває симуляцію вогню (карта змінилася, результати застаріли).
   */
  resetFire(): void {
    this.simulated = false;
    this.fireTime.fill(Infinity);
    this.stripTime.fill(Infinity);
    this.buildOrder = [];
  }

  /**
   * Copy of everything the editor can change (used for undo).
   * Копія всього, що може змінити редактор (для скасування).
   */
  snapshot(): MapSnapshot {
    return {
      terrain: this.terrain.slice(),
      zone: this.zone.slice(),
      object: this.object.slice(),
      strip: this.strip.slice(),
      ignitions: this.ignitions.slice(),
      crewBase: this.crewBase,
    };
  }

  restore(s: MapSnapshot): void {
    this.terrain.set(s.terrain);
    this.zone.set(s.zone);
    this.object.set(s.object);
    this.strip.set(s.strip);
    this.ignitions = s.ignitions.slice();
    this.crewBase = s.crewBase;
  }

  /**
   * True if the map differs from snapshot `s`.
   * True, якщо карта відрізняється від знімка `s`.
   */
  changedSince(s: MapSnapshot): boolean {
    return (
      this.crewBase !== s.crewBase ||
      this.ignitions.length !== s.ignitions.length ||
      this.ignitions.some((v, k) => v !== s.ignitions[k]) ||
      !sameBytes(this.terrain, s.terrain) ||
      !sameBytes(this.zone, s.zone) ||
      !sameBytes(this.object, s.object) ||
      !sameBytes(this.strip, s.strip)
    );
  }

  /**
   * Resets the map: all grass, accessible, no objects, strips, ignitions or crew base. Keeps wind and crew.
   * Скидає карту: усюди трава, усе доступне, без об'єктів, смуг, займань і бази бригади. Вітер і бригада залишаються.
   */
  clear(): void {
    this.ignitions = [];
    this.crewBase = NO_CELL;
    this.terrain.fill(Terrain.Grass);
    this.zone.fill(Zone.Accessible);
    this.object.fill(0);
    this.strip.fill(0);
    this.resetFire();
  }
}
