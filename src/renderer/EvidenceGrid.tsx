import React, { useEffect, useRef, useState } from 'react';
import { evidenceGrid } from '../core/lattice-evidence';
import type { Report } from '../core/lattice';

export function EvidenceGrid({ report, jump }: { report: Report; jump: (id: string, trigger: HTMLButtonElement) => void }) {
  const [selected, setSelected] = useState<{ id: string; column: number }>();
  const [filter, setFilter] = useState('全部');
  const inspector = useRef<HTMLTableCellElement>(null);
  useEffect(() => {
    if (selected) inspector.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);
  const grid = evidenceGrid(report.rows, report.sources);
  const visible = grid.materials.filter((m) => {
    if (filter === '多视角共用') return m.used > 1;
    if (filter === '含反向引文') return m.cells.some((c) => c.counter.length);
    if (filter === '未引用') return m.used === 0;
    return true;
  });
  const name = (id: string) => report.models.find((m) => m.id === id)?.name ?? id;
  if (!grid.materials.length) return null;
  return (
    <details className="lg-grid">
      <summary>证据分布 · {grid.materials.length} 份资料 · {grid.shared} 份多视角共用 · {grid.unused} 份未引用</summary>
      <p>点击色块查看引文。方向对应各自的判断，引用次数不代表可信度。</p>
      {!!grid.unsupported.length && <p>缺少支持引文 · {grid.unsupported.map(name).join('、')}</p>}
      <div className="lg-filters" role="group" aria-label="筛选证据分布">
        {['全部', '多视角共用', '含反向引文', '未引用'].map((option) => (
          <button className="btn btn-sm" type="button" key={option} aria-pressed={filter === option}
            onClick={() => { setSelected(undefined); setFilter(option); }}>{option}</button>
        ))}
        <span role="status">{visible.length ? '显示 ' + visible.length + ' 份' : '没有符合条件的资料'}</span>
      </div>
      <div hidden={!visible.length} className="lg-grid-scroll" tabIndex={0} role="region" aria-label="按资料查看引文方向">
        <table aria-label="资料与思维视角" style={{ minWidth: 80 + report.rows.length * 110 }}>
          <thead>
            <tr>
              <th scope="col">资料</th>
              {report.rows.map((r) => <th key={r.model} scope="col">{name(r.model)}</th>)}
            </tr>
          </thead>
          <tbody>
            {visible.map(({ id, cells }) => {
              const active = selected?.id === id ? cells[selected.column] : undefined;
              return (
                <React.Fragment key={id}>
                  <tr>
                    <th scope="row">
                      <button type="button" className="lg-link" aria-label={'定位资料 ' + id} onClick={e => jump(id, e.currentTarget)}>{id}</button>
                    </th>
                    {cells.map((cell, column) => (
                      <td key={cell.model}>
                        {cell.label === '未引用' ? <span>未引用</span> : (
                          <button type="button" data-direction={cell.label} aria-expanded={active === cell}
                            aria-label={[id, name(cell.model), cell.label].join(' ')}
                            onClick={() => setSelected(active === cell ? undefined : { id, column })}>
                            {cell.label}
                          </button>
                        )}
                      </td>
                    ))}
                  </tr>
                  {active && selected && (
                    <tr>
                      <td ref={inspector} colSpan={cells.length + 1} className="lg-inspect">
                        <strong>{name(active.model)} · {report.rows[selected.column].judgment}</strong>
                        {active.support.map((q) => <p key={'s' + q}>支持　“{q}”</p>)}
                        {active.counter.map((q) => <p key={'c' + q}>反向　“{q}”</p>)}
                        <button type="button" className="lg-link" onClick={e => jump(id, e.currentTarget)}>查看 {id} 原文</button>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
