import React, { useEffect, useState } from 'react';
import { api } from './api';
import type { InvoiceClaimInfo, InvoiceDirection, InvoiceRecord } from '../core/invoices';
import type { TradeView } from '../core/trade-types';
import { useLocale } from './i18n';
import { finishOcr, tradeOcr } from './trade-ocr';
import { attempt, confirmDialog, toast } from './ui';

type InvoiceOrderRef = { id: string; kind: 'sale' | 'purchase'; number?: string };
type InvoiceListItem = InvoiceRecord & {
  claim?: InvoiceClaimInfo | null;
  orders?: InvoiceOrderRef[];
};
type InvoiceExtApi = Omit<typeof api, 'invoiceList'> & {
  invoiceList: () => Promise<{ entries: InvoiceListItem[]; root: string; claims?: Record<string, InvoiceClaimInfo> }>;
  invoiceDelete: (id: string) => Promise<void>;
  invoiceSaveCsv: () => Promise<{ file: string; rows: number } | null>;
};

const invApi = api as unknown as InvoiceExtApi;
const normNo = (raw: unknown) => String(raw ?? '').trim().replace(/\s+/g, '').toUpperCase().slice(0, 80);

export type InvoiceExpenseIntent = { claimCode?: string; invoice?: InvoiceRecord };

