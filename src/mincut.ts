import { Zone } from './config.ts';
import { isBurnable } from './fire.ts';
import { NEIGHBOUR_DX, NEIGHBOUR_DY } from './grid.ts';

/**
 * Everything the firebreak search needs (a `GridMap` plus the two time layers).
 * Усе, що потрібно для пошуку смуги (`GridMap` плюс два шари часу).
 */
export interface MinCutInput {
  width: number;
  height: number;
  /**
   * Cell side, m: cost of cutting one cell.
   * Сторона клітинки, м: вартість розрізання однієї клітинки.
   */
  cell: number;
  terrain: Uint8Array;
  zone: Uint8Array;
  object: Uint8Array;
  strip: Uint8Array;
  ignitions: readonly number[];
  /**
   * Fire arrival time without the new firebreak, min.
   * Час приходу вогню без нової смуги, хв.
   */
  fireTime: Float32Array;
  /**
   * Crew arrival time, min.
   * Час прибуття бригади, хв.
   */
  crewTime: Float32Array;
  /**
   * Time to build one strip cell, min.
   * Час на будівництво однієї клітинки смуги, хв.
   */
  buildTime: number;
  /**
   * Cells that must not be cut (e.g. the crew could not finish them in an earlier plan).
   * Клітинки, які не можна різати (наприклад, бригада не встигла їх добудувати в попередньому плані).
   */
  forbidden: Uint8Array;
}

export interface MinCutResult {
  /**
   * Cells to turn into firebreak (empty if the protectable objects are already safe).
   * Клітинки, які треба перетворити на смугу (порожньо, якщо об'єкти, які можна захистити, вже в безпеці).
   */
  cut: number[];
  /**
   * Object cells the fire reaches through cells that cannot be cut; they are left out of the cut.
   * Клітинки об'єктів, до яких вогонь доходить через клітинки, які не можна різати; вони не входять у розріз.
   */
  unprotectable: number[];
}

/**
 * "Infinite" capacity: far above any possible cut cost.
 * «Нескінченна» пропускна здатність: набагато більша за будь-яку можливу вартість розрізу.
 */
const INF = 1e12;

/**
 * Cheapest firebreak separating ignitions from objects: vertex-capacitated minimum cut, solved with Dinic.
 * Every burnable cell v becomes v_in -> v_out (capacity = cell side if the crew may cut it, else INF);
 * 8-neighbour burnable cells are joined by u_out -> v_in with INF, the same moves fire can make.
 * Objects that no finite cut can protect are found first (BFS over non-cuttable cells) and left out.
 * Найдешевша смуга, що відділяє займання від об'єктів: мінімальний розріз з пропускними здатностями вершин, алгоритм Дініца.
 * Кожна клітинка v, що горить, стає v_in -> v_out (пропускна здатність = сторона клітинки, якщо бригада може її різати, інакше INF);
 * сусідні (8-сусідство) клітинки, що горять, з'єднані u_out -> v_in з INF — ті самі кроки, що може зробити вогонь.
 * Об'єкти, які жоден скінченний розріз не захистить, знаходяться спочатку (BFS по клітинках, які не можна різати) і не враховуються.
 */
export class MinCutService {
  /**
   * Protects every object that can be protected: objects the fire reaches through non-cuttable cells
   * are reported as unprotectable and not linked to the sink, so the cut covers only the others.
   * Захищає кожен об'єкт, який можна захистити: об'єкти, до яких вогонь доходить через клітинки, які не можна різати,
   * позначаються як незахищувані й не з'єднуються зі стоком, тож розріз покриває лише інші.
   */
  run(input: MinCutInput): MinCutResult {
    const unprotectable = this.findUnprotectable(input);
    const skip = new Uint8Array(input.width * input.height);
    for (const i of unprotectable) skip[i] = 1;
    const graph = this.buildGraph(input, skip);
    graph.maxFlow();
    return { cut: graph.cutCells(), unprotectable };
  }

  /**
   * Can the crew dig a firebreak in cell `i` in time?
   * Чи встигне бригада прокласти смугу в клітинці `i`?
   */
  private cuttable(input: MinCutInput, i: number, isIgnition: Uint8Array): boolean {
    return (
      input.zone[i] === Zone.Accessible &&
      input.object[i] === 0 &&
      isIgnition[i] === 0 &&
      input.forbidden[i] === 0 &&
      input.crewTime[i] + input.buildTime < input.fireTime[i]
    );
  }

