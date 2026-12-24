import React, { useMemo, useState } from 'react';
import type {
  AdminAdvance,
  AdminExpense,
  AdvanceInput,
  AdvanceKind,
  AdvanceStatus,
  ExpenseCategory,
  ExpenseInput,
  ExpenseStatus,
} from '../../../core/expenses';
import type { InvoiceRecord } from '../../../core/invoices';
import { FilePickerField } from '../../AdminModals';
import { api, today, type HrEmployee } from '../../api';
import { useLocale } from '../../i18n';
import { attempt, Icon, Modal, toast } from '../../ui';
import { centsToYuanInput, fmtMoney, parseYuanToCents } from '../money';
import {
  ADVANCE_KINDS,
  ADVANCE_STATUSES,
  emptyItemRow,
  expApi,
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  normalizeInvoiceNo,
  type AdvanceDraftState,
  type DraftItemRow,
  type ExpenseDraftState,
} from './helpers';

export function ExpenseEditorModal({
  initial,
  advances,
  existingExpenses,
  hrEmployees,
  categoryLabel,
  onClose,
  onSaved,
}: {
  initial: ExpenseDraftState;
  advances: AdminAdvance[];
  existingExpenses: AdminExpense[];
  hrEmployees: HrEmployee[];
  categoryLabel: (c: ExpenseCategory) => string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [form, setForm] = useState<ExpenseDraftState>(() => ({
    ...initial,
    items: initial.items.map((it) => ({ ...it })),
  }));
  const [pickerTargetUid, setPickerTargetUid] = useState<string | null>(null);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [invoiceQ, setInvoiceQ] = useState('');

  // Track already-used invoice IDs and normalized invoice numbers across other non-rejected claims
  const usedInvoices = useMemo(() => {
    const ids = new Map<string, string>();
    const nos = new Map<string, string>();
    for (const e of existingExpenses) {
      if (e.status === 'rejected' || (form.id && e.id === form.id)) continue;
      for (const it of e.items) {
        if (it.invoiceId) ids.set(it.invoiceId, e.code);
        const norm = normalizeInvoiceNo(it.invoiceNo);
        if (norm) nos.set(norm, e.code);
      }
    }
    return { ids, nos };
  }, [existingExpenses, form.id]);

  const openInvoicePicker = async (uid: string) => {
    setPickerTargetUid(uid);
    if (!invoices.length) {
      setInvoiceLoading(true);
      try {
        const res = await api.invoiceList();
        setInvoices(res.entries ?? []);
      } catch (e: any) {
        toast(String(e?.message ?? e), 'error');
      } finally {
        setInvoiceLoading(false);
      }
    }
  };

  const applyInvoiceToRow = async (uid: string, inv: InvoiceRecord) => {
    let resolvedFileId: number | null = null;
    let resolvedFileName = inv.original || '';
    if (inv.file) {
      try {
        const lookup = await api.fileIdsByPaths([inv.file]);
        if (lookup?.ids?.length) {
          resolvedFileId = lookup.ids[0];
        }
      } catch {
        /* archived invoice path may be outside indexed roots */
      }
    }
    const amtCents = parseYuanToCents(inv.amount);
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((row) =>
        row.uid !== uid
          ? row
          : {
              ...row,
              invoiceId: inv.id,
              invoiceNo: inv.number || inv.code || row.invoiceNo,
              amountYuan: amtCents > 0 ? centsToYuanInput(amtCents) : row.amountYuan,
              itemDate: /^\d{4}-\d{2}-\d{2}$/.test(inv.date) ? inv.date : row.itemDate,
              description: row.description || [inv.party, inv.original].filter(Boolean).join(' · '),
              fileId: resolvedFileId ?? row.fileId,
              fileName: resolvedFileId ? resolvedFileName : row.fileName,
            },
      ),
    }));
    setPickerTargetUid(null);
  };

  const selectableAdvances = useMemo(() => {
    const cur = (form.currency || 'CNY').toUpperCase();
    return advances.filter(
      (a) =>
        (a.currency || 'CNY').toUpperCase() === cur
        && (a.status === 'open' || a.status === 'partial' || (form.offsetAdvanceId !== null && a.id === form.offsetAdvanceId)),
    );
  }, [advances, form.offsetAdvanceId, form.currency]);

  const anySelectedAdvance = useMemo(
    () => advances.find((a) => a.id === form.offsetAdvanceId) ?? null,
    [advances, form.offsetAdvanceId],
  );

  const selectedAdvance = useMemo(
    () => selectableAdvances.find((a) => a.id === form.offsetAdvanceId) ?? null,
    [selectableAdvances, form.offsetAdvanceId],
  );

  const maxOffsetCents = useMemo(() => {
    if (!selectedAdvance) return 0;
    // If editing a paid expense that already offset this same advance, include its original offset in available ceiling
    const ownPaidCredit =
      initial.id && initial.status === 'paid' && initial.offsetAdvanceId === selectedAdvance.id
        ? parseYuanToCents(initial.offsetYuan)
        : 0;
    return selectedAdvance.remainingCents + ownPaidCredit;
  }, [selectedAdvance, initial]);

  const totalCents = useMemo(
    () => form.items.reduce((sum, it) => sum + parseYuanToCents(it.amountYuan), 0),
    [form.items],
  );
  const offsetCents = form.offsetAdvanceId ? parseYuanToCents(form.offsetYuan) : 0;
  const netPayCents = totalCents - offsetCents;

  const duplicateWarnings = useMemo(() => {
    const warns: string[] = [];
    const localIds = new Set<string>();
    const localNos = new Set<string>();
    form.items.forEach((it, idx) => {
      const id = it.invoiceId.trim();
      const no = normalizeInvoiceNo(it.invoiceNo);
      if (id) {
        if (localIds.has(id)) warns.push(bi(`第 ${idx + 1} 行与其他行选择了同一发票`, `Row ${idx + 1} duplicates another row's invoice`));
        localIds.add(id);
        const owner = usedInvoices.ids.get(id);
        if (owner) warns.push(bi(`第 ${idx + 1} 行发票已被 ${owner} 报销`, `Row ${idx + 1} invoice already claimed in ${owner}`));
      }
      if (no) {
        if (localNos.has(no)) warns.push(bi(`第 ${idx + 1} 行发票号 ${no} 在本单内重复`, `Row ${idx + 1} invoice no ${no} duplicated in this claim`));
        localNos.add(no);
        const owner = usedInvoices.nos.get(no);
        if (owner) warns.push(bi(`第 ${idx + 1} 行发票号 ${no} 已被 ${owner} 报销`, `Row ${idx + 1} invoice no ${no} already claimed in ${owner}`));
      }
    });
    return warns;
  }, [form.items, usedInvoices, bi]);

  const offsetWarning = useMemo(() => {
    if (!form.offsetAdvanceId) return '';
    if (anySelectedAdvance && (anySelectedAdvance.currency || 'CNY').toUpperCase() !== (form.currency || 'CNY').toUpperCase()) {
      return bi(
        `所选备用金 ${anySelectedAdvance.code} 币种为 ${anySelectedAdvance.currency}，与报销币种 ${form.currency} 不一致`,
        `Selected advance ${anySelectedAdvance.code} (${anySelectedAdvance.currency}) does not match claim currency ${form.currency}`,
      );
    }
    if (offsetCents <= 0) return '';
    if (offsetCents > totalCents) {
      return bi('冲账金额不能超过报销总额', 'Offset cannot exceed total claim amount');
    }
    if (offsetCents > maxOffsetCents) {
      return bi(
        `冲账金额超过该备用金可用余额（${fmtMoney(maxOffsetCents, form.currency)}）`,
        `Offset exceeds advance remaining balance (${fmtMoney(maxOffsetCents, form.currency)})`,
      );
    }
    return '';
  }, [form.offsetAdvanceId, form.currency, anySelectedAdvance, offsetCents, totalCents, maxOffsetCents, bi]);

  const filteredInvoices = useMemo(() => {
    const q = invoiceQ.trim().toLowerCase();
    if (!q) return invoices.slice(0, 40);
    return invoices
      .filter((inv) => [inv.number, inv.code, inv.party, inv.company, inv.date, inv.amount, inv.original].join(' ').toLowerCase().includes(q))
      .slice(0, 40);
  }, [invoices, invoiceQ]);

  const updateRow = (uid: string, patch: Partial<DraftItemRow>) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((r) => (r.uid === uid ? { ...r, ...patch } : r)),
    }));
  };

  const handleSave = async () => {
    const payload: ExpenseInput = {
      id: form.id,
      code: form.code.trim() || undefined,
      applicant: form.applicant.trim(),
      empCode: form.empCode.trim(),
      department: form.department.trim(),
      category: form.category,
      title: form.title.trim(),
      offsetAdvanceId: form.offsetAdvanceId,
      offsetCents: form.offsetAdvanceId ? offsetCents : 0,
      currency: form.currency,
      status: form.status,
      claimDate: form.claimDate,
      paidDate: form.paidDate || undefined,
      approver: form.approver.trim(),
      note: form.note.trim(),
      items: form.items.map((r) => ({
        itemDate: r.itemDate,
        feeType: r.feeType.trim(),
        description: r.description.trim(),
        amountCents: parseYuanToCents(r.amountYuan),
        invoiceId: r.invoiceId.trim(),
        invoiceNo: r.invoiceNo.trim(),
        fileId: r.fileId,
        note: r.note.trim(),
      })),
    };
    const res = await attempt(() => expApi.expSave(payload), bi('已保存报销单', 'Expense claim saved'));
    if (res) await onSaved();
  };

  return (
    <Modal
      title={
        <>
          <Icon name="clipboard" />{' '}
          {form.id ? bi(`编辑报销单 · ${form.code}`, `Edit Claim · ${form.code}`) : bi('新建费用报销单', 'New Expense Claim')}
        </>
      }
      onClose={onClose}
      width={860}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {bi('取消', 'Cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSave}
            disabled={duplicateWarnings.length > 0 || Boolean(offsetWarning)}
            data-testid="exp-modal-save"
          >
            {bi('保存报销单', 'Save Claim')}
          </button>
        </>
      }
    >
      <div className="v5-admin-section">
        <div className="row gap">
          <label className="form-row grow">
            <span>{bi('报销事由标题 *', 'Claim Title *')}</span>
            <input
              className="input"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder={bi('如：上海广交会差旅费 / 11月办公快递费', 'e.g., Shanghai Expo Travel / Nov Courier')}
              autoFocus
              data-testid="exp-title-input"
            />
          </label>
          <label className="form-row">
            <span>{bi('费用类别', 'Category')}</span>
            <select
              className="input"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value as ExpenseCategory })}
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{categoryLabel(c)}</option>
              ))}
            </select>
          </label>
          <label className="form-row">
            <span>{bi('申请日期', 'Claim Date')}</span>
            <input
              type="date"
              className="input"
              value={form.claimDate}
              onChange={(e) => setForm({ ...form, claimDate: e.target.value })}
            />
          </label>
        </div>

        <div className="row gap">
          <label className="form-row grow">
            <span>{bi('申请人 *', 'Applicant *')}</span>
            <input
              className="input"
              list="exp-hr-employees"
              value={form.applicant}
              onChange={(e) => {
                const val = e.target.value;
                const match = hrEmployees.find((emp) => emp.name === val.trim());
                setForm({
                  ...form,
                  applicant: val,
                  empCode: match?.empCode || form.empCode,
                  department: match?.department || form.department,
                });
              }}
              placeholder={bi('姓名（支持花名册联想）', 'Full Name (HR autocomplete)')}
              data-testid="exp-applicant-input"
            />
            <datalist id="exp-hr-employees">
              {hrEmployees.map((emp) => (
                <option key={emp.id} value={emp.name}>
                  {[emp.empCode, emp.department].filter(Boolean).join(' · ')}
                </option>
              ))}
            </datalist>
          </label>
          <label className="form-row">
            <span>{bi('工号', 'Emp Code')}</span>
            <input
              className="input mono"
              value={form.empCode}
              onChange={(e) => setForm({ ...form, empCode: e.target.value })}
              placeholder="EMP-001"
            />
          </label>
          <label className="form-row grow">
            <span>{bi('所属部门', 'Department')}</span>
            <input
              className="input"
              value={form.department}
              onChange={(e) => setForm({ ...form, department: e.target.value })}
              placeholder={bi('销售部 / 行政部 / 生产部', 'Sales / Admin / Ops')}
            />
          </label>
          <label className="form-row">
            <span>{bi('币种', 'Currency')}</span>
            <select
              className="input"
              value={form.currency}
              onChange={(e) => {
                const nextCur = e.target.value;
                setForm((prev) => {
                  const sel = advances.find((a) => a.id === prev.offsetAdvanceId);
                  const clearOffset = sel && (sel.currency || 'CNY').toUpperCase() !== nextCur.toUpperCase();
                  return {
                    ...prev,
                    currency: nextCur,
                    offsetAdvanceId: clearOffset ? null : prev.offsetAdvanceId,
                    offsetYuan: clearOffset ? '' : prev.offsetYuan,
                  };
                });
              }}
            >
              <option value="CNY">CNY (¥)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="HKD">HKD (HK$)</option>
            </select>
          </label>
        </div>

        {/* Line items editor */}
        <div className="v5-social-nested">
          <div className="v5-social-nested-head">
            <b>{bi(`费用明细（共 ${form.items.length} 行）`, `Expense Line Items (${form.items.length})`)}</b>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setForm((prev) => ({ ...prev, items: [...prev.items, emptyItemRow(prev.claimDate || today())] }))}
              data-testid="exp-add-item"
            >
              <Icon name="plus" size={13} /> {bi('添加明细行', 'Add Line')}
            </button>
          </div>

          {form.items.map((row, idx) => (
            <div key={row.uid} className="v5-social-row" data-testid="exp-item-row">
              <div className="row gap center">
                <span className="muted small mono">#{idx + 1}</span>
                <input
                  type="date"
                  className="input input-sm"
                  value={row.itemDate}
                  onChange={(e) => updateRow(row.uid, { itemDate: e.target.value })}
                  title={bi('发生日期', 'Item Date')}
                />
                <input
                  className="input input-sm"
                  value={row.feeType}
                  onChange={(e) => updateRow(row.uid, { feeType: e.target.value })}
                  placeholder={bi('费用项（如高铁/住宿/餐饮）', 'Fee type (Train/Hotel/Meal)')}
                />
                <input
                  className="input input-sm grow"
                  value={row.description}
                  onChange={(e) => updateRow(row.uid, { description: e.target.value })}
                  placeholder={bi('摘要说明', 'Description')}
                />
                <input
                  className="input input-sm mono"
                  style={{ width: 110 }}
                  value={row.amountYuan}
                  onChange={(e) => updateRow(row.uid, { amountYuan: e.target.value })}
                  placeholder={bi('金额(元)', 'Amount')}
                  data-testid="exp-item-amount"
                />
                {form.items.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setForm((prev) => ({ ...prev, items: prev.items.filter((x) => x.uid !== row.uid) }))}
                    title={bi('删除此行', 'Remove row')}
                  >
                    <Icon name="x" size={12} />
                  </button>
                )}
              </div>
              <div className="row gap center">
                <input
                  className="input input-sm mono"
                  style={{ width: 220 }}
                  value={row.invoiceNo}
                  onChange={(e) => updateRow(row.uid, { invoiceNo: e.target.value, invoiceId: '' })}
                  placeholder={bi('发票号码（自动查重）', 'Invoice No (dedup checked)')}
                  data-testid="exp-item-invno"
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void openInvoicePicker(row.uid)}
                  data-testid="exp-pick-invoice"
                >
                  <Icon name="search" size={12} /> {bi('从发票档案选票', 'Pick from Invoice Desk')}
                </button>
                {row.invoiceId && (
                  <span className="v5-device-chip mono">
                    {bi('已关联档案票', 'Linked Invoice')}
                    <button
                      type="button"
                      className="link small"
                      onClick={() => updateRow(row.uid, { invoiceId: '' })}
                    >
                      ×
                    </button>
                  </span>
                )}
                <div className="grow">
                  <FilePickerField
                    label=""
                    fileId={row.fileId}
                    fileName={row.fileName}
                    onPick={(f) => updateRow(row.uid, { fileId: f.id, fileName: f.name })}
                    placeholder={bi('关联凭证文件（可选）…', 'Link file attachment (optional)…')}
                  />
                </div>
              </div>
            </div>
          ))}

          {/* InvoiceDesk Picker Inline Drawer */}
          {pickerTargetUid && (
            <div className="v5-admin-logs-panel" data-testid="exp-invoice-picker">
              <div className="v5-phone-head">
                <b>{bi('从发票档案选择（自动回填票号、金额、日期与附件）', 'Pick Archived Invoice (Auto-fills No, Amount, Date & File)')}</b>
                <button type="button" className="btn btn-sm" onClick={() => setPickerTargetUid(null)}>
                  {bi('关闭', 'Close')}
                </button>
              </div>
              <input
                className="input input-sm"
                value={invoiceQ}
                onChange={(e) => setInvoiceQ(e.target.value)}
                placeholder={bi('搜发票号、开票方、金额、日期或文件名…', 'Search invoice no, party, amount, date…')}
              />
              {invoiceLoading ? (
                <div className="muted small">{bi('正在加载发票档案…', 'Loading archived invoices…')}</div>
              ) : !filteredInvoices.length ? (
                <div className="muted small">{bi('发票档案中暂无匹配票据，请先在「发票档案」导入。', 'No matching invoices in Invoice Desk.')}</div>
              ) : (
                <div style={{ maxHeight: 200, overflowY: 'auto' }}>
                  <table className="v5-admin-log-table small">
                    <thead>
                      <tr>
                        <th>{bi('开票日期', 'Date')}</th>
                        <th>{bi('开票方', 'Party')}</th>
                        <th>{bi('发票号码', 'Invoice No')}</th>
                        <th>{bi('价税合计', 'Amount')}</th>
                        <th>{bi('查重状态', 'Dedup')}</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {filteredInvoices.map((inv) => {
                        const usedBy =
                          usedInvoices.ids.get(inv.id) ||
                          (inv.number ? usedInvoices.nos.get(normalizeInvoiceNo(inv.number)) : undefined);
                        return (
                          <tr key={inv.id}>
                            <td className="mono">{inv.date || '—'}</td>
                            <td>{inv.party || inv.original || '—'}</td>
                            <td className="mono">{inv.number || inv.code || '—'}</td>
                            <td className="mono">{inv.amount || '—'}</td>
                            <td>
                              {usedBy ? (
                                <span className="v5-status-pill st-canceled">
                                  {bi(`已用于 ${usedBy}`, `Used in ${usedBy}`)}
                                </span>
                              ) : (
                                <span className="v5-status-pill st-active">{bi('可用', 'Available')}</span>
                              )}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                disabled={Boolean(usedBy)}
                                onClick={() => void applyInvoiceToRow(pickerTargetUid, inv)}
                              >
                                {bi('选用', 'Select')}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Advance offset & Real-time net pay summary */}
        <div className="row gap">
          <label className="form-row grow">
            <span>{bi('冲销差旅备用金 / 借款（可选）', 'Offset Travel Advance / Loan (Optional)')}</span>
            <select
              className="input"
              value={form.offsetAdvanceId ?? ''}
              onChange={(e) => {
                const nextId = e.target.value ? Number(e.target.value) : null;
                setForm((prev) => ({
                  ...prev,
                  offsetAdvanceId: nextId,
                  offsetYuan: nextId ? prev.offsetYuan : '',
                }));
              }}
              data-testid="exp-offset-advance-select"
            >
              <option value="">{bi('不冲账（全额报销支付）', 'No Advance Offset (Pay Full Amount)')}</option>
              {selectableAdvances.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.applicant} · {bi('未冲余额', 'Remain')} {fmtMoney(a.remainingCents, a.currency)}
                  {a.purpose ? ` (${a.purpose})` : ''}
                </option>
              ))}
            </select>
          </label>
          {form.offsetAdvanceId && (
            <label className="form-row">
              <span>{bi('本次冲账金额 (元)', 'Offset Amount')}</span>
              <div className="row gap center">
                <input
                  className="input mono"
                  style={{ width: 130 }}
                  value={form.offsetYuan}
                  onChange={(e) => setForm({ ...form, offsetYuan: e.target.value })}
                  placeholder="0.00"
                  data-testid="exp-offset-yuan-input"
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const fill = Math.min(totalCents, maxOffsetCents);
                    setForm({ ...form, offsetYuan: centsToYuanInput(fill) });
                  }}
                >
                  {bi('全额冲账', 'Max Offset')}
                </button>
              </div>
            </label>
          )}
        </div>

        {/* Real-time Calculation Banner */}
        <div
          className="v5-persp-banner"
          style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
          data-testid="exp-netpay-summary"
        >
          <span>
            {bi('报销总额', 'Claim Total')}: <b className="mono">{fmtMoney(totalCents, form.currency)}</b>
            {' − '}
            {bi('冲账金额', 'Advance Offset')}: <b className="mono">{fmtMoney(offsetCents, form.currency)}</b>
            {' = '}
            {bi('净付金额', 'Net Payable')}: <b className="mono">{fmtMoney(netPayCents, form.currency)}</b>
          </span>
          {selectedAdvance && (
            <span className="small muted">
              {bi('备用金可用余额', 'Advance Available')}: <b className="mono">{fmtMoney(maxOffsetCents, form.currency)}</b>
            </span>
          )}
        </div>

        {(duplicateWarnings.length > 0 || offsetWarning) && (
          <div className="v5-harvest-conflict-note" role="alert" data-testid="exp-validation-alert">
            {duplicateWarnings.map((w, i) => (
              <div key={i}>• {w}</div>
            ))}
            {offsetWarning && <div>• {offsetWarning}</div>}
          </div>
        )}

        <div className="row gap">
          <label className="form-row grow">
            <span>{bi('审批人', 'Approver')}</span>
            <input
              className="input"
              value={form.approver}
              onChange={(e) => setForm({ ...form, approver: e.target.value })}
              placeholder={bi('可选', 'Optional')}
            />
          </label>
          <label className="form-row grow">
            <span>{bi('备注', 'Note')}</span>
            <input
              className="input"
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              placeholder={bi('付款账号、出差行程补充说明…', 'Payment account or trip notes…')}
            />
          </label>
        </div>
      </div>
    </Modal>
  );
}

