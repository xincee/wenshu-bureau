import React, { useMemo, useState } from 'react';
import { sameSource } from '../core/clue-revisions';
import { comparisonRows, columns, fields, inquiry, type Field, type TableRow } from '../core/clue-table';
import { clueFingerprint, type InquiryRecord } from '../core/clue-types';
import type { BoardEdge, BoardItem } from '../core/projects';
import type { Decision } from '../core/decision';
import type { FileRow } from './api';
import { biText as tr } from './i18n';
import { Modal, toast } from './ui';
import { clueLocation } from './ClueCharts';
import { ClueVersions } from './ClueVersions';
import { ClueCost, rowLabel } from './ClueCost';

export function ClueComparison({
  projectId,
  items,
  edges,
  files,
  decision,
  history,
  readOnly,
  onRecord,
  onOpen,
  onFocus,
  onThread,
  onClose,
}: {
  projectId: number;
  items: BoardItem[];
  edges: BoardEdge[];
  files: Map<number, FileRow>;
  decision: Decision | null;
  history: InquiryRecord[];
  readOnly: boolean;
  onRecord: (records: InquiryRecord[]) => Promise<void>;
  onOpen: (id: number) => void;
  onFocus: (id: string) => void;
  onThread: (id: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState('matrix');
  const [cell, setCell] = useState<{ id: string; field: Field } | null>(null);
  const docs = useMemo(
    () =>
      items.flatMap((i) => {
        const x = i.meta?.clueExtract,
          f = files.get(i.fileId ?? 0);
        if (!x || !f || x.fingerprint !== clueFingerprint(f) || !x.entries) return [];
        return [
          {
            id: i.id,
            name: f.name,
            entries: x.entries,
            partial:
              !!x.tableLimited ||
              !!(x.coverage && x.coverage.read < x.coverage.blocks) ||
              !!x.coverage?.limited ||
              !!x.coverage?.unavailablePages.length,
            reply: x.docType === '邮件' || f.ext === 'eml' || /补充|回复|reply/i.test(f.name),
          },
        ];
      }),
    [items, files]
  );
  const rows = useMemo(() => comparisonRows(docs), [docs]);
  const selected = rows.find((r) => r.id === cell?.id);
  const detail = selected && cell ? (selected.cells[cell.field] ?? []) : [];
  const linked =
    cell && detail.length
      ? edges.filter(
          (e) =>
            e.meta?.relationType === '矛盾冲突' &&
            e.meta.status !== 'rejected' &&
            e.meta.quotes?.some((q) => detail.some((p) => sameSource(q, p)))
        )
      : [];
  const unseen = items.filter((i) => i.type === 'file').length - docs.length;
  return (
    <Modal
      width={1000}
      className="clue-reading-modal clue-comparison"
      title={tr('条款对照', 'Clause comparison')}
      onClose={onClose}
    >
      <div className="tabs">
        {[
          ['matrix', '对照表', 'Comparison'],
          ['questions', '追问清单', 'Follow-ups'],
          ['versions', '版本影响', 'Version impact'],
          ['cost', '成本试算', 'Cost scenario'],
        ].map(([key, cn, en]) => (
          <button
            key={key}
            className={tab === key ? 'on' : ''}
            aria-pressed={tab === key}
            onClick={() => {
              setTab(key);
              setCell(null);
            }}
          >
            {tr(cn, en)}
          </button>
        ))}
      </div>
      {tab === 'matrix' && (
        <>
          {unseen > 0 && (
            <p className="muted">
              {tr('待分析或待更新的文件', 'Files awaiting analysis or refresh')} · {unseen}　
              {tr('可在线索墙点击「AI 整理」。', 'Use Organize with AI on the board.')}
            </p>
          )}
          {rows.length ? (
            <div className="clue-table-scroll">
              <table className="clue-matrix">
                <caption>
                  {tr(
                    '按资料中的供应商、型号和数量档位比较。点击单元格核对出处。',
                    'Compare suppliers, models and quantity tiers. Select a cell to inspect its sources.'
                  )}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{tr('方案 / 资料', 'Offer / source')}</th>
                    {columns.map((k) => (
                      <th scope="col" key={k}>
                        {tr(fields[k][0], fields[k][1])}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <th scope="row">
                        {rowLabel(r)}
                        {r.name !== rowLabel(r) && <small>{r.name}</small>}
                      </th>
                      {columns.map((k) => {
                        const qs = r.cells[k] ?? [];
                        return (
                          <td key={k}>
                            <button
                              className={'clue-cell' + (!qs.length ? ' empty' : '')}
                              aria-pressed={r.id === cell?.id && k === cell.field}
                              onClick={() => setCell({ id: r.id, field: k })}
                            >
                              <span>
                                {qs[0]?.snippet ||
                                  (r.partial ? tr('先核原件', 'Check original') : tr('待补充', 'To clarify'))}
                              </span>
                              {qs.length > 1 && (
                                <small>
                                  +{qs.length - 1} {tr('条出处', 'sources')}
                                </small>
                              )}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>
              {tr(
                '对照表从已整理资料中提取单价、运费、交付、付款和质保。请添加相关报价、合同或补充邮件。',
                'Add quotations, contracts or replies with price, freight, delivery, payment or warranty terms.'
              )}
            </p>
          )}
          {selected && cell && (
            <section className="clue-cell-detail">
              <h4>
                {rowLabel(selected)} · {tr(fields[cell.field][0], fields[cell.field][1])}
              </h4>
              {detail.map((q, i) => (
                <p key={i}>
                  {q.columnLabel && q.columnLabel + ' · '}
                  {q.snippet}{' '}
                  <button className="link" onClick={() => onOpen(q.fileId)}>
                    {files.get(q.fileId)?.name} · {clueLocation(q)} ↗
                  </button>
                </p>
              ))}
              {!detail.length && (
                <p>
                  {selected.partial
                    ? tr('请先核对尚未读取的内容。', 'Review unread content first.')
                    : inquiry(selected, cell.field)}
                </p>
              )}
              {linked.map((e) => (
                <button key={e.id} className="btn" onClick={() => onThread(e.id)}>
                  {tr('核对冲突', 'Review conflict')} · {e.label}
                </button>
              ))}
            </section>
          )}
        </>
      )}
      {tab === 'questions' && <Inquiries rows={rows} history={history} readOnly={readOnly} onRecord={onRecord} />}
      {tab === 'versions' && (
        <ClueVersions
          projectId={projectId}
          items={items}
          edges={edges}
          files={files}
          decision={decision}
          onFocus={onFocus}
          onOpen={onOpen}
        />
      )}
      {tab === 'cost' && <ClueCost rows={rows} onOpen={onOpen} />}
    </Modal>
  );
}

function Inquiries({
  rows,
  history,
  readOnly,
  onRecord,
}: {
  rows: TableRow[];
  history: InquiryRecord[];
  readOnly: boolean;
  onRecord: (records: InquiryRecord[]) => Promise<void>;
}) {
  const [copied, setCopied] = useState(''),
    [busy, setBusy] = useState(false);
  const groups = new Map<string, { row: TableRow; field: Field; question: string }[]>();
  for (const row of rows) {
    if (row.partial) continue;
    for (const field of columns) {
      const question = inquiry(row, field);
      if (!question) continue;
      const name = row.supplier || row.name;
      const group = groups.get(name) ?? [];
      group.push({ row, field, question });
      groups.set(name, group);
    }
  }
  return (
    <div className="clue-inquiries">
      {rows.some((r) => r.partial) && (
        <p>
          {tr(
            '提取不完整的资料请先核对原件，再向对方追问。',
            'Check partially extracted documents before asking the counterparty.'
          )}
        </p>
      )}
      {!groups.size && <p>{tr('当前没有可直接生成的追问。', 'No follow-up questions are ready.')}</p>}
      {[...groups].map(([name, group]) => {
        const message =
          name +
          '，您好！请协助确认以下事项：\n' +
          group
            .map(
              ({ row, question }, i) =>
                i + 1 + '. ' + [row.model, row.tier, row.order].filter(Boolean).join(' ') + ' ' + question
            )
            .join('\n');
        return (
          <section key={name}>
            <h4>{name}</h4>
            <textarea
              className="input"
              aria-label={tr('追问文稿', 'Follow-up draft') + ' ' + name}
              rows={Math.min(8, group.length + 2)}
              readOnly
              value={message}
            />
            <button
              className="btn"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await navigator.clipboard.writeText(message);
                  setCopied(name);
                  if (!readOnly)
                    await onRecord(
                      group.map(({ row, field, question }) => ({ rowId: row.id, field, question, at: Date.now() }))
                    );
                } catch (e) {
                  toast(
                    tr(
                      '复制或记录失败，可选中文稿手动复制。',
                      'Copy or save failed. Select the draft to copy manually.'
                    ),
                    'error'
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              {copied === name ? tr('已复制', 'Copied') : tr('复制追问', 'Copy questions')}
            </button>
          </section>
        );
      })}
      {!!history.length && (
        <details>
          <summary>
            {tr('追问记录', 'Question history')} · {history.length}
          </summary>
          {history.map((q, i) => {
            const row = rows.find((r) => r.id === q.rowId);
            const state =
              !row || row.partial
                ? tr('待核对资料', 'Check source')
                : inquiry(row, q.field)
                  ? tr('待补充', 'Awaiting details')
                  : tr('已找到补充依据', 'Supporting evidence found');
            return (
              <p key={i}>
                {new Date(q.at).toLocaleDateString()} · {row ? rowLabel(row) + ' · ' : ''}
                {q.question} <strong>{state}</strong>
              </p>
            );
          })}
        </details>
      )}
    </div>
  );
}
