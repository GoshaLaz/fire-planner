import { FIRE_FRONT_MIN, Terrain } from './config.ts';
import type { BrushOutline } from './editor.ts';
import { NO_CELL, type GridMap } from './grid.ts';

type Rgb = readonly [number, number, number];

const TERRAIN_COLORS: Record<Terrain, Rgb> = {
  [Terrain.Grass]: [170, 205, 110],
  [Terrain.Forest]: [45, 110, 55],
  [Terrain.Water]: [70, 130, 200],
  [Terrain.Road]: [130, 130, 130],
};
const ZONE_HATCH: Rgb = [150, 30, 30];
const ZONE_TINT: Rgb = [200, 60, 60];
const ZONE_TINT_ALPHA = 0.25;
const OBJECT_COLOR: Rgb = [140, 70, 200];
const STRIP_COLOR: Rgb = [150, 100, 50];
/**
 * Strip cell planned but not finished yet at the current time.
 * Клітинка смуги, яку заплановано, але на поточний час ще не добудовано.
 */
const STRIP_PLANNED_COLOR: Rgb = [215, 185, 140];
const BURNED_COLOR: Rgb = [70, 40, 32];
const FRONT_COLOR: Rgb = [255, 120, 20];
const BURNED_OBJECT_COLOR: Rgb = [200, 40, 40];

/**
 * Draws the map: one pixel per cell into an offscreen buffer, then scaled onto the visible canvas.
 * Малює карту: один піксель на клітинку в позаекранний буфер, потім масштабує на видимий канвас.
 */