export function AdvanceEditorModal({
  initial,
  hrEmployees,
  advanceKindLabel,
  advanceStatusLabel,
  onClose,
  onSaved,
}: {
  initial: AdvanceDraftState;
  hrEmployees: HrEmployee[];
  advanceKindLabel: (k: AdvanceKind) => string;
  advanceStatusLabel: (s: AdvanceStatus) => string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [form, setForm] = useState<AdvanceDraftState>({ ...initial });

  const handleSave = async () => {
    const payload: AdvanceInput = {
      id: form.id,
      code: form.code.trim() || undefined,
      applicant: form.applicant.trim(),
      empCode: form.empCode.trim(),
      department: form.department.trim(),
      kind: form.kind,
      purpose: form.purpose.trim(),
      amountCents: parseYuanToCents(form.amountYuan),
      currency: form.currency,
      issuedDate: form.issuedDate,
      expectedSettleDate: form.expectedSettleDate,
      status: form.status,
      note: form.note.trim(),
    };
    const res = await attempt(() => expApi.advSave(payload), bi('已保存备用金记录', 'Advance saved'));
    if (res) await onSaved();
  };

  return (
    <Modal
      title={
        <>
          <Icon name="clipboard" />{' '}
          {form.id ? bi(`编辑备用金 · ${form.code}`, `Edit Advance · ${form.code}`) : bi('登记备用金 / 借款', 'New Advance / Loan')}
        </>
      }
      onClose={onClose}
      width={600}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {bi('取消', 'Cancel')}
          </button>
          <button type="button" className="btn btn-primary" onClick={handleSave} data-testid="adv-modal-save">
            {bi('保存', 'Save')}
          </button>
        </>
      }
    >
      <div className="v5-admin-section">
        <div className="row gap">
          <label className="form-row grow">
            <span>{bi('借款人 / 申请人 *', 'Applicant *')}</span>
            <input
              className="input"
              list="adv-hr-employees"
              value={form.applicant}
              onChange={(e) => {
                const val = e.target.value;
                const match = hrEmployees.find((emp) => emp.name === val.trim());
                setForm({
                  ...form,
                  applicant: val,
                  empCode: match?.empCode || form.empCode,
                  department: match?.department || form.department,
                });
              }}
              placeholder={bi('姓名（支持花名册联想）', 'Full Name (HR autocomplete)')}
              autoFocus
              data-testid="adv-applicant-input"
            />
            <datalist id="adv-hr-employees">
              {hrEmployees.map((emp) => (
                <option key={emp.id} value={emp.name}>
                  {[emp.empCode, emp.department].filter(Boolean).join(' · ')}
                </option>
              ))}
            </datalist>
          </label>
          <label className="form-row">
            <span>{bi('工号', 'Emp Code')}</span>
            <input
              className="input mono"
              value={form.empCode}
              onChange={(e) => setForm({ ...form, empCode: e.target.value })}
              placeholder="EMP-001"
            />
          </label>
          <label className="form-row grow">
            <span>{bi('部门', 'Department')}</span>
            <input
              className="input"
              value={form.department}
              onChange={(e) => setForm({ ...form, department: e.target.value })}
              placeholder={bi('销售部 / 行政部', 'Sales / Admin')}
            />
          </label>
        </div>

        <div className="row gap">
          <label className="form-row grow">
            <span>{bi('借款类型', 'Kind')}</span>
            <select
              className="input"
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value as AdvanceKind })}
            >
              {ADVANCE_KINDS.map((k) => (
                <option key={k} value={k}>{advanceKindLabel(k)}</option>
              ))}
            </select>
          </label>
          <label className="form-row grow">
            <span>{bi('借款金额 (元) *', 'Amount *')}</span>
            <input
              className="input mono"
              value={form.amountYuan}
              onChange={(e) => setForm({ ...form, amountYuan: e.target.value })}
              placeholder="2000.00"
              data-testid="adv-amount-input"
            />
          </label>
          <label className="form-row">
            <span>{bi('币种', 'Currency')}</span>
            <select
              className="input"
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value })}
            >
              <option value="CNY">CNY (¥)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="HKD">HKD (HK$)</option>
            </select>
          </label>
        </div>

        <label className="form-row">
          <span>{bi('借款事由', 'Purpose')}</span>
          <input
            className="input"
            value={form.purpose}
            onChange={(e) => setForm({ ...form, purpose: e.target.value })}
            placeholder={bi('如：深圳展会差旅预支 / 行政零星采买备用金', 'e.g., Shenzhen Expo Travel Advance')}
            data-testid="adv-purpose-input"
          />
        </label>

        <div className="row gap">
          <label className="form-row grow">
            <span>{bi('发放日期', 'Issued Date')}</span>
            <input
              type="date"
              className="input"
              value={form.issuedDate}
              onChange={(e) => setForm({ ...form, issuedDate: e.target.value })}
            />
          </label>
          <label className="form-row grow">
            <span>{bi('预计核销日期（到期前 7/1/0 天提醒）', 'Expected Settle Date (7/1/0d reminders)')}</span>
            <input
              type="date"
              className="input"
              value={form.expectedSettleDate}
              onChange={(e) => setForm({ ...form, expectedSettleDate: e.target.value })}
              data-testid="adv-due-input"
            />
          </label>
          <label className="form-row">
            <span>{bi('状态', 'Status')}</span>
            <select
              className="input"
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as AdvanceStatus })}
            >
              {(['draft', 'open'] as AdvanceStatus[]).map((s) => (
                <option key={s} value={s}>{advanceStatusLabel(s)}</option>
              ))}
              {form.status === 'partial' && <option value="partial">{advanceStatusLabel('partial')}</option>}
              {form.status === 'settled' && <option value="settled">{advanceStatusLabel('settled')}</option>}
            </select>
          </label>
        </div>

        <label className="form-row">
          <span>{bi('备注', 'Note')}</span>
          <input
            className="input"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            placeholder={bi('收款方式、出差目的地等', 'Payment method, destination, etc.')}
          />
        </label>
      </div>
    </Modal>
  );
}
