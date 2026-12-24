import type { OpsTriggerType } from '../ops-rules';

/**
 * Typed Domain Event Bus for Vektor.
 * Decouples primary ledger / asset mutations from downstream cross-module effects
 * (Ops Triggers rules engine, system tray badge refresh, renderer event push).
 */
export interface DomainEventMap {
  'ops.triggers_requested': { triggerTypes?: OpsTriggerType[]; source: string };
  'ledger.mutated': {
    domain: 'hr' | 'commitments' | 'expenses' | 'procurement' | 'invoices' | 'intake' | 'trade' | 'admin' | 'ops';
    action: string;
    refreshTray?: boolean;
  };
  'index.changed': { added?: number; updated?: number; removed?: number };
  'privacy.toggled': { enabled: boolean };
}

export type DomainEventName = keyof DomainEventMap;
export type DomainEventHandler<K extends DomainEventName> = (payload: DomainEventMap[K]) => void;

export class DomainEventBus {
  private handlers = new Map<DomainEventName, Set<DomainEventHandler<any>>>();

  on<K extends DomainEventName>(event: K, handler: DomainEventHandler<K>): () => void {
    let bucket = this.handlers.get(event);
    if (!bucket) {
      bucket = new Set();
      this.handlers.set(event, bucket);
    }
    bucket.add(handler);
    return () => {
      bucket?.delete(handler);
    };
  }

  /**
   * Synchronously dispatches a domain event while isolating subscriber errors
   * so downstream observers can never break a primary business transaction.
   */
  emit<K extends DomainEventName>(event: K, payload: DomainEventMap[K]): void {
    const bucket = this.handlers.get(event);
    if (!bucket || bucket.size === 0) return;
    for (const fn of [...bucket]) {
      try {
        fn(payload);
      } catch {
        /* Isolate observer failures from primary business mutations */
      }
    }
  }

  listenerCount(event?: DomainEventName): number {
    if (event) return this.handlers.get(event)?.size ?? 0;
    let total = 0;
    for (const s of this.handlers.values()) total += s.size;
    return total;
  }

  clear(): void {
    this.handlers.clear();
  }
}
