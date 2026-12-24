export interface Poolable {
  active: boolean;
}

/**
 * Lightweight fixed-growth object pool to eliminate per-frame allocations.
 */
export class ObjectPool<T extends Poolable> {
  private readonly items: T[] = [];
  private readonly factory: () => T;

  constructor(initialSize: number, factory: () => T) {
    this.factory = factory;
    for (let i = 0; i < initialSize; i++) {
      const item = this.factory();
      item.active = false;
      this.items.push(item);
    }
  }

  acquire(): T | null {
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (!item.active) {
        item.active = true;
        return item;
      }
    }
    return null;
  }

  release(item: T): void {
    item.active = false;
  }

  forEachActive(callback: (item: T, index: number) => void): void {
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (item.active) {
        callback(item, i);
      }
    }
  }

  releaseAll(onRelease?: (item: T) => void): void {
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (item.active && onRelease) {
        onRelease(item);
      }
      item.active = false;
    }
  }

  get activeCount(): number {
    let count = 0;
    for (let i = 0; i < this.items.length; i++) {
      if (this.items[i].active) count++;
    }
    return count;
  }

  getAll(): readonly T[] {
    return this.items;
  }
}
