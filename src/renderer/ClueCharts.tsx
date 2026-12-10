import React, { useMemo, useState } from 'react';
import { clueCharts, type ClueNoteGroup } from '../core/clue-layout';
import type { ClueDocType, ClueKind, ClueQuote } from '../core/clue-types';
import type { BoardItem } from '../core/projects';
import type { FileRow } from '../core/store';
import { biText } from './i18n';
import { Modal } from './ui';

const KINDS: Record<ClueKind, string> = {
  价格: 'Price', 交期: 'Delivery', 质量: 'Quality', 条款: 'Terms', 资质: 'Credentials', 风险: 'Risk', 承诺: 'Commitments', 数字: 'Figures', 其它: 'Other',
};
const TYPES: Record<ClueDocType, string> = {
  报价单: 'Quotation', 合同: 'Contract', 邮件: 'Email', 质检报告: 'Inspection report', 发票: 'Invoice', 聊天记录: 'Chat',
  会议纪要: 'Meeting notes', 图片证照: 'Certificate image', 表格数据: 'Table', 其它: 'Other',
};

export function clueKindLabel(kind: ClueKind) { return biText(kind, KINDS[kind]); }
export function clueDocLabel(kind: ClueDocType) { return biText(kind, TYPES[kind]); }

export function clueLocation(quote: ClueQuote) {
  if (quote.table) return quote.table;
  return quote.page
    ? biText(`第 ${quote.page} 页 · 第 ${quote.line} 行`, `Page ${quote.page} · line ${quote.line}`)
    : biText(`提取文字第 ${quote.line} 行`, `Indexed text, line ${quote.line}`);
}

export function ClueNoteGroups({ groups }: { groups: ClueNoteGroup[] }) {
  return <>{groups.map((g) => (
    <div key={g.id} className="clue-note-group" data-testid="clue-note-group"
      style={{ left: g.x, top: g.y, width: g.w, height: g.h }}>
      <span>{clueKindLabel(g.topic)} <small>{g.items.length}</small></span>
    </div>
  ))}</>;
}

function QuoteButton({ quote, file, onOpen }: { quote: ClueQuote; file?: FileRow; onOpen: (fileId: number) => void }) {
  return <button className="clue-chart-source" onClick={() => onOpen(quote.fileId)} title={quote.snippet} disabled={!file}>
    <span>{file?.name ?? biText('出处缺失', 'Source unavailable')}</span>
    <small>{clueLocation(quote)} ↗</small>
  </button>;
}

export function ClueCharts({ items, files, onOpen, onClose }: {
  items: BoardItem[]; files: Map<number, FileRow>; onOpen: (fileId: number) => void; onClose: () => void;
}) {
  const data = useMemo(() => clueCharts(items, files), [items, files]);
  const [tab, setTab] = useState<'categories' | 'timeline' | 'compare'>('categories');
  const categoriesMax = Math.max(1, ...data.categories.map(([, count]) => count));
  return (
    <Modal width={720} title={biText('证物图表', 'Evidence charts')} onClose={onClose}>
      <div className="clue-chart-body">
        <div className="tabs">{([
          ['categories', biText('资料分类', 'Document types')], ['timeline', biText('时间线', 'Timeline')], ['compare', biText('数值对比', 'Comparisons')],
        ] as const).map(([key, label]) => <button key={key} className={tab === key ? 'on' : ''} onClick={() => setTab(key)}>{label}</button>)}</div>
        {tab === 'categories' && (data.categories.length
          ? <div className="clue-chart-bars">{data.categories.map(([kind, count]) =>
            <div className="clue-chart-row" key={kind}><span>{clueDocLabel(kind)}</span>
              <div className="clue-chart-track"><i style={{ width: `${count / categoriesMax * 100}%` }} /></div><b>{count}</b>
            </div>)}</div>
          : <p className="muted">{biText('识别文件后，这里会按资料类型统计。', 'Document types appear after files are analyzed.')}</p>)}
        {tab === 'timeline' && (data.timeline.length
          ? <ol className="clue-chart-timeline">{data.timeline.map(({ date, quote }) =>
            <li key={quote.itemId}><time>{date}</time><QuoteButton quote={quote} file={files.get(quote.fileId)} onOpen={onOpen} /></li>)}</ol>
          : <p className="muted">{biText('时间线使用证物中有出处的日期。', 'The timeline uses dates verified in source documents.')}</p>)}
        {tab === 'compare' && (data.comparisons.length
          ? data.comparisons.map((rows) => {
            const { metric, unit } = rows[0];
            const low = Math.min(0, ...rows.map((m) => m.value));
            const high = Math.max(0, ...rows.map((m) => m.value));
            const range = high - low || 1;
            return <section key={JSON.stringify([metric, unit])}>
              <h4>{metric} <small>{unit}</small></h4>
              <div className="clue-chart-bars">{rows.map((m) => <div className="clue-chart-row" key={`${m.quote.fileId}-${m.value}`}>
                <QuoteButton quote={m.quote} file={files.get(m.quote.fileId)} onOpen={onOpen} />
                <div className="clue-chart-track"><i style={{ marginLeft: `${(Math.min(0, m.value) - low) / range * 100}%`, width: `${Math.abs(m.value) / range * 100}%` }} /></div>
                <b>{m.value.toLocaleString()} {unit}</b>
              </div>)}</div>
            </section>;
          })
          : <p className="muted">{biText('两份资料中出现相同指标和单位后，会自动生成对比。', 'Comparisons require the same metric and unit in at least two source documents.')}</p>)}
      </div>
    </Modal>
  );
}
