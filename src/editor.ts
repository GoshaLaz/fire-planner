import { Terrain, Zone } from './config.ts';
import { NO_CELL, type GridMap, type MapSnapshot } from './grid.ts';

export const TOOLS = [
  'grass',
  'forest',
  'water',
  'road',
  'inaccessible',
  'accessible',
  'object',
  'strip',
  'eraser',
  'ignition',
  'crew',
] as const;
export type Tool = (typeof TOOLS)[number];

export function isTool(value: string): value is Tool {
  return (TOOLS as readonly string[]).includes(value);
}

function isFuel(t: number): boolean {
  return t === Terrain.Grass || t === Terrain.Forest;
}

/**
 * Tools that place single markers by click; all other tools are square brushes.
 * Інструменти, що ставлять окремі позначки кліком; усі інші інструменти — квадратні пензлі.
 */
const CLICK_TOOLS: readonly Tool[] = ['ignition', 'crew'];

/**
 * Max number of undo steps kept in memory.
 * Максимальна кількість кроків скасування, що зберігаються в пам'яті.
 */
const UNDO_LIMIT = 50;
/**
 * A click this close (in cells, any direction) to an ignition counts as a click on it.
 * Клік на такій відстані від займання (у клітинках, у будь-якому напрямку) вважається кліком по ньому.
 */
const IGNITION_HIT = 2;

/**
 * Square area the brush would paint, in cells.
 * Квадратна область, яку замалює пензель, у клітинках.
 */
export interface BrushOutline {
  x0: number;
  y0: number;
  size: number;
}

/**
 * Map editing: square brushes, ignition points and crew base, driven by pointer events on the canvas.
 * Редагування карти: квадратні пензлі, точки займання і база бригади, керовані подіями вказівника на канвасі.
 */
export class Editor {
  /**
   * Brush side in cells.
   * Сторона пензля в клітинках.
   */
  brushSize = 3;

  private readonly canvas: HTMLCanvasElement;
  private readonly grid: GridMap;
  private readonly onChange: () => void;
  private currentTool: Tool = 'forest';
  /**
   * Last painted cell during a drag, or `NO_CELL` when not painting.
   * Остання замальована клітинка під час перетягування, або `NO_CELL`, коли малювання немає.
   */
  private lastCell = NO_CELL;
  /**
   * Cell under the pointer, or `NO_CELL` when the pointer is off the map.
   * Клітинка під вказівником, або `NO_CELL`, коли вказівник поза картою.
   */
  private hoverCell = NO_CELL;
  private readonly undoStack: MapSnapshot[] = [];
  /**
   * Map state before the action in progress.
   * Стан карти до поточної дії.
   */
  private pending: MapSnapshot | null = null;

  constructor(canvas: HTMLCanvasElement, grid: GridMap, onChange: () => void) {
    this.canvas = canvas;
    this.grid = grid;
    this.onChange = onChange;
    canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    canvas.addEventListener('pointerup', () => this.endStroke());
    canvas.addEventListener('pointercancel', () => this.endStroke());
    canvas.addEventListener('pointerleave', () => {
      this.hoverCell = NO_CELL;
      this.onChange();
    });
    canvas.addEventListener('dblclick', (e) => this.onDoubleClick(e));
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    this.updateCursor();
  }

  get tool(): Tool {
    return this.currentTool;
  }

  set tool(tool: Tool) {
    this.currentTool = tool;
    this.updateCursor();
  }

  /**
   * Area the brush covers under the pointer, or null (click tools, pointer off the map).
   * Область, яку пензель покриває під вказівником, або null (інструменти кліку, вказівник поза картою).
   */
  brushOutline(): BrushOutline | null {
    if (this.hoverCell === NO_CELL || CLICK_TOOLS.includes(this.tool)) return null;
    const half = Math.floor(this.brushSize / 2);
    return {
      x0: this.grid.xOf(this.hoverCell) - half,
      y0: this.grid.yOf(this.hoverCell) - half,
      size: this.brushSize,
    };
  }

  /**
   * Runs `change` on the map as one undoable action (e.g. adding an auto firebreak).
   * Виконує `change` на карті як одну дію, яку можна скасувати (наприклад, додавання автосмуги).
   */
  edit(change: () => void): void {
    if (this.pending) return; // in the middle of a stroke
    // посеред мазка
    this.begin();
    change();
    this.grid.resetFire();
    this.commit();
    this.onChange();
  }

  /**
   * Removes all firebreak cells (undoable).
   * Видаляє всі клітинки смуги (можна скасувати).
   */
  clearStrips(): void {
    this.edit(() => this.grid.strip.fill(0));
  }

  /**
   * Reverts the last editor action.
   * Скасовує останню дію редактора.
   */
  undo(): void {
    if (this.pending) return; // not in the middle of a stroke
    // лише не посеред мазка
    const s = this.undoStack.pop();
    if (!s) return;
    this.grid.restore(s);
    this.grid.resetFire();
    this.onChange();
  }

