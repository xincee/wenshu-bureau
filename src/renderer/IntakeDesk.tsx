import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  api, fmtDate,
  type IntakeDocKind, type IntakeQueueItem, type IntakeStatus, type IntakeTargetLedger,
} from './api';
import { attempt, Icon, toast } from './ui';
import { useLocale } from './i18n';

const DOC_KIND_LABEL: Record<IntakeDocKind, { zh: string; en: string }> = {
  invoice: { zh: '发票', en: 'Invoice' },
  bank_receipt: { zh: '银行回单', en: 'Bank Slip' },
  contract_order: { zh: '合同 / 订单', en: 'Contract / Order' },
  delivery_note: { zh: '送货 / 入库单', en: 'Delivery / Receipt' },
  expense_receipt: { zh: '费用 / 差旅票据', en: 'Expense Receipt' },
  other: { zh: '其他单据', en: 'Other Doc' },
};

const LEDGER_LABEL: Record<IntakeTargetLedger, { zh: string; en: string }> = {
  trade_order: { zh: '挂载至业务台账订单', en: 'Attach to Trade Order' },
  invoice_archive: { zh: '归档至发票档案库', en: 'Archive to Invoices' },
  expense_claim: { zh: '生成费用报销草稿', en: 'Draft Expense Claim' },
  seal_log: { zh: '回挂公章用印底单', en: 'Link Seal Usage Receipt' },
  none: { zh: '暂未指派台账', en: 'Unassigned' },
};

const STATUS_LABEL: Record<IntakeStatus, { zh: string; en: string }> = {
  pending: { zh: '待确认入账', en: 'Pending' },
  committed: { zh: '已入账', en: 'Committed' },
  skipped: { zh: '已跳过', en: 'Skipped' },
  error: { zh: '异常', en: 'Error' },
};