export function InvoiceDesk({
  initialId = '',
  initialSearch,
  onOpenExpense,
  onOpenOrder,
}: {
  initialId?: string;
  initialSearch?: string;
  onOpenExpense?: (intent?: InvoiceExpenseIntent) => void;
  onOpenOrder?: (kind: 'sale' | 'purchase', id: string, search?: string) => void;
}) {
  const { bi } = useLocale();
  const [entries, setEntries] = useState<InvoiceListItem[]>([]);
  const [claims, setClaims] = useState<Record<string, InvoiceClaimInfo>>({});
  const [orderLookup, setOrderLookup] = useState<Record<string, InvoiceOrderRef>>({});
  const [root, setRoot] = useState('');
  const [companies, setCompanies] = useState<string[]>([]);
  const [company, setCompany] = useState('');
  const [direction, setDirection] = useState<InvoiceDirection>('收票');
  const [search, setSearch] = useState(initialSearch ?? '');
  const [pending, setPending] = useState(false);
  const [edit, setEdit] = useState<InvoiceRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (initialSearch !== undefined) setSearch(initialSearch);
  }, [initialSearch]);

  async function refresh() {
    const [r, orders] = await Promise.all([
      invApi.invoiceList(),
      api.tradeList().catch(() => [] as TradeView[]),
    ]);
    setEntries(r.entries);
    setRoot(r.root);
    setClaims(r.claims ?? {});
    const map: Record<string, InvoiceOrderRef> = {};
    for (const o of orders) {
      map[o.id] = { id: o.id, kind: o.kind === '销售' ? 'sale' : 'purchase', number: o.number };
    }
    setOrderLookup(map);
  }

  useEffect(() => {
    void Promise.all([
      refresh(),
      api.formCompanies().then((cs) => {
        setCompanies(cs.map((c) => c.name));
        if (cs.length === 1) setCompany(cs[0].name);
      }),
    ]).catch((e) => setMsg(String(e)));
  }, []);

  useEffect(() => {
    if (!initialId) return;
    void invApi.invoiceList().then((r) => {
      const record = r.entries.find((e) => e.id === initialId);
      if (record) {
        setEdit(record);
        requestAnimationFrame(() => document.querySelector('.trade-editor')?.scrollIntoView({ block: 'nearest' }));
      }
    }).catch((e) => setMsg(String(e)));
  }, [initialId]);

  async function work(fn: () => Promise<void>) {
    setBusy(true);
    setMsg('');
    try {
      await fn();
    } catch (e) {
      setMsg(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  async function ingest(files: File[]) {
    if (!files.length || busy) return;
    await work(async () => {
      const errors: string[] = [];
      let added = 0;
      let duplicates = 0;
      const known = new Set(entries.map((x) => x.id));
      try {
        for (const f of files) {
          try {
            if (f.size > 40 * 1024 * 1024) throw Error(bi('超过 40 MB', 'Exceeds 40 MB'));
            setMsg(bi('正在归档 ', 'Archiving ') + f.name);
            let text = '';
            try {
              text = await tradeOcr(f, setMsg);
            } catch {
              /* The user can verify the original. */
            }
            const r = await api.invoiceImport(window.suku.pathForFile(f), company.trim(), direction, text);
            if (known.has(r.id)) duplicates++;
            else added++;
            known.add(r.id);
          } catch (e) {
            errors.push(`${f.name}：${String(e instanceof Error ? e.message : e)}`);
          }
        }
      } finally {
        await finishOcr().catch(() => undefined);
        await refresh();
      }
      setMsg(
        bi(`已建档 ${added} 份，重复 ${duplicates} 份。`, `Archived ${added}, skipped ${duplicates} duplicate(s). `)
          + errors.join('；'),
      );
    });
  }

  async function handleExportCsv() {
    await work(async () => {
      const res = await invApi.invoiceSaveCsv();
      if (res) {
        setMsg(bi(`已导出 ${res.rows} 条发票记录到 ${res.file}`, `Exported ${res.rows} invoice(s) to ${res.file}`));
      }
    });
  }

  async function handleDelete(inv: InvoiceListItem) {
    const ok = await confirmDialog(
      bi('删除/作废发票档案', 'Delete Archived Invoice'),
      bi(
        `确定删除发票「${inv.number || inv.original}」？若已被报销单或贸易台账引用将阻止删除。`,
        `Delete invoice "${inv.number || inv.original}"? Blocked if claimed in expenses or linked to an order.`,
      ),
      bi('删除', 'Delete'),
      true,
    );
    if (!ok) return;
    await work(async () => {
      await invApi.invoiceDelete(inv.id);
      if (edit?.id === inv.id) setEdit(null);
      await refresh();
      setMsg(bi('已删除发票档案', 'Invoice deleted'));
    });
  }

  const getClaim = (e: InvoiceListItem): InvoiceClaimInfo | null =>
    e.claim ?? claims[e.id] ?? (e.number ? claims[normNo(e.number)] : undefined) ?? null;

  const getOrders = (e: InvoiceListItem): InvoiceOrderRef[] => {
    if (e.orders?.length) return e.orders;
    return (e.orderIds ?? [])
      .map((oid) => orderLookup[oid])
      .filter((x): x is InvoiceOrderRef => Boolean(x));
  };

  const visible = entries.filter(
    (e) =>
      (!pending || !e.ready) &&
      [e.company, e.party, e.date, e.number, e.original].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
  );
  const duplicate = (r: InvoiceRecord) =>
    r.number &&
    entries.some(
      (x) =>
        x.id !== r.id &&
        x.company === r.company &&
        x.party === r.party &&
        x.direction === r.direction &&
        x.code === r.code &&
        x.number === r.number,
    );

  return (
    <fieldset className="trade-desk" disabled={busy}>
      <div className="trade-bar">
        <h3>{bi('发票档案', 'Invoice Desk')}</h3>
        <div className="row gap">
          <button type="button" onClick={() => void handleExportCsv()} data-testid="invoice-export-csv">
            {bi('导出 CSV', 'Export CSV')}
          </button>
          <button type="button" onClick={() => void work(async () => setRoot(await api.invoiceChooseRoot()))}>
            {bi('更改新发票归档目录', 'Change Archive Folder')}
          </button>
        </div>
      </div>
      <small>{bi('归档目录　', 'Archive Folder: ')}{root}</small>
      <div className="trade-grid">
        <label>
          {bi('本方公司', 'Company')}
          <input list="invoice-companies" value={company} onChange={(e) => setCompany(e.target.value)} />
          <datalist id="invoice-companies">
            {companies.map((c) => <option key={c}>{c}</option>)}
          </datalist>
        </label>
        <label>
          {bi('发票方向', 'Direction')}
          <select aria-label={bi('发票方向', 'Direction')} value={direction} onChange={(e) => setDirection(e.target.value as InvoiceDirection)}>
            <option value="收票">{bi('收票', 'Received (Input)')}</option>
            <option value="开票">{bi('开票', 'Issued (Output)')}</option>
          </select>
        </label>
      </div>
      <div
        className="trade-drop"
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void ingest([...e.dataTransfer.files]); }}
      >
        {bi('拖入发票，自动命名并建文件夹　', 'Drop invoices here to auto-name and archive  ')}
        <label>
          {bi('选择发票', 'Pick Files')}
          <input
            type="file"
            multiple
            accept=".pdf,.png,.jpg,.jpeg,.webp,.xml,.ofd,.docx,.xlsx,.txt,.md,.tsv,.csv"
            onChange={(e) => {
              const files = [...(e.target.files || [])];
              e.target.value = '';
              void ingest(files);
            }}
          />
        </label>
      </div>
      <div className="trade-filters">
        <label>
          {bi('搜索档案', 'Search')}
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={bi('公司、往来单位、票号、年月', 'Company, party, number, month')} />
        </label>
        <label>
          {bi('核对状态', 'Review Status')}
          <select aria-label={bi('核对状态', 'Review Status')} value={pending ? 'pending' : 'all'} onChange={(e) => setPending(e.target.value === 'pending')}>
            <option value="all">{bi('全部', 'All')}</option>
            <option value="pending">{bi('待核对', 'Needs Review')}</option>
          </select>
        </label>
      </div>
      <div role="status">{msg}</div>
      <div className="trade-scroll">
        <table>
          <thead>
            <tr>
              {[
                bi('开票日期', 'Date'),
                bi('方向', 'Dir'),
                bi('公司', 'Company'),
                bi('往来单位', 'Counterparty'),
                bi('发票号', 'Invoice No'),
                bi('价税合计', 'Amount'),
                bi('状态', 'Status'),
                bi('来源', 'Source'),
                bi('操作', 'Actions'),
              ].map((s) => <th key={s}>{s}</th>)}
            </tr>
          </thead>
          <tbody>
            {visible.map((e) => {
              const claim = getClaim(e);
              const linkedOrders = getOrders(e);
              return (
                <tr key={e.id}>
                  <td>{e.date || '—'}</td>
                  <td>{e.direction === '开票' ? bi('开票', 'Issued') : bi('收票', 'Received')}</td>
                  <td>{e.company || '—'}</td>
                  <td>{e.party || '—'}</td>
                  <td className="mono">{e.number || '—'}</td>
                  <td className="mono">{e.amount || '—'}</td>
                  <td>
                    <div className="row gap center wrap">
                      <span>{e.ready ? bi('已归档', 'Archived') : bi('待核对', 'Needs Review')}</span>
                      {duplicate(e) && <span className="v5-status-pill is-warn">{bi('同票号多文件', 'Duplicate No')}</span>}
                      {claim && (
                        onOpenExpense ? (
                          <button
                            type="button"
                            className="v5-status-pill st-active"
                            onClick={() => onOpenExpense({ claimCode: claim.code })}
                            data-testid={`invoice-claimed-${e.id}`}
                          >
                            {bi(`已报销 ${claim.code}`, `Claimed ${claim.code}`)}
                          </button>
                        ) : (
                          <span className="v5-status-pill st-active">
                            {bi(`已报销 ${claim.code}`, `Claimed ${claim.code}`)}
                          </span>
                        )
                      )}
                    </div>
                  </td>
                  <td>
                    {e.orderIds.length ? (
                      linkedOrders.length > 0 && onOpenOrder ? (
                        <div className="row gap wrap">
                          {linkedOrders.map((ord) => (
                            <button
                              key={ord.id}
                              type="button"
                              className="link small"
                              onClick={() => onOpenOrder(ord.kind, ord.id)}
                              data-testid={`invoice-order-link-${ord.id}`}
                            >
                              {ord.number || (ord.kind === 'sale' ? bi('销售单', 'Sale') : bi('采购单', 'Purchase'))}
                            </button>
                          ))}
                        </div>
                      ) : (
                        bi(`关联台账 ${e.orderIds.length} 笔`, `Linked (${e.orderIds.length})`)
                      )
                    ) : (
                      bi('单独导入', 'Standalone')
                    )}
                  </td>
                  <td>
                    <div className="row gap wrap">
                      <button type="button" onClick={() => setEdit({ ...e })}>{bi('核对', 'Verify')}</button>
                      <button type="button" onClick={() => void work(() => api.invoiceLocate(e.id))}>{bi('定位文件', 'Locate')}</button>
                      {e.ready && !claim && !e.orderIds.length && (
                        e.direction === '收票' && onOpenExpense ? (
                          <button type="button" className="link small" onClick={() => onOpenExpense({ invoice: e })} data-testid={`invoice-to-expense-${e.id}`}>
                            {bi('去报销', 'Claim Expense')}
                          </button>
                        ) : e.direction === '开票' && onOpenOrder ? (
                          <button type="button" className="link small" onClick={() => onOpenOrder('sale', '', e.party || e.number)} data-testid={`invoice-to-order-${e.id}`}>
                            {bi('核对订单', 'Check Orders')}
                          </button>
                        ) : null
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDelete(e)}
                        disabled={Boolean(claim) || e.orderIds.length > 0}
                        title={
                          claim
                            ? bi(`已被报销单 ${claim.code} 引用`, `Claimed in ${claim.code}`)
                            : e.orderIds.length > 0
                              ? bi('已关联贸易台账订单，无法删除', 'Linked to trade order')
                              : bi('删除/作废此发票', 'Delete invoice')
                        }
                        data-testid={`invoice-delete-${e.id}`}
                      >
                        {bi('删除', 'Delete')}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {edit && (
        <div className="trade-editor">
          <h4>{bi('核对发票 · ', 'Verify Invoice · ')}{edit.original}</h4>
          <div className="trade-grid">
            {([
              ['company', bi('本方公司', 'Company')],
              ['party', bi('往来单位', 'Counterparty')],
              ['number', bi('发票号码', 'Invoice No')],
              ['code', bi('发票代码', 'Invoice Code')],
              ['date', bi('开票日期', 'Issue Date')],
              ['amount', bi('价税合计', 'Amount')],
            ] as const).map(([k, l]) => (
              <label key={k}>
                {l}
                <input type={k === 'date' ? 'date' : 'text'} value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />
              </label>
            ))}
            <label>
              {bi('方向', 'Direction')}
              <select aria-label={bi('方向', 'Direction')} value={edit.direction} onChange={(e) => setEdit({ ...edit, direction: e.target.value as InvoiceDirection })}>
                <option value="收票">{bi('收票', 'Received')}</option>
                <option value="开票">{bi('开票', 'Issued')}</option>
              </select>
            </label>
          </div>
          <details>
            <summary>{bi('读取的原文', 'Extracted Text')}</summary>
            <pre>{edit.text || bi('无可读文字，请对照原件填写。', 'No readable text found; please verify against original.')}</pre>
          </details>
          <p>{edit.file}</p>
          <button type="button" onClick={() => setEdit(null)}>{bi('取消', 'Cancel')}</button>{' '}
          <button
            type="button"
            className="trade-primary"
            onClick={() =>
              void work(async () => {
                const r = await api.invoiceCorrect(edit.id, edit, edit.revision);
                await refresh();
                setEdit(null);
                setMsg(bi('档案已更新　', 'Invoice updated: ') + r.file);
              })
            }
          >
            {bi('保存并重新归档', 'Save & Re-archive')}
          </button>
        </div>
      )}
      {!entries.length && (
        <p>{bi('尚无发票。可批量导入，也可随销售或采购附件一起归档。', 'No invoices yet. Drop files here or attach them to Sales/Purchase orders.')}</p>
      )}
    </fieldset>
  );
}