  private ignitionMask(input: MinCutInput): Uint8Array {
    const mask = new Uint8Array(input.width * input.height);
    for (const i of input.ignitions) if (isBurnable(input.terrain, input.strip, i)) mask[i] = 1;
    return mask;
  }

  /**
   * Object cells the fire reaches using only non-cuttable cells (then no finite cut exists).
   * BFS from the ignitions over burnable cells that cannot be cut.
   * Клітинки об'єктів, до яких вогонь доходить лише через клітинки, які не можна різати (тоді скінченного розрізу немає).
   * BFS від займань по клітинках, що горять і які не можна різати.
   */
  private findUnprotectable(input: MinCutInput): number[] {
    const { width, height, terrain, strip, object } = input;
    const isIgnition = this.ignitionMask(input);
    const seen = new Uint8Array(width * height);
    const queue = new Int32Array(width * height);
    let head = 0;
    let tail = 0;
    for (let i = 0; i < seen.length; i++) {
      if (isIgnition[i]) {
        seen[i] = 1;
        queue[tail++] = i;
      }
    }
    const reached: number[] = [];
    while (head < tail) {
      const u = queue[head++];
      if (object[u]) reached.push(u);
      const ux = u % width;
      const uy = (u - ux) / width;
      for (let k = 0; k < 8; k++) {
        const vx = ux + NEIGHBOUR_DX[k];
        const vy = uy + NEIGHBOUR_DY[k];
        if (vx < 0 || vy < 0 || vx >= width || vy >= height) continue;
        const v = vy * width + vx;
        if (seen[v] || !isBurnable(terrain, strip, v) || this.cuttable(input, v, isIgnition)) continue;
        seen[v] = 1;
        queue[tail++] = v;
      }
    }
    return reached;
  }

  /**
   * `skip`: object cells not linked to the sink (unprotectable).
   * `skip`: клітинки об'єктів, не з'єднані зі стоком (незахищувані).
   */
  private buildGraph(input: MinCutInput, skip: Uint8Array): FlowGraph {
    const { width, height, terrain, strip, object } = input;
    const size = width * height;
    const isIgnition = this.ignitionMask(input);
    const S = 2 * size;
    const T = 2 * size + 1;
    // Upper bound on edges per cell: split edge + 8 neighbours + source link + sink link.
    // Верхня межа ребер на клітинку: ребро розщеплення + 8 сусідів + зв'язок із джерелом + зв'язок зі стоком.
    const graph = new FlowGraph(2 * size + 2, 11 * size, S, T);

    for (let u = 0; u < size; u++) {
      if (!isBurnable(terrain, strip, u)) continue; // water, road, strips: free barriers
      // вода, дорога, смуги: безкоштовні бар'єри
      graph.addEdge(2 * u, 2 * u + 1, this.cuttable(input, u, isIgnition) ? input.cell : INF);
      if (isIgnition[u]) graph.addEdge(S, 2 * u, INF);
      if (object[u] && !skip[u]) graph.addEdge(2 * u + 1, T, INF);
      const ux = u % width;
      const uy = (u - ux) / width;
      for (let k = 0; k < 8; k++) {
        const vx = ux + NEIGHBOUR_DX[k];
        const vy = uy + NEIGHBOUR_DY[k];
        if (vx < 0 || vy < 0 || vx >= width || vy >= height) continue;
        const v = vy * width + vx;
        if (isBurnable(terrain, strip, v)) graph.addEdge(2 * u + 1, 2 * v, INF);
      }
    }
    return graph;
  }
}

/**
 * Flow network on typed arrays (forward-star adjacency). Edge `e ^ 1` is the reverse of edge `e`.
 * Потокова мережа на типізованих масивах (суміжність forward-star). Ребро `e ^ 1` — зворотне до ребра `e`.
 */
class FlowGraph {
  private readonly nodeCount: number;
  private readonly source: number;
  private readonly sink: number;
  private readonly head: Int32Array;
  private readonly next: Int32Array;
  private readonly to: Int32Array;
  private readonly cap: Float64Array;
  private edgeCount = 0;
  private readonly level: Int32Array;
  /**
   * Current arc of each node in the blocking-flow search.
   * Поточна дуга кожної вершини в пошуку блокуючого потоку.
   */
  private readonly arc: Int32Array;
  private readonly queue: Int32Array;

  constructor(nodeCount: number, maxEdges: number, source: number, sink: number) {
    this.nodeCount = nodeCount;
    this.source = source;
    this.sink = sink;
    this.head = new Int32Array(nodeCount).fill(-1);
    this.next = new Int32Array(2 * maxEdges);
    this.to = new Int32Array(2 * maxEdges);
    this.cap = new Float64Array(2 * maxEdges);
    this.level = new Int32Array(nodeCount);
    this.arc = new Int32Array(nodeCount);
    this.queue = new Int32Array(nodeCount);
  }

