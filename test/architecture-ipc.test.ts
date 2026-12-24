import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getVersion: () => '0.6.5', getPath: () => '/tmp' },
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
  clipboard: { writeText: vi.fn(), readText: () => '', clear: vi.fn() },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
  shell: { openPath: vi.fn(), showItemInFolder: vi.fn(), openExternal: vi.fn() },
}));

import { DomainEventBus } from '../src/core/events/domainEvents';
import { saveHrEmployee } from '../src/core/hr';
import { saveEntry } from '../src/core/knowledge';
import { saveExpense } from '../src/core/expenses';
import { saveCounterparty } from '../src/core/counterparties';
import { saveOrder } from '../src/core/trade';
import { saveOpsRule } from '../src/core/ops-rules';
import { Store } from '../src/core/store';
import { Api, type Paths } from '../src/main/api';
import { createIpcRouter } from '../src/main/ipc/router';
import { ALLOWED_IPC_METHODS } from '../src/shared/ipc/contract';
import { tmpDir, WASM } from './helpers';

async function createTestApi() {
  const dir = tmpDir('vektor-arch-test-');
  const paths: Paths = {
    userData: dir,
    db: path.join(dir, 'suku.db'),
    content: path.join(dir, 'content.db'),
    thumbs: path.join(dir, 'thumbs'),
    oplogs: path.join(dir, 'oplogs'),
    backups: path.join(dir, 'backups'),
    wasm: WASM,
  };
  const store = await Store.open(null, WASM);
  const events: Record<string, unknown>[] = [];
  const api = new Api(store, paths, (evt) => events.push(evt), async () => store, null);
  const trayRefresh = vi.fn();
  api.hooks.trayRefresh = trayRefresh;
  const router = createIpcRouter(api);
  return { api, store, router, events, trayRefresh };
}

