import { BALANCE } from '../config/balance';

export type SupportTierId = keyof typeof BALANCE.SUPPORT.TIERS;
export type PaidSupportTierId = 'silver' | 'gold';

const STORAGE_KEY = 'pacific_skies_support_v1';
const STORAGE_VERSION = 1;

interface PersistedSupportState {
  version: number;
  selectedTier: SupportTierId;
  stock: Record<PaidSupportTierId, number>;
}

export interface PurchaseStubResult {
  ok: boolean;
  tier: PaidSupportTierId;
  granted: number;
  newStock: number;
  mockOrderId: string;
  message: string;
}

function isSupportTierId(v: unknown): v is SupportTierId {
  return v === 'free' || v === 'silver' || v === 'gold';
}

function clampStock(n: unknown, fallback: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(999, Math.floor(num)));
}

/**
 * LocalStorage-backed inventory simulator for radio-call allied support items.
 * Supports optional URL overrides (`?supportTier=free|silver|gold&supportStock=<n>`)
 * for deterministic QA without breaking normal persistence.
 */
export class SupportInventory {
  private _selectedTier: SupportTierId = 'free';
  private readonly stock: Record<PaidSupportTierId, number> = {
    silver: BALANCE.SUPPORT.initialSimStock.silver,
    gold: BALANCE.SUPPORT.initialSimStock.gold,
  };

  constructor() {
    this.loadFromStorage();
    this.applyQueryOverrides();
  }

  get selectedTier(): SupportTierId {
    return this._selectedTier;
  }

  setSelectedTier(tier: SupportTierId): void {
    this._selectedTier = tier;
    this.saveToStorage();
  }

  getStock(tier: SupportTierId): number {
    if (tier === 'free') return Infinity;
    return this.stock[tier];
  }

  hasStock(tier: SupportTierId): boolean {
    if (tier === 'free') return true;
    return this.stock[tier] > 0;
  }

  consumeOne(tier: SupportTierId): boolean {
    if (tier === 'free') return true;
    if (this.stock[tier] <= 0) return false;
    this.stock[tier] -= 1;
    this.saveToStorage();
    return true;
  }

  addSimulatedStock(tier: PaidSupportTierId, amount: number): number {
    const safeDelta = Math.max(0, Math.floor(amount));
    this.stock[tier] = Math.min(999, this.stock[tier] + safeDelta);
    this.saveToStorage();
    return this.stock[tier];
  }

  private loadFromStorage(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedSupportState>;
      if (!parsed || parsed.version !== STORAGE_VERSION) return;
      if (isSupportTierId(parsed.selectedTier)) {
        this._selectedTier = parsed.selectedTier;
      }
      if (parsed.stock && typeof parsed.stock === 'object') {
        this.stock.silver = clampStock(parsed.stock.silver, BALANCE.SUPPORT.initialSimStock.silver);
        this.stock.gold = clampStock(parsed.stock.gold, BALANCE.SUPPORT.initialSimStock.gold);
      }
    } catch {
      // Ignore storage access / parse errors in private browsing or restricted sandboxes
    }
  }

  private saveToStorage(): void {
    try {
      const payload: PersistedSupportState = {
        version: STORAGE_VERSION,
        selectedTier: this._selectedTier,
        stock: {
          silver: this.stock.silver,
          gold: this.stock.gold,
        },
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota / privacy mode failures
    }
  }

  private applyQueryOverrides(): void {
    try {
      const params = new URLSearchParams(window.location.search);
      const qTier = params.get('supportTier');
      if (isSupportTierId(qTier)) {
        this._selectedTier = qTier;
      }
      const qStock = params.get('supportStock');
      if (qStock !== null && qStock.trim() !== '') {
        const parsed = clampStock(qStock, -1);
        if (parsed >= 0) {
          if (this._selectedTier === 'silver' || this._selectedTier === 'gold') {
            this.stock[this._selectedTier] = parsed;
          } else {
            this.stock.silver = parsed;
            this.stock.gold = parsed;
          }
        }
      }
    } catch {
      // Ignore URL parsing issues
    }
  }
}

/**
 * Reserved payment interface stub for future real-money store integration.
 * Currently executes strictly locally and grants simulated items immediately.
 *
 * TODO(payment-integration): Replace body with real server-verified checkout flow:
 * 1. Create order on backend:
 *    `POST /api/pay/create-order` -> `{ tier, packCount, platform }` -> `{ orderId, payParams }`
 * 2. Launch platform payment SDK (WeChat Pay / Alipay / Apple IAP / Stripe Checkout):
 *    `await paymentSdk.checkout(payParams)`
 * 3. Poll / verify receipt on backend (NEVER trust client-side callbacks alone!):
 *    `GET /api/pay/order-status?orderId=...` -> `{ paid: true, serverStock: { silver, gold } }`
 * 4. Sync authoritative inventory back into `SupportInventory` and trigger analytics.
 */
export async function requestSupportPackPurchaseStub(
  inventory: SupportInventory,
  tier: PaidSupportTierId,
  packCount = 1
): Promise<PurchaseStubResult> {
  const unitPack = BALANCE.SUPPORT.simRefillPackSize[tier];
  const granted = Math.max(1, Math.floor(packCount)) * unitPack;
  const mockOrderId = `MOCK-${tier.toUpperCase()}-${Date.now()}`;

  // Simulated local fulfillment (no network / no real payment)
  const newStock = inventory.addSimulatedStock(tier, granted);
  const tierName = BALANCE.SUPPORT.TIERS[tier].name;

  return {
    ok: true,
    tier,
    granted,
    newStock,
    mockOrderId,
    message: `模拟补给成功：${tierName} +${granted}（当前 ×${newStock}）`,
  };
}