  addEdge(u: number, v: number, capacity: number): void {
    this.link(u, v, capacity);
    this.link(v, u, 0);
  }

  private link(u: number, v: number, capacity: number): void {
    const e = this.edgeCount++;
    this.to[e] = v;
    this.cap[e] = capacity;
    this.next[e] = this.head[u];
    this.head[u] = e;
  }

  /**
   * Dinic: BFS level graph, then blocking flow, until the sink is unreachable.
   * Дініц: шаровий граф через BFS, потім блокуючий потік, доки стік не стане недосяжним.
   */
  maxFlow(): number {
    let flow = 0;
    while (this.bfs()) {
      this.arc.set(this.head);
      for (let f = this.augment(); f > 0; f = this.augment()) flow += f;
    }
    return flow;
  }

  /**
   * Builds levels from the source over edges with spare capacity; true if the sink is reached.
   * Будує рівні від джерела по ребрах із залишковою пропускною здатністю; true, якщо стік досягнуто.
   */
  private bfs(): boolean {
    const { level, queue, head, next, to, cap } = this;
    level.fill(-1);
    level[this.source] = 0;
    let qh = 0;
    let qt = 0;
    queue[qt++] = this.source;
    while (qh < qt) {
      const u = queue[qh++];
      // Nodes at the sink's level or deeper are never on a shortest path: stop there.
      // Вершини на рівні стоку або глибше ніколи не лежать на найкоротшому шляху: зупиняємося там.
      if (level[this.sink] >= 0 && level[u] >= level[this.sink]) break;
      for (let e = head[u]; e !== -1; e = next[e]) {
        const v = to[e];
        if (cap[e] > 0 && level[v] < 0) {
          level[v] = level[u] + 1;
          queue[qt++] = v;
        }
      }
    }
    return level[this.sink] >= 0;
  }

  /**
   * Finds one source-sink path in the level graph (iteratively) and pushes its bottleneck. 0 = blocked.
   * Знаходить один шлях від джерела до стоку в шаровому графі (ітеративно) і проштовхує його вузьке місце. 0 = заблоковано.
   */
  private augment(): number {
    const { level, arc, next, to, cap } = this;
    const path = this.queue; // reused as the edge stack (path length < node count)
    // повторно використовується як стек ребер (довжина шляху < кількості вершин)
    let depth = 0;
    let u = this.source;
    for (;;) {
      if (u === this.sink) {
        let f = Infinity;
        for (let k = 0; k < depth; k++) f = Math.min(f, cap[path[k]]);
        for (let k = 0; k < depth; k++) {
          cap[path[k]] -= f;
          cap[path[k] ^ 1] += f;
        }
        return f;
      }
      let e = arc[u];
      while (e !== -1 && !(cap[e] > 0 && level[to[e]] === level[u] + 1)) e = next[e];
      arc[u] = e;
      if (e !== -1) {
        path[depth++] = e;
        u = to[e];
        continue;
      }
      // Dead end: drop the node from the level graph and step back.
      // Глухий кут: прибрати вершину з шарового графа і повернутися назад.
      if (depth === 0) return 0;
      level[u] = -1;
      const back = path[--depth];
      u = to[back ^ 1];
      arc[u] = next[arc[u]];
    }
  }

  /**
   * After max flow: cells whose `in` node is reachable from the source in the residual graph but `out` is not.
   * Після максимального потоку: клітинки, чия вершина `in` досяжна з джерела в залишковому графі, а `out` — ні.
   */
  cutCells(): number[] {
    const { level, queue, head, next, to, cap } = this;
    // Reuse `level` as the visited mark.
    // Повторно використати `level` як позначку відвіданих.
    level.fill(-1);
    level[this.source] = 0;
    let qh = 0;
    let qt = 0;
    queue[qt++] = this.source;
    while (qh < qt) {
      const u = queue[qh++];
      for (let e = head[u]; e !== -1; e = next[e]) {
        if (cap[e] > 0 && level[to[e]] < 0) {
          level[to[e]] = 0;
          queue[qt++] = to[e];
        }
      }
    }
    const cut: number[] = [];
    const cells = (this.nodeCount - 2) / 2;
    for (let i = 0; i < cells; i++) {
      if (level[2 * i] >= 0 && level[2 * i + 1] < 0) cut.push(i);
    }
    return cut;
  }
}
