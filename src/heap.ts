/**
 * Binary min-heap of (key, value) pairs on typed arrays.
 * No decrease-key: push the item again with the smaller key and skip stale entries when popping.
 * Бінарна мін-купа пар (ключ, значення) на типізованих масивах.
 * Без decrease-key: елемент додається ще раз із меншим ключем, а застарілі записи пропускаються при вилученні.
 */
export class MinHeap {
  private keys: Float64Array;
  private values: Int32Array;
  private count = 0;

  constructor(capacity = 1024) {
    this.keys = new Float64Array(capacity);
    this.values = new Int32Array(capacity);
  }

  get size(): number {
    return this.count;
  }

  clear(): void {
    this.count = 0;
  }

  push(key: number, value: number): void {
    if (this.count === this.keys.length) this.grow();
    const keys = this.keys;
    const values = this.values;
    // Sift up.
    // Підйом елемента вгору.
    let i = this.count++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent] <= key) break;
      keys[i] = keys[parent];
      values[i] = values[parent];
      i = parent;
    }
    keys[i] = key;
    values[i] = value;
  }

  /**
   * Key of the smallest item. The heap must not be empty.
   * Ключ найменшого елемента. Купа не має бути порожньою.
   */
  peekKey(): number {
    return this.keys[0];
  }

  /**
   * Removes the smallest item and returns its value. The heap must not be empty.
   * Вилучає найменший елемент і повертає його значення. Купа не має бути порожньою.
   */
  pop(): number {
    const keys = this.keys;
    const values = this.values;
    const top = values[0];
    const n = --this.count;
    if (n === 0) return top;
    const key = keys[n];
    const value = values[n];
    // Sift down.
    // Опускання елемента вниз.
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= n) break;
      if (child + 1 < n && keys[child + 1] < keys[child]) child++;
      if (keys[child] >= key) break;
      keys[i] = keys[child];
      values[i] = values[child];
      i = child;
    }
    keys[i] = key;
    values[i] = value;
    return top;
  }

  private grow(): void {
    const keys = new Float64Array(this.keys.length * 2);
    const values = new Int32Array(this.values.length * 2);
    keys.set(this.keys);
    values.set(this.values);
    this.keys = keys;
    this.values = values;
  }
}