  private updateCursor(): void {
    // Brushes show their own outline instead of the cursor.
    // Пензлі показують власну рамку замість курсора.
    this.canvas.style.cursor = CLICK_TOOLS.includes(this.tool) ? 'crosshair' : 'none';
  }

  /**
   * Starts an undoable action.
   * Починає дію, яку можна скасувати.
   */
  private begin(): void {
    this.pending = this.grid.snapshot();
  }

  /**
   * Finishes the action; it goes to the undo stack only if it changed the map.
   * Завершує дію; вона потрапляє в стек скасування, лише якщо змінила карту.
   */
  private commit(): void {
    if (!this.pending) return;
    if (this.grid.changedSince(this.pending)) {
      this.undoStack.push(this.pending);
      if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    }
    this.pending = null;
  }

  private endStroke(): void {
    if (this.lastCell === NO_CELL) return;
    this.lastCell = NO_CELL;
    this.commit();
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.code !== 'KeyZ') return;
    // Leave Ctrl+Z to text fields.
    // У текстових полях Ctrl+Z працює як звичайно.
    const t = e.target;
    if (t instanceof HTMLInputElement && (t.type === 'text' || t.type === 'number')) return;
    if (t instanceof HTMLTextAreaElement) return;
    e.preventDefault();
    this.undo();
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const i = this.cellAt(e);
    if (i === NO_CELL) return;
    this.begin();
    if (this.tool === 'ignition') {
      this.addIgnition(i);
      this.commit();
    } else if (this.tool === 'crew') {
      this.setCrewBase(i);
      this.commit();
    } else {
      this.canvas.setPointerCapture(e.pointerId);
      this.lastCell = i;
      this.paintAt(i);
    }
    this.onChange();
  }

  private onPointerMove(e: PointerEvent): void {
    const i = this.cellAt(e);
    if (i !== this.hoverCell) {
      this.hoverCell = i;
      if (this.lastCell !== NO_CELL && i !== NO_CELL) {
        this.paintLine(this.lastCell, i);
        this.lastCell = i;
      }
      this.onChange();
    }
  }

  /**
   * Double click removes the ignition under the pointer.
   * Подвійний клік видаляє займання під вказівником.
   */
  private onDoubleClick(e: MouseEvent): void {
    if (this.tool !== 'ignition') return;
    const i = this.cellAt(e);
    if (i === NO_CELL) return;
    const k = this.ignitionNear(i);
    if (k < 0) return;
    this.begin();
    this.grid.ignitions.splice(k, 1);
    this.grid.resetFire();
    this.commit();
    this.onChange();
  }

  /**
   * Cell under the pointer, or `NO_CELL` outside the map.
   * Клітинка під вказівником, або `NO_CELL` поза картою.
   */
  private cellAt(e: MouseEvent): number {
    const rect = this.canvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * this.grid.width);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * this.grid.height);
    return this.grid.inBounds(x, y) ? this.grid.index(x, y) : NO_CELL;
  }

  /**
   * Paints every cell on the straight line from `a` to `b`, so fast drags leave no gaps.
   * Замальовує кожну клітинку на прямій від `a` до `b`, щоб швидкі рухи не лишали пропусків.
   */
  private paintLine(a: number, b: number): void {
    const g = this.grid;
    const ax = g.xOf(a);
    const ay = g.yOf(a);
    const dx = g.xOf(b) - ax;
    const dy = g.yOf(b) - ay;
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    for (let s = 1; s <= steps; s++) {
      this.paintAt(g.index(Math.round(ax + (dx * s) / steps), Math.round(ay + (dy * s) / steps)));
    }
  }

  /**
   * Applies the current brush tool to a square centred on cell `i`.
   * Застосовує поточний пензель до квадрата з центром у клітинці `i`.
   */
  private paintAt(i: number): void {
    const g = this.grid;
    g.resetFire();
    const n = this.brushSize;
    const x0 = g.xOf(i) - Math.floor(n / 2);
    const y0 = g.yOf(i) - Math.floor(n / 2);

    switch (this.tool) {
      case 'grass':
        g.fillRect(g.terrain, x0, y0, n, n, Terrain.Grass);
        break;
      case 'forest':
        g.fillRect(g.terrain, x0, y0, n, n, Terrain.Forest);
        break;
      case 'water':
      case 'road':
        g.fillRect(g.terrain, x0, y0, n, n, this.tool === 'water' ? Terrain.Water : Terrain.Road);
        // Objects and ignitions must be burnable; the crew cannot stand in water.
        // Об'єкти й займання мають бути там, де може горіти; бригада не може стояти у воді.
        g.fillRect(g.object, x0, y0, n, n, 0);
        g.fillRect(g.strip, x0, y0, n, n, 0); // already a barrier
        // це вже бар'єр
        this.removeMarkersIn(x0, y0, n, this.tool === 'water');
        break;
      case 'inaccessible':
        g.fillRect(g.zone, x0, y0, n, n, Zone.Inaccessible);
        g.fillRect(g.strip, x0, y0, n, n, 0); // no work allowed here
        // тут працювати не можна
        this.removeMarkersIn(x0, y0, n, true, false);
        break;
      case 'accessible':
        g.fillRect(g.zone, x0, y0, n, n, Zone.Accessible);
        break;
      case 'object':
        this.paintObjects(x0, y0, n);
        break;
      case 'strip':
        this.paintStrips(x0, y0, n);
        break;
      case 'eraser':
        g.fillRect(g.terrain, x0, y0, n, n, Terrain.Grass);
        g.fillRect(g.zone, x0, y0, n, n, Zone.Accessible);
        g.fillRect(g.object, x0, y0, n, n, 0);
        g.fillRect(g.strip, x0, y0, n, n, 0);
        this.removeMarkersIn(x0, y0, n);
        break;
    }
  }

  /**
   * Marks object cells in the square, only on grass and forest. An object is never a strip.
   * Позначає клітинки об'єкта в квадраті, лише на траві й лісі. Об'єкт ніколи не буває смугою.
   */
  private paintObjects(x0: number, y0: number, n: number): void {
    const g = this.grid;
    this.forEachCell(x0, y0, n, (i) => {
      if (isFuel(g.terrain[i])) {
        g.object[i] = 1;
        g.strip[i] = 0;
      }
    });
  }

  /**
   * Marks firebreak cells in the square where a crew may dig one: accessible grass/forest, not an object or ignition.
   * Позначає клітинки смуги в квадраті там, де бригада може її прокласти: доступна трава/ліс, не об'єкт і не займання.
   */
  private paintStrips(x0: number, y0: number, n: number): void {
    const g = this.grid;
    this.forEachCell(x0, y0, n, (i) => {
      if (g.isAccessible(i) && isFuel(g.terrain[i]) && !g.object[i] && !g.ignitions.includes(i)) {
        g.strip[i] = 1;
      }
    });
  }

  /**
   * Calls `fn` for every cell index of the square, clipped to the grid.
   * Викликає `fn` для кожного індексу клітинки квадрата, обрізаного межами сітки.
   */
  private forEachCell(x0: number, y0: number, n: number, fn: (i: number) => void): void {
    const g = this.grid;
    for (let y = Math.max(0, y0); y < Math.min(g.height, y0 + n); y++) {
      for (let x = Math.max(0, x0); x < Math.min(g.width, x0 + n); x++) fn(g.index(x, y));
    }
  }

  /**
   * Removes the crew base (if `crew`) and ignitions (if `ignitions`) inside the square.
   * Видаляє базу бригади (якщо `crew`) і займання (якщо `ignitions`) всередині квадрата.
   */
  private removeMarkersIn(x0: number, y0: number, n: number, crew = true, ignitions = true): void {
    const g = this.grid;
    const inside = (i: number) => {
      const x = g.xOf(i);
      const y = g.yOf(i);
      return x >= x0 && x < x0 + n && y >= y0 && y < y0 + n;
    };
    if (ignitions) g.ignitions = g.ignitions.filter((i) => !inside(i));
    if (crew && g.crewBase !== NO_CELL && inside(g.crewBase)) g.crewBase = NO_CELL;
  }

  /**
   * Index in `ignitions` of the ignition closest to cell `i` within `IGNITION_HIT`, or -1.
   * Індекс у `ignitions` найближчого до клітинки `i` займання в межах `IGNITION_HIT`, або -1.
   */
  private ignitionNear(i: number): number {
    const g = this.grid;
    const x = g.xOf(i);
    const y = g.yOf(i);
    let best = -1;
    let bestDist = Infinity;
    g.ignitions.forEach((j, k) => {
      const d = Math.max(Math.abs(g.xOf(j) - x), Math.abs(g.yOf(j) - y));
      if (d <= IGNITION_HIT && d < bestDist) {
        best = k;
        bestDist = d;
      }
    });
    return best;
  }

  /**
   * Adds an ignition point on a burnable cell, unless one is already there or right next to it.
   * Додає точку займання на клітинку, що може горіти, якщо там або поруч ще немає займання.
   */
  private addIgnition(i: number): void {
    const g = this.grid;
    if (this.ignitionNear(i) < 0 && g.isBurnable(i)) {
      g.ignitions.push(i);
      g.resetFire();
    }
  }

  /**
   * Moves the crew base to cell `i` if crews can stand there (accessible, not water).
   * Переносить базу бригади в клітинку `i`, якщо бригада може там стояти (доступна, не вода).
   */
  private setCrewBase(i: number): void {
    const g = this.grid;
    if (g.isAccessible(i) && g.terrain[i] !== Terrain.Water) g.crewBase = i;
  }
}
