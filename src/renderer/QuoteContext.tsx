import React from 'react';
import type { Report } from '../core/lattice';
import {sourceLocation} from '../core/source-position';
import { citationStart, citationContexts, type Citation } from '../core/lattice-evidence';

export function QuoteContext({ report, citation }: { report: Report; citation: Citation }) {
  const sources = report.sources.filter((s) => s.id === citation.ref);
  const source = sources.length === 1 && sources[0].layer !== '问题' ? sources[0] : undefined;
  const at=source && citationStart(source.text,citation);
  const matches = citationContexts(source?.text ?? '', citation.quote);
  if (!matches.length) return <small>无法在快照中定位引文</small>;
  const warnings = matches.filter((m) => m.warning);
  return (
    <>
      {citation.start!==undefined && <small>{source && at!==undefined
        ? '编号引文 · '+(sourceLocation(source,at,citation.quote) ?? '快照第 '+(Array.from(source.text.slice(0,at)).length+1)+' 字')
        : '编号位置已失效，需重新核对'}</small>}
      {warnings.length > 0 && <div style={{ color: 'var(--warn)' }}>有 {warnings.length} 处需复核限定条件</div>}
      <details className="lg-context">
        <summary>上下文 · {matches.length} 处</summary>
        {matches.map((m, i) => (
          <p key={i}>
            {m.warning && <strong>{m.warning} · </strong>}
            {m.before}<mark>{m.excerpt}</mark>{m.after}
          </p>
        ))}
      </details>
    </>
  );
}
