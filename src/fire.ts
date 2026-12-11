import { BASE_ROS, LB_K, WIND_K } from './config.ts';
import { NEIGHBOUR_DX, NEIGHBOUR_DY, NEIGHBOUR_LEN, type Wind } from './grid.ts';
import { MinHeap } from './heap.ts';

/**
 * Everything the fire model needs (a `GridMap` fits this shape).
 * Усе, що потрібно моделі вогню (`GridMap` підходить під цю форму).
 */
export interface FireInput {
  width: number;
  height: number;
  /**
   * Cell side, m.
   * Сторона клітинки, м.
   */
  cell: number;
  terrain: Uint8Array;
  strip: Uint8Array;
  /**
   * When each strip cell is finished, min. Before that the fire can still enter it. Omit = all finished.
   * Коли добудовано кожну клітинку смуги, хв. До цього вогонь ще може в неї зайти. Не вказано = все добудовано.
   */
  stripTime?: Float32Array;
  ignitions: readonly number[];
  wind: Wind;
}

/**
 * Fire can enter cell `i`: its terrain has fuel and it is not a firebreak.
 * Вогонь може зайти в клітинку `i`: у ній є пальне і це не смуга.
 */
export function isBurnable(terrain: Uint8Array, strip: Uint8Array, i: number): boolean {
  return strip[i] === 0 && BASE_ROS[terrain[i]] > 0;
}

/**
 * Wildfire spread: elliptical rate of spread with wind + multi-source Dijkstra over the 8-neighbour grid.
 * Поширення пожежі: еліптична швидкість поширення з вітром + Дейкстра з кількох джерел по сітці з 8 сусідами.
 */
export class FireService {
  private readonly heap = new MinHeap(1 << 16);

  /**
   * Writes the fire arrival time (min) of every cell into `out`; `Infinity` = never burns.
   * All ignitions start at time 0.
   * Записує в `out` час приходу вогню (хв) у кожну клітинку; `Infinity` = ніколи не горить.
   * Усі займання починаються в момент 0.
   */
  run(input: FireInput, out: Float32Array): void {
    const { width, height, cell, terrain, strip, stripTime } = input;
    const size = width * height;
    const burnable = (i: number) => isBurnable(terrain, strip, i);
    const factor = FireService.directionFactors(input.wind);

    const time = new Float64Array(size).fill(Infinity);
    const done = new Uint8Array(size);
    const heap = this.heap;
    heap.clear();
    for (const i of input.ignitions) {
      if (burnable(i) && time[i] > 0) {
        time[i] = 0;
        heap.push(0, i);
      }
    }

    while (heap.size > 0) {
      const t = heap.peekKey();
      const u = heap.pop();
      if (done[u]) continue; // stale heap entry
      // застарілий запис у купі
      done[u] = 1;
      const ux = u % width;
      const uy = (u - ux) / width;
      for (let d = 0; d < 8; d++) {
        const vx = ux + NEIGHBOUR_DX[d];
        const vy = uy + NEIGHBOUR_DY[d];
        if (vx < 0 || vy < 0 || vx >= width || vy >= height) continue;
        const v = vy * width + vx;
        if (done[v] || BASE_ROS[terrain[v]] === 0) continue;
        // Rate of spread uses the fuel of the cell being entered.
        // Швидкість поширення береться з пального клітинки, в яку заходить вогонь.
        const rate = BASE_ROS[terrain[v]] * factor[d];
        const tv = t + (NEIGHBOUR_LEN[d] * cell) / rate;
        // A strip stops the fire only once it is finished.
        // Смуга зупиняє вогонь лише після того, як її добудовано.
        if (strip[v] && !(stripTime && tv < stripTime[v])) continue;
        if (tv < time[v]) {
          time[v] = tv;
          heap.push(tv, v);
        }
      }
    }
    out.set(time);
  }

  /**
   * Multiplier of the base rate of spread for each of the 8 neighbour directions:
   * R = R0 * (1 + WIND_K * V) * (1 - e) / (1 - e * cos(theta)),
   * with LB = 1 + LB_K * V, e = sqrt(1 - 1 / LB^2), theta = angle between wind and spread direction.
   * Множник базової швидкості поширення для кожного з 8 напрямків до сусідів:
   * R = R0 * (1 + WIND_K * V) * (1 - e) / (1 - e * cos(theta)),
   * де LB = 1 + LB_K * V, e = sqrt(1 - 1 / LB^2), theta = кут між вітром і напрямком поширення.
   */
  static directionFactors(wind: Wind): Float64Array {
    const v = Math.max(0, wind.speed);
    const lb = 1 + LB_K * v;
    const e = Math.sqrt(1 - 1 / (lb * lb));
    const head = 1 + WIND_K * v;
    const windRad = (wind.dirDeg * Math.PI) / 180;
    const factor = new Float64Array(8);
    for (let d = 0; d < 8; d++) {
      // Compass angle of the step: 0 = north (screen up, y decreasing), clockwise.
      // Компасний кут кроку: 0 = північ (вгору на екрані, y зменшується), за годинниковою стрілкою.
      const dirRad = Math.atan2(NEIGHBOUR_DX[d], -NEIGHBOUR_DY[d]);
      factor[d] = (head * (1 - e)) / (1 - e * Math.cos(dirRad - windRad));
    }
    return factor;
  }
}