export class Renderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly grid: GridMap;
  private readonly buffer: HTMLCanvasElement;
  private readonly bufferCtx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  /**
   * Timeline time, min: cells with `fireTime <= time` are drawn burned.
   * Час таймлайну, хв: клітинки з `fireTime <= time` малюються згорілими.
   */
  time = Infinity;

  constructor(canvas: HTMLCanvasElement, grid: GridMap) {
    this.canvas = canvas;
    this.ctx = getContext(canvas);
    this.grid = grid;
    this.buffer = document.createElement('canvas');
    this.buffer.width = grid.width;
    this.buffer.height = grid.height;
    this.bufferCtx = getContext(this.buffer);
    this.image = this.bufferCtx.createImageData(grid.width, grid.height);
  }

  /**
   * Redraws everything; `brush` is the brush area under the pointer, if any.
   * Перемальовує все; `brush` — область пензля під вказівником, якщо є.
   */
  draw(brush: BrushOutline | null = null): void {
    const g = this.grid;
    const px = this.image.data;
    for (let i = 0; i < g.size; i++) {
      const ft = g.fireTime[i];
      const burned = ft !== Infinity && ft <= this.time;
      let [r, gr, b] = TERRAIN_COLORS[g.terrain[i] as Terrain];
      if (burned) [r, gr, b] = ft > this.time - FIRE_FRONT_MIN ? FRONT_COLOR : BURNED_COLOR;
      if (!g.isAccessible(i)) {
        // Diagonal hatching over a light red tint.
        // Діагональне штрихування поверх світло-червоного відтінку.
        if ((g.xOf(i) + g.yOf(i)) % 6 < 2) {
          [r, gr, b] = ZONE_HATCH;
        } else {
          r += (ZONE_TINT[0] - r) * ZONE_TINT_ALPHA;
          gr += (ZONE_TINT[1] - gr) * ZONE_TINT_ALPHA;
          b += (ZONE_TINT[2] - b) * ZONE_TINT_ALPHA;
        }
      }
      if (g.strip[i]) {
        // Built strip; or still being planned (unless the fire already burned through it).
        // Збудована смуга; або ще запланована (якщо вогонь уже не пройшов крізь неї).
        if (g.stripTime[i] <= this.time || !g.simulated) [r, gr, b] = STRIP_COLOR;
        else if (!burned) [r, gr, b] = STRIP_PLANNED_COLOR;
      }
      if (g.object[i]) [r, gr, b] = burned ? BURNED_OBJECT_COLOR : OBJECT_COLOR;
      const p = i * 4;
      px[p] = r;
      px[p + 1] = gr;
      px[p + 2] = b;
      px[p + 3] = 255;
    }
    this.bufferCtx.putImageData(this.image, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(this.buffer, 0, 0, this.canvas.width, this.canvas.height);
    this.drawObjectNumbers();
    this.drawIgnitions();
    this.drawCrewBase();
    this.drawCrewAtWork();
    this.drawWind();
    if (brush) this.drawBrush(brush);
  }

  /**
   * Frame around the cells the brush would paint (clipped to the map).
   * Рамка навколо клітинок, які замалює пензель (обрізана межами карти).
   */
  private drawBrush({ x0, y0, size }: BrushOutline): void {
    const s = this.scale;
    const g = this.grid;
    const xa = Math.max(0, x0) * s;
    const ya = Math.max(0, y0) * s;
    const xb = Math.min(g.width, x0 + size) * s;
    const yb = Math.min(g.height, y0 + size) * s;
    const ctx = this.ctx;
    // Dark outer line + white inner line: visible on any terrain.
    // Темна зовнішня лінія + біла внутрішня: видно на будь-якій місцевості.
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.strokeRect(xa - 1.5, ya - 1.5, xb - xa + 3, yb - ya + 3);
    ctx.strokeStyle = '#ffffff';
    ctx.strokeRect(xa - 0.5, ya - 0.5, xb - xa + 1, yb - ya + 1);
  }

  /**
   * Canvas pixels per cell.
   * Пікселів канвасу на клітинку.
   */
  private get scale(): number {
    return this.canvas.width / this.grid.width;
  }

  /**
   * Canvas coordinates of the centre of cell `i`.
   * Координати центру клітинки `i` на канвасі.
   */
  private cellCentre(i: number): [number, number] {
    const s = this.scale;
    return [(this.grid.xOf(i) + 0.5) * s, (this.grid.yOf(i) + 0.5) * s];
  }

  /**
   * Number of each object at its centre, so results and messages can refer to it.
   * Номер кожного об'єкта в його центрі, щоб результати й повідомлення могли на нього посилатися.
   */
  private drawObjectNumbers(): void {
    const { label, count } = this.grid.objectLabels();
    if (count === 0) return;
    const sumX = new Float64Array(count + 1);
    const sumY = new Float64Array(count + 1);
    const cells = new Float64Array(count + 1);
    for (let i = 0; i < label.length; i++) {
      const k = label[i];
      if (!k) continue;
      sumX[k] += this.grid.xOf(i) + 0.5;
      sumY[k] += this.grid.yOf(i) + 0.5;
      cells[k]++;
    }
    const ctx = this.ctx;
    const s = this.scale;
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.fillStyle = '#ffffff';
    for (let k = 1; k <= count; k++) {
      const x = (sumX[k] / cells[k]) * s;
      const y = (sumY[k] / cells[k]) * s;
      ctx.strokeText(String(k), x, y);
      ctx.fillText(String(k), x, y);
    }
  }

  private drawIgnitions(): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#ff4a1c';
    ctx.strokeStyle = '#2a0a00';
    ctx.lineWidth = 1.5;
    for (const i of this.grid.ignitions) {
      const [x, y] = this.cellCentre(i);
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  private drawCrewBase(): void {
    if (this.grid.crewBase === NO_CELL) return;
    const ctx = this.ctx;
    const [x, y] = this.cellCentre(this.grid.crewBase);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#1f4fbf';
    ctx.lineWidth = 2.5;
    ctx.fillRect(x - 6, y - 6, 12, 12);
    ctx.strokeRect(x - 6, y - 6, 12, 12);
    ctx.fillStyle = '#1f4fbf';
    ctx.fillRect(x - 2, y - 2, 4, 4);
  }

  /**
   * The crew at the strip cell it is building at the current time (or just finished, while walking on).
   * Бригада на клітинці смуги, яку будує в поточний час (або щойно добудувала, поки йде далі).
   */
  private drawCrewAtWork(): void {
    const g = this.grid;
    const order = g.buildOrder;
    if (!g.simulated || order.length === 0 || this.time === Infinity) return;
    const buildTime = g.cell / g.crew.buildRate;
    if (this.time < g.stripTime[order[0]] - buildTime) return; // still on the way
    // ще в дорозі
    let k = 0;
    while (k < order.length && g.stripTime[order[k]] <= this.time) k++;
    if (k === order.length) return; // all done
    // усе збудовано
    // Building cell k now, or walking from cell k-1 to it.
    // Зараз будує клітинку k або йде до неї від клітинки k-1.
    const cell = this.time >= g.stripTime[order[k]] - buildTime || k === 0 ? order[k] : order[k - 1];
    const [x, y] = this.cellCentre(cell);
    const ctx = this.ctx;
    ctx.fillStyle = '#1f4fbf';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  /**
   * Wind arrow in the top-right corner, pointing where the wind blows.
   * Стрілка вітру в правому верхньому куті, показує, куди дме вітер.
   */
  private drawWind(): void {
    const ctx = this.ctx;
    const { dirDeg, speed } = this.grid.wind;
    const cx = this.canvas.width - 40;
    const cy = 40;
    const r = 30;

    ctx.fillStyle = 'rgba(20, 22, 28, 0.7)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (speed === 0) {
      ctx.fillText('calm', cx, cy);
      return;
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((dirDeg * Math.PI) / 180); // 0 = up, clockwise
    // 0 = вгору, за годинниковою стрілкою
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 18);
    ctx.lineTo(0, -12);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -20);
    ctx.lineTo(-7, -9);
    ctx.lineTo(7, -9);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillText(`${speed} m/s`, cx, cy + r + 10);
  }
}

function getContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not supported');
  return ctx;
}
