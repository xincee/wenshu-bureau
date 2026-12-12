import { metricOverview, type MetricLocation } from '../core/analysis-metrics';
import React, { useState } from 'react';
import type { Report } from '../core/lattice';
import { citationKey } from '../core/lattice-evidence';

export function AnalysisMap({ report, jump, jumpQuote }: {
  report: Report;
  jumpQuote: (ref: string, quote: string, trigger: HTMLButtonElement) => void;
  jump: (ref: string, trigger: HTMLButtonElement, location?: MetricLocation) => void;
}) {
  const [active, setActive] = useState(0);
  const { charts: metrics, notes } = React.useMemo(() => metricOverview(report), [report]);
  const rows = report.rows;
  const links = rows.map(row => [
    ...row.citations.map(c => ({ ...c, opposing: false })),
    ...(row.counterCitations ?? []).map(c => ({ ...c, opposing: true })),
  ]);
  const sources = report.sources.filter(s => s.layer !== '问题').map(s => {
    const refs = links.map(group => group.filter(c => c.ref === s.id && citationKey(c.quote) &&
      citationKey(s.text).includes(citationKey(c.quote))));
    return { ...s, refs, count: refs.filter(group => group.length).length };
  });
  const name = (i: number) => report.models.find(m => m.id === rows[i].model)?.name ?? '要点';
  const related = metrics.flatMap(([metric, points]) => {
    const current = points.filter(p => p.indices.includes(active));
    return points.filter(p => current.some(c => c.ref !== p.ref))
      .flatMap(p => p.indices.filter(index => index !== active).map(index => ({ ...p, index, metric })));
  });
  const linked = sources.filter(s => s.refs[active]?.length);
  if (!rows.length) return null;
  return <section className="am" data-testid="analysis-map">
    <h4>重要信息 · {rows.length} 条</h4>
    <div className="am-list">
      {rows.map((r, i) => <button type="button" key={i} aria-pressed={active === i} onClick={() => setActive(i)}>
        <b>{i + 1} · {name(i)}</b><span>{r.judgment}</span>
      </button>)}
    </div>
    {metrics.map(([key, points]) => {
      const max = Math.max(...points.map(p => p.value)) || 1;
      return <details key={key} open data-testid="metric-chart">
        <summary>原文数值对照 · {key}</summary>
        <p className="lg-caption">按原文同名同单位列示，请核对时间、对象和统计口径。</p>
        {points.map((p, i) => <button key={i} type="button" data-metric={p.ref + ':' + p.location.start} className="am-bar am-value" onClick={e => jump(p.ref, e.currentTarget, p.location)}>
          <span title={p.quote}>{p.ref} · {p.caption.before}<b className="metric-amount">{p.caption.amount}</b>{p.caption.after}</span>
          <span aria-hidden="true"><i style={{ width: p.value / max * 100 + '%' }} /></span>
        </button>)}
      </details>;
    })}
    {!!notes.length && <details data-testid="metric-notes">
      <summary>仅列原文 · {notes.length} 项未绘图</summary>
      {notes.map((note, i) => <p key={i}>
        <button type="button" className="lg-link" onClick={e => jump(note.ref, e.currentTarget, note.location)}>{note.ref}</button>
        {' '}<b>{note.reason}</b>　{note.quote}
      </p>)}
    </details>}
    <details open>
      <summary>内容连线 · 第 {active + 1} 条关联 {linked.length} 份资料</summary>
      <div className="am-tree">
        <strong>{rows[active].judgment}</strong>
        {linked.map(s => <div key={s.id} className="am-node">
          <button type="button" className="lg-link" onClick={e => jump(s.id, e.currentTarget)}>查看原文 · {s.id}</button>
          {s.refs[active].map((c, i) => <p key={i}><b className={c.opposing ? 'warn-text' : ''}>{c.opposing ? '反向' : '支持'}引文　</b>{c.quote}
            {s.compareAt && <button type="button" className="lg-link" onClick={e => jumpQuote(c.ref, c.quote, e.currentTarget)}>定位引文</button>}
          </p>)}
          {s.refs.map((refs, i) => i !== active && !!refs.length &&
            <button type="button" className="am-peer" key={i} onClick={() => setActive(i)}>
              共用 {s.id} · 第 {i + 1} 条　{rows[i].judgment}
            </button>)}
        </div>)}
        {related.map((p, i) => <button key={i} type="button" className="am-peer" onClick={() => setActive(p.index)}>
          同指标 · {p.metric} · {p.ref} · 第 {p.index + 1} 条　{rows[p.index].judgment}
        </button>)}
        {!linked.length && <p>暂无匹配原文，不能建立资料连线。</p>}
      </div>
      <p className="lg-caption">连线表示引用、共用资料或同名指标，不能据此推断因果。请核对原文是否支持判断。</p>
      <p>下一步 · {rows[active].check}</p>
    </details>
    <details>
      <summary>资料引用分布 · {sources.length} 份资料</summary>
      <p className="lg-caption">每份资料被几条信息引用，含反向引文。共用资料不代表因果或独立佐证。</p>
      {sources.map(s => <button key={s.id} type="button" className="am-bar" onClick={e => jump(s.id, e.currentTarget)}>
        <span>{s.id} · {s.text.slice(0, 32)}</span>
        <span aria-hidden="true"><i style={{ width: s.count / rows.length * 100 + '%' }} /></span>
        <b>{s.count} 条</b>
      </button>)}
    </details>
  </section>;
}