export function IntakeDesk({
  dataVersion,
  onChanged,
  onJumpToTab,
}: {
  dataVersion: number;
  onChanged: () => Promise<void>;
  onJumpToTab: (tab: 'sales' | 'purchases' | 'invoices' | 'expenses' | 'seals', opts?: { search?: string }) => void;
}) {
  const { bi } = useLocale();
  const [statusFilter, setStatusFilter] = useState<IntakeStatus | 'all'>('pending');
  const [q, setQ] = useState('');
  const [allItems, setAllItems] = useState<IntakeQueueItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [dragOver, setDragOver] = useState(false);

  const load = useCallback(async () => {
    const list = await api.intakeList({ status: 'all' });
    setAllItems(list);
    setSelectedIds((prev) => {
      if (!prev.size) return prev;
      const valid = new Set(list.filter((x) => x.status !== 'committed').map((x) => x.id));
      const next = new Set([...prev].filter((id) => valid.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const refresh = async () => {
    await load();
    await onChanged();
  };

  const kpis = useMemo(() => {
    let pending = 0;
    let highConf = 0;
    let dupCount = 0;
    let committed = 0;
    for (const it of allItems) {
      if (it.status === 'pending' || it.status === 'error') {
        pending += 1;
        if (it.confidence >= 60 && it.targetLedger !== 'none' && !it.duplicateWarning) highConf += 1;
        if (it.duplicateWarning) dupCount += 1;
      } else if (it.status === 'committed') {
        committed += 1;
      }
    }
    return { pending, highConf, dupCount, committed };
  }, [allItems]);

  const visibleItems = useMemo(() => {
    let list = allItems;
    if (statusFilter !== 'all') list = list.filter((it) => it.status === statusFilter);
    const qq = q.trim().toLowerCase();
    if (qq) {
      list = list.filter((it) =>
        [it.fileName, it.party, it.docNo, it.company, it.targetLabel, it.duplicateWarning, it.committedResult]
          .join(' ')
          .toLowerCase()
          .includes(qq),
      );
    }
    return list;
  }, [allItems, statusFilter, q]);

  const enqueuePaths = async (paths: string[]) => {
    if (!paths.length) return;
    const res = await attempt(() => api.intakeEnqueuePaths(paths));
    if (!res) return;
    toast(
      res.errors.length
        ? bi(`导入 ${res.added.length} 份单据（${res.errors.length} 份不支持或失败）`, `Queued ${res.added.length} file(s), ${res.errors.length} failed`)
        : bi(`已智能解析并加入 ${res.added.length} 份单据`, `Analyzed & queued ${res.added.length} document(s)`),
      res.added.length ? 'ok' : 'info',
    );
    setStatusFilter('pending');
    await load();
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    const paths = files.map((f) => String((f as unknown as { path?: string }).path ?? '')).filter(Boolean);
    if (paths.length) await enqueuePaths(paths);
  };

  const jumpAfterCommit = (it: IntakeQueueItem) => {
    if (it.targetLedger === 'invoice_archive') onJumpToTab('invoices', { search: it.docNo || it.party });
    else if (it.targetLedger === 'expense_claim') onJumpToTab('expenses');
    else if (it.targetLedger === 'seal_log') onJumpToTab('seals', { search: it.party });
    else if (it.targetLedger === 'trade_order') onJumpToTab('sales', { search: it.party || it.docNo });
  };

  return (
    <div className="v5-admin-section" data-testid="admin-intake-pane">
      <div className="v5-admin-kpis">
        <div className="v5-admin-kpi">
          <span>{bi('待核对单据', 'Pending Review')}</span>
          <b>{kpis.pending}</b>
        </div>
        <div className="v5-admin-kpi">
          <span>{bi('高置信自动匹配 (≥60%)', 'High-Conf Matches')}</span>
          <b>{kpis.highConf}</b>
        </div>
        <div className="v5-admin-kpi">
          <span>{bi('重复 / 查重预警', 'Duplicate Alerts')}</span>
          <b className={kpis.dupCount > 0 ? 'warn' : ''}>{kpis.dupCount}</b>
        </div>
        <div className="v5-admin-kpi">
          <span>{bi('累计已入账', 'Committed')}</span>
          <b>{kpis.committed}</b>
        </div>
      </div>

      <div
        className={`v5-intake-dropzone ${dragOver ? 'is-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          if (!dragOver) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        data-testid="intake-dropzone"
      >
        <div className="row between center gap wrap">
          <div>
            <b>{bi('批量单据智能识别与多台账匹配队列', 'Batch Document Intake & Multi-Ledger Matching Queue')}</b>
            <div className="muted small">
              {bi(
                '支持拖入或多选 PDF / OFD / XML 数电票 / Word / Excel / 扫描件；自动提取单号、往来方与金额，检测重报，并推荐挂载到业务订单、发票档案、报销草稿或用印底单。',
                'Drop or select PDF, OFD, XML, Office docs, or images; extracts fields locally, checks duplicates, and matches across Trade, Invoices, Expenses, or Seal logs.',
              )}
            </div>
          </div>
          <div className="row gap wrap">
            <button
              className="btn btn-primary btn-sm"
              onClick={async () => {
                const res = await attempt(() => api.intakePickAndEnqueue());
                if (res && (res.added.length || res.errors.length)) {
                  toast(
                    res.errors.length
                      ? bi(`导入 ${res.added.length} 份（${res.errors.length} 份失败）`, `Queued ${res.added.length} (${res.errors.length} failed)`)
                      : bi(`已加入 ${res.added.length} 份单据待匹配`, `Queued ${res.added.length} document(s)`),
                    res.added.length ? 'ok' : 'info',
                  );
                  setStatusFilter('pending');
                  await load();
                }
              }}
              data-testid="intake-pick-files"
            >
              <Icon name="plus" size={14} /> {bi('批量选择单据导入', 'Select Files to Queue')}
            </button>
            <button
              className="btn btn-sm"
              disabled={kpis.highConf === 0}
              onClick={() =>
                attempt(async () => {
                  const res = await api.intakeCommitBatch({ minConfidence: 60 });
                  toast(
                    bi(
                      `批量入账完成：成功 ${res.committed}，跳过 ${res.skipped}，失败 ${res.failed}`,
                      `Batch committed: ${res.committed} ok, ${res.skipped} skipped, ${res.failed} failed`,
                    ),
                    res.committed > 0 ? 'ok' : 'info',
                  );
                  await refresh();
                })
              }
              data-testid="intake-commit-batch"
            >
              <Icon name="play" size={14} /> {bi(`一键入账高置信 (${kpis.highConf})`, `Commit High-Conf (${kpis.highConf})`)}
            </button>
            <button
              className="btn btn-sm"
              disabled={selectedIds.size === 0}
              onClick={() =>
                attempt(async () => {
                  const res = await api.intakeCommitMergedExpense([...selectedIds]);
                  toast(
                    bi(
                      `已合并 ${res.itemCount} 份单据生成报销草稿 ${res.expenseCode}`,
                      `Merged ${res.itemCount} receipts into expense draft ${res.expenseCode}`,
                    ),
                    'ok',
                  );
                  setSelectedIds(new Set());
                  await refresh();
                })
              }
              data-testid="intake-merge-expense"
            >
              {bi(`合并生成 1 张报销单 (${selectedIds.size})`, `Merge Expense (${selectedIds.size})`)}
            </button>
            <button
              className="btn btn-sm"
              onClick={() =>
                attempt(async () => {
                  await api.intakeRematch();
                  toast(bi('已结合最新台账与别名重新匹配全部待处理单据', 'Re-matched all pending documents'), 'ok');
                  await load();
                })
              }
              data-testid="intake-rematch-all"
            >
              {bi('重新匹配', 'Re-match')}
            </button>
            <button
              className="btn btn-sm"
              onClick={() =>
                attempt(async () => {
                  const n = await api.intakeClear(['committed', 'skipped']);
                  toast(bi(`已清理 ${n} 条已处理记录`, `Cleared ${n} completed item(s)`));
                  await load();
                })
              }
              data-testid="intake-clear-done"
            >
              {bi('清理已处理', 'Clear Done')}
            </button>
          </div>
        </div>
      </div>

      <div className="v5-admin-toolbar">
        <input
          className="input input-sm"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={bi('搜文件名、往来方、票号/单号、匹配目标…', 'Search file name, party, doc no, match target…')}
          data-testid="intake-search"
        />
        <div className="tabs">
          {(['pending', 'committed', 'skipped', 'error', 'all'] as const).map((st) => (
            <button
              key={st}
              className={statusFilter === st ? 'on' : ''}
              onClick={() => setStatusFilter(st)}
              data-testid={`intake-filter-${st}`}
            >
              {st === 'all' ? bi('全部', 'All') : bi(STATUS_LABEL[st].zh, STATUS_LABEL[st].en)}
            </button>
          ))}
        </div>
      </div>

      {!visibleItems.length ? (
        <div className="empty-state">
          <Icon name="inbox" size={30} />
          <h3>{bi('当前筛选下没有单据记录', 'No Documents in This View')}</h3>
          <p>{bi('点击「批量选择单据导入」，拖入本地发票/合同/回单文件，或在文件库批量勾选文件后点击「送单据队列」。', 'Click "Select Files to Queue", drop local documents here, or send selected files from the File Library.')}</p>
        </div>
      ) : (
        <div className="v5-intake-list">
          {visibleItems.map((it) => (
            <div key={it.id} className={`v5-cp-card ${it.duplicateWarning ? 'is-dup' : ''}`} data-testid="intake-row">
              <div className="v5-cp-head">
                <div className="row center gap wrap">
                  {it.status !== 'committed' && (
                    <input
                      type="checkbox"
                      checked={selectedIds.has(it.id)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (checked) next.add(it.id);
                          else next.delete(it.id);
                          return next;
                        });
                      }}
                      data-testid="intake-select-cb"
                    />
                  )}
                  <b>{it.fileName}</b>
                  <span className="pill small">{bi(DOC_KIND_LABEL[it.docKind].zh, DOC_KIND_LABEL[it.docKind].en)}</span>
                  <span className={`v5-status-pill ${it.status === 'committed' ? 'is-ok' : it.status === 'error' ? 'is-danger' : it.status === 'skipped' ? '' : 'is-warn'}`}>
                    {bi(STATUS_LABEL[it.status].zh, STATUS_LABEL[it.status].en)}
                  </span>
                  {it.confidence > 0 && (
                    <span className={`v5-status-pill ${it.confidence >= 70 ? 'is-ok' : 'is-warn'}`}>
                      {bi(`置信 ${it.confidence}%`, `${it.confidence}% match`)}
                    </span>
                  )}
                  {it.duplicateWarning && (
                    <span className="v5-status-pill is-danger" data-testid="intake-dup-warn">
                      {it.duplicateWarning}
                    </span>
                  )}
                </div>
                <div className="row center gap wrap">
                  {it.status === 'committed' ? (
                    <>
                      <span className="small muted">{it.committedResult}</span>
                      <button className="btn btn-xs" onClick={() => jumpAfterCommit(it)}>
                        {bi('前往查看台账', 'Open Target')}
                      </button>
                    </>
                  ) : (
                    <>
                      {it.status !== 'skipped' && (
                        <button
                          className="btn btn-sm btn-primary"
                          disabled={it.targetLedger === 'none'}
                          onClick={() =>
                            attempt(async () => {
                              await api.intakeCommit(it.id, { forceDuplicate: false });
                              toast(bi('已成功入账并归档', 'Committed successfully'), 'ok');
                              await refresh();
                            })
                          }
                          data-testid="intake-commit-btn"
                        >
                          {bi('确认入账', 'Commit')}
                        </button>
                      )}
                      {it.duplicateWarning && (
                        <button
                          className="btn btn-sm"
                          onClick={() =>
                            attempt(async () => {
                              await api.intakeCommit(it.id, { forceDuplicate: true });
                              toast(bi('已强制确认入账', 'Force-committed'), 'ok');
                              await refresh();
                            })
                          }
                          data-testid="intake-force-btn"
                        >
                          {bi('强制入账', 'Force Commit')}
                        </button>
                      )}
                      {it.status === 'pending' && (
                        <button
                          className="btn btn-sm"
                          onClick={() => attempt(async () => { await api.intakeUpdate(it.id, { status: 'skipped' }); await load(); })}
                        >
                          {bi('跳过', 'Skip')}
                        </button>
                      )}
                      {it.status === 'skipped' && (
                        <button
                          className="btn btn-sm"
                          onClick={() => attempt(async () => { await api.intakeUpdate(it.id, { status: 'pending' }, true); await load(); })}
                        >
                          {bi('恢复待审', 'Reopen')}
                        </button>
                      )}
                    </>
                  )}
                  <button
                    className="btn btn-xs"
                    onClick={() => attempt(async () => { await api.intakeDelete(it.id); await load(); })}
                  >
                    {bi('删除', 'Remove')}
                  </button>
                </div>
              </div>

              {it.status !== 'committed' ? (
                <div className="v5-intake-fields">
                  <label className="v5-intake-field">
                    <span>{bi('单据类型', 'Doc Type')}</span>
                    <select
                      className="input input-xs"
                      value={it.docKind}
                      onChange={(e) => attempt(async () => { await api.intakeUpdate(it.id, { docKind: e.target.value as IntakeDocKind }, true); await load(); })}
                    >
                      {(Object.keys(DOC_KIND_LABEL) as IntakeDocKind[]).map((k) => (
                        <option key={k} value={k}>{bi(DOC_KIND_LABEL[k].zh, DOC_KIND_LABEL[k].en)}</option>
                      ))}
                    </select>
                  </label>
                  <label className="v5-intake-field">
                    <span>{bi('往来单位', 'Counterparty')}</span>
                    <input
                      className="input input-xs"
                      defaultValue={it.party}
                      key={`party-${it.id}-${it.updatedAt}`}
                      onBlur={(e) => {
                        if (e.target.value !== it.party) {
                          void attempt(async () => { await api.intakeUpdate(it.id, { party: e.target.value }, true); await load(); });
                        }
                      }}
                    />
                  </label>
                  <label className="v5-intake-field">
                    <span>{bi('单号 / 票号', 'Doc / Invoice No')}</span>
                    <input
                      className="input input-xs mono"
                      defaultValue={it.docNo}
                      key={`no-${it.id}-${it.updatedAt}`}
                      onBlur={(e) => {
                        if (e.target.value !== it.docNo) {
                          void attempt(async () => { await api.intakeUpdate(it.id, { docNo: e.target.value }, true); await load(); });
                        }
                      }}
                    />
                  </label>
                  <label className="v5-intake-field">
                    <span>{bi('单据日期', 'Date')}</span>
                    <input
                      className="input input-xs"
                      type="date"
                      value={it.docDate}
                      onChange={(e) => attempt(async () => { await api.intakeUpdate(it.id, { docDate: e.target.value }); await load(); })}
                    />
                  </label>
                  <label className="v5-intake-field">
                    <span>{bi('币种', 'Cur')}</span>
                    <input
                      className="input input-xs mono"
                      style={{ width: 64 }}
                      defaultValue={it.currency}
                      key={`cur-${it.id}-${it.updatedAt}`}
                      onBlur={(e) => {
                        if (e.target.value !== it.currency) {
                          void attempt(async () => { await api.intakeUpdate(it.id, { currency: e.target.value }, true); await load(); });
                        }
                      }}
                    />
                  </label>
                  <label className="v5-intake-field">
                    <span>{bi('金额', 'Amount')}</span>
                    <input
                      className="input input-xs mono"
                      defaultValue={it.amount}
                      key={`amt-${it.id}-${it.updatedAt}`}
                      onBlur={(e) => {
                        if (e.target.value !== it.amount) {
                          void attempt(async () => { await api.intakeUpdate(it.id, { amount: e.target.value }, true); await load(); });
                        }
                      }}
                    />
                  </label>
                  <label className="v5-intake-field grow">
                    <span>{bi('入账去向', 'Target Ledger')}</span>
                    <select
                      className="input input-xs"
                      value={it.targetLedger}
                      onChange={(e) =>
                        attempt(async () => {
                          await api.intakeUpdate(it.id, { targetLedger: e.target.value as IntakeTargetLedger });
                          await load();
                        })
                      }
                      data-testid="intake-target-select"
                    >
                      {(Object.keys(LEDGER_LABEL) as IntakeTargetLedger[]).map((k) => (
                        <option key={k} value={k}>{bi(LEDGER_LABEL[k].zh, LEDGER_LABEL[k].en)}</option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : (
                <div className="muted small">
                  {it.party && `${it.party} · `}
                  {it.docNo && `#${it.docNo} · `}
                  {it.amount && `${it.currency} ${it.amount} · `}
                  {fmtDate(it.updatedAt, true)}
                </div>
              )}

              {it.candidates.length > 0 && it.status !== 'committed' && (
                <div className="row center gap wrap" style={{ marginTop: 4 }}>
                  <span className="small muted">{bi('推荐候选：', 'Suggestions:')}</span>
                  {it.candidates.map((c, idx) => {
                    const active = it.targetLedger === c.ledger && it.targetId === c.targetId;
                    return (
                      <button
                        key={`${c.ledger}:${c.targetId}:${idx}`}
                        type="button"
                        className={`btn btn-xs ${active ? 'btn-primary' : ''}`}
                        title={c.reasons.join(' · ')}
                        onClick={() =>
                          attempt(async () => {
                            await api.intakeUpdate(it.id, {
                              targetLedger: c.ledger,
                              targetId: c.targetId,
                              targetLabel: c.label,
                            });
                            await load();
                          })
                        }
                        data-testid="intake-candidate-btn"
                      >
                        [{c.score}%] {c.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {it.errorMessage && <div className="small err" style={{ marginTop: 4 }}>{it.errorMessage}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
