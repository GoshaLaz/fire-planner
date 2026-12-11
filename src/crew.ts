import { Terrain, Zone } from './config.ts';
import { NEIGHBOUR_DX, NEIGHBOUR_DY, NEIGHBOUR_LEN, NO_CELL, type Crew } from './grid.ts';
import { MinHeap } from './heap.ts';

/**
 * Everything the crew model needs (a `GridMap` fits this shape).
 * Усе, що потрібно моделі бригади (`GridMap` підходить під цю форму).
 */
export interface CrewInput {
  width: number;
  height: number;
  /**
   * Cell side, m.
   * Сторона клітинки, м.
   */
  cell: number;
  terrain: Uint8Array;
  zone: Uint8Array;
  crewBase: number;
  crew: Crew;
}

/**
 * What the strip building schedule needs.
 * Що потрібно для графіка прокладання смуги.
 */
export interface ScheduleInput {
  width: number;
  /**
   * Cell side, m.
   * Сторона клітинки, м.
   */
  cell: number;
  strip: Uint8Array;
  crew: Crew;
}

/**
 * Crew arrival time: walking distance (Dijkstra) from the base over accessible, non-water cells.
 * Час прибуття бригади: відстань пішки (Дейкстра) від бази по доступних клітинках без води.
 */
export class CrewService {
  private readonly heap = new MinHeap(1 << 16);

  /**
   * Writes `crew.delay + walkDist(crewBase, i) / crew.speed` (min) for every cell into `out`;
   * `Infinity` = the crew cannot get there.
   * Записує в `out` значення `crew.delay + walkDist(crewBase, i) / crew.speed` (хв) для кожної клітинки;
   * `Infinity` = бригада туди не дістанеться.
   */
  run(input: CrewInput, out: Float32Array): void {
    const { width, height, cell, terrain, zone, crewBase, crew } = input;
    const size = width * height;
    out.fill(Infinity);
    if (crewBase === NO_CELL || crew.speed <= 0) return;
    const walkable = (i: number) => zone[i] === Zone.Accessible && terrain[i] !== Terrain.Water;
    if (!walkable(crewBase)) return;

    const dist = new Float64Array(size).fill(Infinity);
    const done = new Uint8Array(size);
    const heap = this.heap;
    heap.clear();
    dist[crewBase] = 0;
    heap.push(0, crewBase);

    while (heap.size > 0) {
      const d = heap.peekKey();
      const u = heap.pop();
      if (done[u]) continue;
      done[u] = 1;
      out[u] = crew.delay + d / crew.speed;
      const ux = u % width;
      const uy = (u - ux) / width;
      for (let k = 0; k < 8; k++) {
        const vx = ux + NEIGHBOUR_DX[k];
        const vy = uy + NEIGHBOUR_DY[k];
        if (vx < 0 || vy < 0 || vx >= width || vy >= height) continue;
        const v = vy * width + vx;
        if (done[v] || !walkable(v)) continue;
        const dv = d + NEIGHBOUR_LEN[k] * cell;
        if (dv < dist[v]) {
          dist[v] = dv;
          heap.push(dv, v);
        }
      }
    }
  }

  /**
   * Strip building schedule for one crew. It starts at the strip cell it reaches first, then always moves to the
   * nearest unbuilt strip cell (greedy nearest neighbour). Moving to an adjacent cell is part of building;
   * a jump to a distant cell costs straight-line distance / walking speed.
   * Writes the finish time of every strip cell into `out` (`Infinity` = unreachable or not a strip)
   * and returns the build order.
   * Графік прокладання смуги для однієї бригади. Вона починає з клітинки смуги, до якої дійде першою, а потім
   * завжди переходить до найближчої недобудованої клітинки смуги (жадібний найближчий сусід). Перехід у сусідню
   * клітинку входить у будівництво; перехід до далекої клітинки коштує відстань по прямій / швидкість ходьби.
   * Записує в `out` час завершення кожної клітинки смуги (`Infinity` = недосяжна або не смуга)
   * і повертає порядок будівництва.
   */
  schedule(input: ScheduleInput, crewTime: Float32Array, out: Float32Array): number[] {
    const { width, cell, strip, crew } = input;
    out.fill(Infinity);
    const todo: number[] = [];
    for (let i = 0; i < strip.length; i++) if (strip[i] && crewTime[i] !== Infinity) todo.push(i);
    if (todo.length === 0 || crew.buildRate <= 0) return [];
    const buildTime = cell / crew.buildRate;

    // Start where the crew arrives first.
    // Почати там, куди бригада прийде першою.
    let k = 0;
    for (let j = 1; j < todo.length; j++) if (crewTime[todo[j]] < crewTime[todo[k]]) k = j;
    let cur = todo[k];
    let t = crewTime[cur];
    const order: number[] = [];

    for (;;) {
      // Take `cur` out of the list (swap with the last).
      // Прибрати `cur` зі списку (обміняти з останнім).
      todo[k] = todo[todo.length - 1];
      todo.pop();
      t = Math.max(t, crewTime[cur]) + buildTime;
      out[cur] = t;
      order.push(cur);
      if (todo.length === 0) return order;

      const cx = cur % width;
      const cy = (cur - cx) / width;
      let best = Infinity;
      for (let j = 0; j < todo.length; j++) {
        const dx = (todo[j] % width) - cx;
        const dy = Math.floor(todo[j] / width) - cy;
        const d = dx * dx + dy * dy;
        if (d < best) {
          best = d;
          k = j;
        }
      }
      // Adjacent cell (distance 1 or sqrt 2): walking is part of building.
      // Сусідня клітинка (відстань 1 або sqrt 2): ходьба входить у будівництво.
      if (best > 2) t += (Math.sqrt(best) * cell) / crew.speed;
      cur = todo[k];
    }
  }
}
