export type EventMap = {
  enemyHit: { enemyId: string; damage: number; remainingHp: number; worldX: number; worldY: number; worldZ: number };
  enemyDestroyed: { enemyId: string; score: number; worldX: number; worldY: number; worldZ: number; byAlly?: boolean };
  shipHit: { shipId: string; damage: number; remainingHp: number; worldX: number; worldY: number; worldZ: number };
  shipSunk: { shipId: string; shipName: string; score: number; worldX: number; worldY: number; worldZ: number; byAlly?: boolean };
  pickupCollected: { fuelAdded: number; hpAdded: number; rocketsAdded: number; score: number };
  playerDamaged: { damage: number; remainingHp: number; reason: 'bullet' | 'collision' | 'flak' };
  boundaryWarning: { outOfBounds: boolean; graceRemaining: number };
  sortieEnd: { victory: boolean; reason?: 'hp' | 'fuel' | 'cleared' | 'base' };
};

type Handler<T> = (payload: T) => void;

export class EventBus {
  private readonly listeners = new Map<keyof EventMap, Set<Handler<unknown>>>();

  on<K extends keyof EventMap>(event: K, handler: Handler<EventMap[K]>): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as Handler<unknown>);
  }

  off<K extends keyof EventMap>(event: K, handler: Handler<EventMap[K]>): void {
    this.listeners.get(event)?.delete(handler as Handler<unknown>);
  }

  emit<K extends keyof EventMap>(event: K, payload: EventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const handler of set) {
      handler(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