describe('architecture: IPC whitelist contract & privacy guard middleware', () => {
  it('blocks leaked internal/private methods and prototype keys via IpcRouter', async () => {
    const { api, store, router } = await createTestApi();
    try {
      const blocked = [
        'extractIntakeText',
        'executePlanObject',
        'triggerOpsRules',
        'opsSummary',
        'platforms',
        'vaultFileDefault',
        'fileAnalysisInputs',
        'aiGather',
        'aiBuildMessages',
        'aiKeys',
        'isPrivacyMode',
        'constructor',
        '__proto__',
        'toString',
      ];
      for (const name of blocked) {
        await expect(router.dispatch(name)).rejects.toThrow(`unknown method ${name}`);
      }
      expect(typeof (api as any).extractIntakeText).toBe('undefined');
      expect(typeof (api as any).triggerOpsRules).toBe('undefined');
      expect(typeof (api as any).vaultFileDefault).toBe('undefined');
      expect(typeof (api as any).draftFiles).toBe('undefined');
    } finally {
      store.close();
    }
  });

  it('guarantees every method in ALLOWED_IPC_METHODS exists as a function on Api', async () => {
    const { api, store } = await createTestApi();
    try {
      for (const method of ALLOWED_IPC_METHODS) {
        expect(typeof (api as any)[method], `Missing Api method: ${method}`).toBe('function');
      }
    } finally {
      store.close();
    }
  });

  it('enforces Privacy Mode block / empty-array / null / masked policies across the IPC boundary', async () => {
    const { api, store, router } = await createTestApi();
    try {
      saveHrEmployee(store, { empCode: 'E001', name: '林青', department: '销售', status: 'active' });
      saveExpense(store, {
        applicant: '林青',
        department: '销售',
        category: 'travel',
        title: '机票报销',
        currency: 'CNY',
        claimDate: '2026-12-01',
        items: [{ itemDate: '2026-12-01', feeType: '机票', description: 'SHA-PEK', amountCents: 120000 }],
      });
      saveOrder(store, {
        kind: '销售',
        company: '测试公司',
        party: 'Acme Corp',
        number: 'SO-2026-001',
        currency: 'USD',
        amount: '5000',
        date: '2026-12-01',
        due: '2026-12-31',
        owner: '林青',
        products: '标准件',
        delivery: '待发货',
        note: '',
      });
      saveCounterparty(store, {
        name: 'Acme Corp',
        kind: 'customer',
        bankAccount: '6222021234567890',
        contacts: [{ name: 'Alice', phone: '13800138000' }],
      });

      api.setPrivacyMode(true);

      // block policy
      for (const m of ['hrSave', 'expSave', 'advSave', 'tradeSave', 'invoiceDelete', 'intakeCommit', 'vaultOpen', 'attendanceMonth']) {
        await expect(router.dispatch(m), `${m} should be blocked in privacy mode`).rejects.toThrow(/隐私模式下不开放/);
      }

      // empty-array policy
      for (const m of ['hrList', 'expList', 'advList', 'tradeList', 'intakeList', 'vaultList']) {
        expect(await router.dispatch(m), `${m} should return [] in privacy mode`).toEqual([]);
      }

      // null policy
      expect(await router.dispatch('expGet', 1)).toBeNull();
      expect(await router.dispatch('tradeLink', 'missing')).toBeNull();

      // controller-level redacted summaries
      const hrSum = (await router.dispatch('hrSummary')) as any;
      expect(hrSum.totalActive).toBe(0);
      const expSum = (await router.dispatch('expSummary', '2026-12')) as any;
      expect(expSum.monthTotalCents).toBe(0);
      expect(expSum.byCategory).toEqual([]);
      const inv = (await router.dispatch('invoiceList')) as any;
      expect(inv.entries).toEqual([]);
      const tasks = (await router.dispatch('officeTasks')) as any;
      expect(tasks.tasks).toEqual([]);

      // non-sensitive & masked endpoints allowed
      expect(await router.dispatch('vaultStatus')).toBeTruthy();
      expect(await router.dispatch('getState')).toBeTruthy();
      const cps = (await router.dispatch('counterpartyList')) as any[];
      expect(cps.length).toBe(1);
      expect(cps[0].master.bankAccount).toBe('****7890');
      expect(cps[0].master.contacts[0].phone).toBe('****8000');
      expect(cps[0].ledgers).toEqual([]);

      // knowledge Q&A and quick search must exclude personal entries in Privacy Mode
      saveEntry(store, { question: '私密预算方案', answer: '内部机密', owner: 'personal', status: 'active' });
      saveEntry(store, { question: '公开预算规范', answer: '通用流程', owner: 'company', status: 'active' });
      const askPrivate = (await router.dispatch('kbAsk', '预算')) as { entries: { entry: { question: string } }[] };
      expect(askPrivate.entries.map((e) => e.entry.question)).toContain('公开预算规范');
      expect(askPrivate.entries.map((e) => e.entry.question)).not.toContain('私密预算方案');
      const quickPrivate = (await router.dispatch('kbQuick', '预算')) as { question: string }[];
      expect(quickPrivate.map((e) => e.question)).toContain('公开预算规范');
      expect(quickPrivate.map((e) => e.question)).not.toContain('私密预算方案');

      // Restores normal access when disabled
      api.setPrivacyMode(false);
      expect(((await router.dispatch('hrList')) as any[]).length).toBe(1);
      expect(((await router.dispatch('expList')) as any[]).length).toBe(1);
      expect(((await router.dispatch('tradeList')) as any[]).length).toBe(1);
      const quickNormal = (await router.dispatch('kbQuick', '预算')) as { question: string }[];
      expect(quickNormal.map((e) => e.question)).toContain('私密预算方案');
    } finally {
      store.close();
    }
  });
});

describe('architecture: DomainEventBus decoupling & error isolation', () => {
  it('isolates subscriber errors and supports unsubscribing', () => {
    const bus = new DomainEventBus();
    const received: boolean[] = [];
    const off1 = bus.on('privacy.toggled', () => {
      throw new Error('boom');
    });
    const off2 = bus.on('privacy.toggled', (p) => received.push(p.enabled));

    expect(() => bus.emit('privacy.toggled', { enabled: true })).not.toThrow();
    expect(received).toEqual([true]);
    expect(bus.listenerCount('privacy.toggled')).toBe(2);

    off1();
    off2();
    expect(bus.listenerCount('privacy.toggled')).toBe(0);
  });

  it('triggers ops-rules and tray refresh via DomainEventBus on tradeSave', async () => {
    const { api, store, trayRefresh } = await createTestApi();
    try {
      const seenTriggers: string[] = [];
      api.events.on('ops.triggers_requested', (p) => seenTriggers.push(p.source));
      saveOpsRule(store, {
        name: '出货自动催款',
        enabled: true,
        triggerType: 'trade_shipped',
        config: {},
        actionType: 'add_reminder',
        action: { offsetDays: 7, titleTemplate: '催款 {orderNo}' },
      });

      api.tradeSave({
        kind: '销售',
        company: 'Vektor Co',
        party: 'Client A',
        number: 'SO-BUS-1',
        currency: 'USD',
        amount: '2000',
        date: '2026-12-01',
        due: '2026-12-31',
        owner: '林青',
        products: '设备',
        delivery: '已发货',
        note: '',
      });

      expect(seenTriggers).toContain('tradeSave');
      expect(trayRefresh).toHaveBeenCalled();
    } finally {
      store.close();
    }
  });
});
