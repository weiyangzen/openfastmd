export interface Priority {
  visible: boolean;
  ahead: boolean;
  distance: number;
  tick: number;
  ordinal: number;
}
function before(a: Priority, b: Priority) {
  return a.visible !== b.visible
    ? a.visible
    : a.ahead !== b.ahead
      ? a.ahead
      : a.distance !== b.distance
        ? a.distance < b.distance
        : a.tick !== b.tick
          ? a.tick < b.tick
          : a.ordinal < b.ordinal;
}

export class PriorityQueue<T extends Priority> {
  private items: T[] = [];
  private positions = new Map<T, number>();
  get first() {
    return this.items[0];
  }
  get size() {
    return this.items.length;
  }
  clear() {
    this.positions.clear();
    this.items = [];
  }
  remove(item: T) {
    const index = this.positions.get(item);
    if (index === undefined) return;
    this.positions.delete(item);
    const tail = this.items.pop()!;
    if (item !== tail) this.place(tail, index);
  }
  add(item: T) {
    this.place(item, this.positions.get(item) ?? this.items.length);
  }
  private place(item: T, index: number) {
    const put = (i: number, value: T) => {
      this.items[i] = value;
      this.positions.set(value, i);
    };
    while (index > 0) {
      const p = (index - 1) >> 1;
      if (!before(item, this.items[p])) break;
      put(index, this.items[p]);
      index = p;
    }
    while (index * 2 + 1 < this.items.length) {
      let c = index * 2 + 1;
      if (c + 1 < this.items.length && before(this.items[c + 1], this.items[c])) c++;
      if (!before(this.items[c], item)) break;
      put(index, this.items[c]);
      index = c;
    }
    put(index, item);
  }
}

/** Per-slot distances, including intervening prose. Bound search to the overscan band. */
export class HeightIndex {
  private tree: Float64Array;
  constructor(tops: number[]) {
    this.tree = new Float64Array(tops.length + 1);
    tops.forEach((top, i) => this.add(i, top - (tops[i - 1] ?? 0)));
  }
  add(index: number, delta: number) {
    for (let i = index + 1; i < this.tree.length; i += i & -i) this.tree[i] += delta;
  }
  top(index: number) {
    let y = 0;
    for (let i = index + 1; i > 0; i -= i & -i) y += this.tree[i];
    return y;
  }
  lower(y: number) {
    let index = 0,
      sum = 0;
    for (let step = 1 << Math.floor(Math.log2(this.tree.length)); step; step >>= 1) {
      const j = index + step;
      if (j < this.tree.length && sum + this.tree[j] <= y) {
        index = j;
        sum += this.tree[j];
      }
    }
    return Math.max(0, index - 1);
  }
}
