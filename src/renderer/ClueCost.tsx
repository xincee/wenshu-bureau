import React, { useState } from 'react';
import { freightThreshold, sourcePrices, type TableRow } from '../core/clue-table';
import type { ClueQuote } from '../core/clue-types';
import { biText as tr } from './i18n';
import { clueLocation } from './ClueCharts';

export function rowLabel(row: TableRow) {
  return [row.supplier || row.name, row.model, row.tier, row.order].filter(Boolean).join(' · ');
}

export function ClueCost({ rows, onOpen }: { rows: TableRow[]; onOpen: (id: number) => void }) {
  const options = rows.filter((r) => r.cells.price?.length);
  const [aId, setA] = useState(options[0]?.id ?? ''),
    [bId, setB] = useState(options[1]?.id ?? '');
  const left = options.find((r) => r.id === aId),
    right = options.find((r) => r.id === bId);
  if (options.length < 2)
    return (
      <p>
        {tr(
          '先分析两份有单价的报价，再来试算到货成本。',
          'Analyze two quotes with unit prices to compare landed costs.'
        )}
      </p>
    );
  return (
    <>
      <div className="clue-input-grid">
        {[
          [aId, setA, tr('A · 运费待估', 'A · variable freight')],
          [bId, setB, tr('B · 对照报价', 'B · reference quote')],
        ].map((item, i) => (
          <label key={i}>
            {String(item[2])}
            <select
              className="input"
              aria-label={String(item[2])}
              value={String(item[0])}
              onChange={(e) => (item[1] as typeof setA)(e.target.value)}
            >
              {options.map((r) => (
                <option key={r.id} value={r.id}>
                  {rowLabel(r)} — {r.name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {left && right && left.id !== right.id ? (
        <Scenario key={JSON.stringify([aId, bId])} left={left} right={right} onOpen={onOpen} />
      ) : (
        <p>{tr('请选择两条不同的报价。', 'Select two different quotation rows.')}</p>
      )}
    </>
  );
}

function Scenario({ left, right, onOpen }: { left: TableRow; right: TableRow; onOpen: (id: number) => void }) {
  const prices = [left, right].map((row) => {
    const values = sourcePrices(row);
    return values.length && values.every((p) => p.unit === values[0].unit && p.value === values[0].value)
      ? values[0]
      : undefined;
  });
  const [a, setA] = useState(String(prices[0]?.value ?? '')),
    [b, setB] = useState(String(prices[1]?.value ?? ''));
  const sharedQty = left.tier === right.tier ? /^(\d+)(?:只|件|套|pcs)$/i.exec(left.tier)?.[1] : '';
  const [qty, setQty] = useState(sharedQty ?? ''),
    [otherA, setOtherA] = useState('0'),
    [otherB, setOtherB] = useState('0');
  const [confirmed, setConfirmed] = useState(false),
    [currency, setCurrency] = useState(prices[0]?.unit.split('/')[0]?.toUpperCase() || 'CNY');
  const [normalized, setNormalized] = useState(false);
  const mixed = !!prices[0] && !!prices[1] && prices[0].unit !== prices[1].unit;
  const numeric = (v: string) => (/^\d+(?:\.\d{1,2})?$/.test(v.trim()) ? Number(v) : NaN);
  const n = numeric(qty),
    amount = freightThreshold(numeric(a), numeric(b), n, numeric(otherA), numeric(otherB));
  const format = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  const inputs = [
    [tr('A 单价', 'A unit price'), a, setA],
    [tr('B 单价', 'B unit price'), b, setB],
    [tr('采购数量', 'Order quantity'), qty, setQty],
    [tr('A 其他费用总额（不含待估运费）', 'A extras excluding variable freight'), otherA, setOtherA],
    [tr('B 额外费用总额（含另付运费）', 'B extras including separate freight'), otherB, setOtherB],
  ] as const;
  const proof = (q: ClueQuote) => (
    <button className="link" onClick={() => onOpen(q.fileId)}>
      {clueLocation(q)} ↗
    </button>
  );
  return (
    <section className="clue-scenario">
      <details>
        <summary>{tr('核对两份报价原文', 'Check both source quotes')}</summary>
        {[left, right].map((r, i) => (
          <div key={r.id}>
            <strong>
              {i === 0 ? 'A' : 'B'} · {rowLabel(r)}
            </strong>
            {[...(r.cells.price ?? []), ...(r.cells.freight ?? [])]
              .filter((q, i, a) => a.indexOf(q) === i)
              .map((q, j) => (
                <p key={j}>
                  {q.snippet} {proof(q)}
                </p>
              ))}
          </div>
        ))}
      </details>
      {mixed && (
        <label className="form-row checkbox">
          <input
            type="checkbox"
            checked={normalized}
            onChange={(e) => {
              setNormalized(e.target.checked);
              setA('');
              setB('');
              setConfirmed(false);
            }}
          />
          {tr(
            '两份原价的币种或单位不同，手动填写已换算单价',
            'Original currencies or units differ. Enter converted prices manually.'
          )}
        </label>
      )}
      <div className="clue-input-grid">
        {inputs.map(([label, value, update], i) => (
          <label key={label}>
            {label}
            <input
              className="input"
              type="number"
              min="0"
              step={i === 2 ? '1' : '0.01'}
              value={value}
              disabled={mixed && !normalized}
              onChange={(e) => {
                update(e.target.value);
                setConfirmed(false);
              }}
            />
          </label>
        ))}
        <label>
          {tr('试算币种', 'Scenario currency')}
          <input
            className="input"
            value={currency}
            maxLength={12}
            onChange={(e) => {
              setCurrency(e.target.value);
              setA('');
              setB('');
              setConfirmed(false);
            }}
          />
        </label>
      </div>
      <label className="form-row checkbox">
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        {tr(
          '已核对型号、数量档位、税费、币种、计价单位和收货地，A 单价不含待估运费。',
          'I checked product, tier, tax, currency, unit and destination. A excludes variable freight.'
        )}
      </label>
      {confirmed && amount !== undefined && currency.trim() && (!mixed || normalized) ? (
        <div className="clue-result" role="status">
          <strong>
            {amount < 0
              ? tr('A 在零运费时已经更贵', 'A already costs more at zero freight')
              : tr('A 的运费持平点', 'Break-even freight for A')}{' '}
            · {format(Math.abs(amount))} {currency}
          </strong>
          <p>
            ({b} − {a}) × {qty} + {otherB} − {otherA} = {format(amount)} {currency}
          </p>
          <p>
            {amount < 0
              ? tr(
                  'A 需要至少抵消该差额才有机会持平。',
                  'A would need a reduction of at least this amount to match B.'
                )
              : tr(
                  'A 的总运费低于此值时 A 到货成本较低，超过时 B 较低。',
                  'Below this freight amount A costs less delivered. Above it B costs less.'
                )}
          </p>
        </div>
      ) : (
        <p className="muted">
          {tr(
            '填好两份单价、正整数数量与费用，再确认比较条件。',
            'Enter the prices, a whole positive quantity and charges, then confirm the assumptions.'
          )}
        </p>
      )}
    </section>
  );
}
