import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/core/store';
import { readOrder, saveOrder } from '../src/core/trade';
import { archiveTradeDoc, buildTradeDocx } from '../src/core/trade-docs';
import { emptySale } from '../src/core/trade-types';
import { tmpDir, WASM } from './helpers';

describe('Batch B1: Foreign-Trade Quote / PI / CI / PL documents', () => {
  it('generates valid DOCX files for Quote, PI, CI, and PL and deduplicates identical archives', async () => {
    const dir = tmpDir('suku-tdocs-');
    const store = await Store.open(path.join(dir, 'suku.db'), WASM);
    const orderId = saveOrder(store, {
      kind: '销售',
      company: 'Huizhen Forged Wheels Co., Ltd.',
      party: 'KS Rock Trade LLC',
      number: 'HZ-2026-088',
      currency: 'USD',
      amount: '56800.00',
      date: '2026-12-20',
      due: '2027-01-20',
      owner: 'Alice',
      products: '22x10.5 Forged Wheel',
      delivery: '已确认',
      note: 'Ship via Ningbo Port',
      bank: 'Bank of China',
      account: '3890011223344',
      sale: {
        ...emptySale,
        model: 'HZ-F22',
        spec: 'Gloss Black',
        unit: 'pcs',
        quantity: '40',
        price: '1200.00',
        freight: '800.00',
        deposit: '17040.00',
        tradeTerms: 'CIF Dammam',
        destination: 'Dammam, KSA',
        additional: [
          { model: 'HZ-F20', spec: 'Brushed Grey', unit: 'pcs', quantity: '8', price: '1000.00' },
        ],
      },
    });
    const saved = readOrder(store, orderId);

    for (const type of ['quote', 'pi', 'ci', 'pl'] as const) {
      const buf = await buildTradeDocx(saved, {
        type,
        totalCartons: '24',
        netWeightKg: '620',
        grossWeightKg: '680',
        cbm: '2.4',
        hsCode: '87087099',
      });
      expect(buf.subarray(0, 2).toString('utf8')).toBe('PK');
      expect(buf.byteLength).toBeGreaterThan(2000);
    }

    const firstPi = await archiveTradeDoc(dir, saved, { type: 'pi' });
    expect(firstPi.created).toBe(true);
    expect(fs.existsSync(firstPi.file)).toBe(true);

    const dupPi = await archiveTradeDoc(dir, saved, { type: 'pi' });
    expect(dupPi.created).toBe(false);
    expect(dupPi.file).toBe(firstPi.file);
    store.close();
  });
});
