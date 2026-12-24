import React, { useMemo, useState } from 'react';
import type {
  AdminRequisition,
  ReceiveRequisitionOpts,
  RequisitionInput,
  RequisitionItemInput,
  RequisitionQuoteInput,
  RequisitionUrgency,
} from '../../../core/procurement';
import { FilePickerField } from '../../AdminModals';
import {
  ADMIN_ITEM_CATEGORIES,
  today,
  type AdminItem,
  type AdminItemMode,
  type HrEmployee,
} from '../../api';
import { useLocale } from '../../i18n';
import { attempt, Icon, Modal, toast } from '../../ui';
import { addDaysYmd, fmtMoney, parseUnitPriceHintCents, parseYuanToCents } from '../money';
import {
  makeBlankRow,
  nextRowKey,
  procApi,
  REUSABLE_CATS,
  type DraftItemRow,
  type QuoteDraft,
  type ReqDraft,
} from './helpers';

export function RequisitionModal({
  initial,
  adminItems,
  hrEmployees,
  onClose,
  onSaved,
}: {
  initial: ReqDraft;
  adminItems: AdminItem[];
  hrEmployees: HrEmployee[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [draft, setDraft] = useState<ReqDraft>(initial);
  const [pickSupplyId, setPickSupplyId] = useState('');

  const estTotalCents = useMemo(
    () =>
      draft.items.reduce((sum, r) => {
        const qty = Math.max(0, Math.floor(Number(r.qty) || 0));
        const unitCents = parseYuanToCents(r.estUnitYuan);
        return sum + qty * unitCents;
      }, 0),
    [draft.items],
  );

  const updateRow = (key: string, patch: Partial<DraftItemRow>) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    }));
  };

  const removeRow = (key: string) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.length > 1 ? prev.items.filter((r) => r.key !== key) : prev.items,
    }));
  };

  const addExistingSupply = () => {
    const id = Number(pickSupplyId);
    if (!id) return;
    const found = adminItems.find((x) => x.id === id);
    if (!found) return;
    const est = parseUnitPriceHintCents(found.unitPrice);
    const defaultQty = found.minStock > 0 ? Math.max(1, found.minStock * 2 - found.availableQty) : 10;
    const nextRow: DraftItemRow = {
      key: nextRowKey(),
      adminItemId: found.id,
      name: found.name,
      spec: found.spec,
      category: found.category || '办公耗材',
      unit: found.unit || '件',
      qty: String(defaultQty),
      estUnitYuan: est > 0 ? (est / 100).toFixed(2) : '',
    };
    setDraft((prev) => {
      const onlyBlank = prev.items.length === 1 && !prev.items[0].name.trim();
      return {
        ...prev,
        title: prev.title.trim() ? prev.title : bi(`补货请购：${found.name}`, `Restock: ${found.name}`),
        items: onlyBlank ? [nextRow] : [...prev.items, nextRow],
      };
    });
    setPickSupplyId('');
  };

  const save = async () => {
    const validRows = draft.items.filter((r) => r.name.trim());
    if (!validRows.length) {
      toast(bi('请至少填写一项请购物料明细', 'Add at least one line item'), 'error');
      return;
    }
    const items: RequisitionItemInput[] = validRows.map((r) => ({
      adminItemId: r.adminItemId,
      name: r.name.trim(),
      spec: r.spec.trim(),
      category: r.category || '办公耗材',
      unit: r.unit.trim() || '件',
      qty: Math.max(1, Math.floor(Number(r.qty) || 1)),
      estUnitCents: parseYuanToCents(r.estUnitYuan),
    }));
    const res = await attempt(
      () =>
        procApi.reqSave({
          id: draft.id,
          code: draft.code,
          title: draft.title,
          requester: draft.requester,
          department: draft.department,
          urgency: draft.urgency,
          neededDate: draft.neededDate,
          currency: draft.currency,
          fileId: draft.fileId,
          note: draft.note,
          items,
        }),
      bi('已保存请购单', 'Requisition saved'),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={
        <>
          <Icon name="clipboard" />{' '}
          {draft.id ? bi(`编辑请购单 ${draft.code ?? ''}`, `Edit Requisition ${draft.code ?? ''}`) : bi('新建行政请购单', 'New Requisition')}
        </>
      }
      onClose={onClose}
      width={760}
      footer={
        <>
          <span className="muted small" style={{ marginRight: 'auto' }}>
            {bi('明细预估总额：', 'Estimated Total: ')}
            <b className="mono">{fmtMoney(estTotalCents, draft.currency)}</b>
          </span>
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={() => void save()} data-testid="proc-req-save">
            {bi('保存请购单', 'Save Requisition')}
          </button>
        </>
      }
    >
      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('请购标题 *', 'Title *')}</span>
          <input
            className="input"
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            placeholder={bi('如 Q4 办公耗材补货 / 广交会宣传折页印刷', 'e.g. Q4 Office Supplies Restock')}
            autoFocus
            data-testid="proc-title-input"
          />
        </label>
        <label className="form-row" style={{ width: 130 }}>
          <span>{bi('紧急程度', 'Urgency')}</span>
          <select
            className="input"
            value={draft.urgency}
            onChange={(e) => setDraft({ ...draft, urgency: e.target.value as RequisitionUrgency })}
          >
            <option value="normal">{bi('普通', 'Normal')}</option>
            <option value="urgent">{bi('加急', 'Urgent')}</option>
          </select>
        </label>
        <label className="form-row" style={{ width: 110 }}>
          <span>{bi('币种', 'Currency')}</span>
          <select
            className="input"
            value={draft.currency}
            onChange={(e) => setDraft({ ...draft, currency: e.target.value })}
          >
            <option value="CNY">CNY (¥)</option>
            <option value="USD">USD ($)</option>
            <option value="EUR">EUR (€)</option>
          </select>
        </label>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('申请人', 'Requester')}</span>
          <input
            className="input"
            list="proc-hr-employees"
            value={draft.requester}
            onChange={(e) => {
              const val = e.target.value;
              const match = hrEmployees.find((emp) => emp.name === val.trim());
              setDraft({
                ...draft,
                requester: val,
                department: match?.department || draft.department,
              });
            }}
            placeholder={bi('姓名（支持花名册联想）', 'Name (HR autocomplete)')}
            data-testid="proc-requester-input"
          />
          <datalist id="proc-hr-employees">
            {hrEmployees.map((emp) => (
              <option key={emp.id} value={emp.name}>
                {[emp.empCode, emp.department].filter(Boolean).join(' · ')}
              </option>
            ))}
          </datalist>
        </label>
        <label className="form-row grow">
          <span>{bi('申请部门', 'Department')}</span>
          <input
            className="input"
            value={draft.department}
            onChange={(e) => setDraft({ ...draft, department: e.target.value })}
            placeholder={bi('如 行政部 / 市场部', 'e.g. Admin / Marketing')}
            data-testid="proc-dept-input"
          />
        </label>
        <label className="form-row grow">
          <span>{bi('最晚需用日期（同步提醒）', 'Needed By (Reminder)')}</span>
          <input
            className="input"
            type="date"
            value={draft.neededDate}
            onChange={(e) => setDraft({ ...draft, neededDate: e.target.value })}
            data-testid="proc-needed-input"
          />
        </label>
      </div>

      {/* Line items editor */}
      <div className="v5-social-nested" style={{ marginTop: 8, marginBottom: 8 }}>
        <div className="v5-social-nested-head wrap gap">
          <b className="small">{bi('请购物料明细', 'Requisition Line Items')}</b>
          <div className="row gap center wrap">
            <select
              className="input input-sm"
              value={pickSupplyId}
              onChange={(e) => setPickSupplyId(e.target.value)}
              style={{ maxWidth: 220 }}
            >
              <option value="">{bi('从现有物料台账导入…', 'Import from Supplies…')}</option>
              {adminItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} ({it.availableQty}/{it.totalQty}{it.unit}{it.lowStock ? ' · 预警' : ''})
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-xs" disabled={!pickSupplyId} onClick={addExistingSupply}>
              {bi('加入明细', 'Import')}
            </button>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => setDraft((prev) => ({ ...prev, items: [...prev.items, makeBlankRow()] }))}
            >
              <Icon name="plus" size={11} /> {bi('新增一行', 'Add Row')}
            </button>
          </div>
        </div>

        <div className="v5-proc-items-list">
          {draft.items.map((row) => (
            <div key={row.key} className="v5-proc-item-row row gap center wrap" style={{ marginBottom: 6 }}>
              <input
                className="input input-sm grow"
                style={{ minWidth: 140 }}
                value={row.name}
                onChange={(e) => updateRow(row.key, { name: e.target.value })}
                placeholder={bi('物品名称 *', 'Item name *')}
              />
              <input
                className="input input-sm"
                style={{ width: 110 }}
                value={row.spec}
                onChange={(e) => updateRow(row.key, { spec: e.target.value })}
                placeholder={bi('规格', 'Spec')}
              />
              <select
                className="input input-sm"
                style={{ width: 105 }}
                value={row.category}
                onChange={(e) => updateRow(row.key, { category: e.target.value })}
              >
                {ADMIN_ITEM_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input
                className="input input-sm mono"
                style={{ width: 64 }}
                type="number"
                min={1}
                value={row.qty}
                onChange={(e) => updateRow(row.key, { qty: e.target.value })}
                placeholder={bi('数量', 'Qty')}
              />
              <input
                className="input input-sm"
                style={{ width: 54 }}
                value={row.unit}
                onChange={(e) => updateRow(row.key, { unit: e.target.value })}
                placeholder={bi('单位', 'Unit')}
              />
              <input
                className="input input-sm mono"
                style={{ width: 88 }}
                type="number"
                min={0}
                step="0.01"
                value={row.estUnitYuan}
                onChange={(e) => updateRow(row.key, { estUnitYuan: e.target.value })}
                placeholder={bi('估价/元', 'Est. Price')}
              />
              {row.adminItemId ? (
                <span className="pill" title={bi('验收时自动补货到此物料', 'Will restock linked item')}>
                  {bi('补货', 'Linked')}
                </span>
              ) : (
                <span className="pill" title={bi('验收时自动新建物料台账', 'Will create new item')}>
                  {bi('新建', 'New')}
                </span>
              )}
              <button
                type="button"
                className="btn btn-xs"
                disabled={draft.items.length <= 1}
                onClick={() => removeRow(row.key)}
                title={bi('删除此行', 'Remove row')}
              >
                <Icon name="x" size={11} />
              </button>
            </div>
          ))}
        </div>
      </div>

      <FilePickerField
        label={bi('关联请购附件（可选，如需求说明 / 签字请购单）', 'Attachment (Optional)')}
        fileId={draft.fileId}
        fileName={draft.fileName}
        onPick={(f) => setDraft({ ...draft, fileId: f.id, fileName: f.name })}
        placeholder={bi('搜索 Vektor 内关联文件…', 'Search indexed files…')}
      />
      <label className="form-row">
        <span>{bi('备注', 'Notes')}</span>
        <input
          className="input"
          value={draft.note}
          onChange={(e) => setDraft({ ...draft, note: e.target.value })}
          placeholder={bi('用途说明、品牌偏好、交货要求…', 'Purpose, preferred brand, delivery notes…')}
        />
      </label>
    </Modal>
  );
}

export function QuoteModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: QuoteDraft;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [q, setQ] = useState<QuoteDraft>(initial);

  const save = async () => {
    const totalCents = parseYuanToCents(q.totalYuan);
    const res = await attempt(
      () =>
        procApi.reqSaveQuote({
          id: q.id,
          reqId: q.reqId,
          vendor: q.vendor,
          contact: q.contact,
          totalCents,
          leadDays: Math.max(0, Math.floor(Number(q.leadDays) || 0)),
          taxIncluded: q.taxIncluded,
          paymentTerms: q.paymentTerms,
          fileId: q.fileId,
          note: q.note,
        }),
      bi('已保存供应商报价', 'Vendor quote saved'),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={
        <>
          <Icon name="layers" /> {q.id ? bi('编辑供应商报价', 'Edit Vendor Quote') : bi('添加供应商报价', 'Add Vendor Quote')} · {q.reqTitle}
        </>
      }
      onClose={onClose}
      width={560}
      footer={
        <>
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={() => void save()} data-testid="proc-quote-save">
            {bi('保存报价', 'Save Quote')}
          </button>
        </>
      }
    >
      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('供应商名称 *', 'Vendor Name *')}</span>
          <input
            className="input"
            value={q.vendor}
            onChange={(e) => setQ({ ...q, vendor: e.target.value })}
            placeholder={bi('如 京东企业购 / 得力直供 / 顺达印务', 'e.g. Acme Supply Co.')}
            autoFocus
            data-testid="proc-quote-vendor"
          />
        </label>
        <label className="form-row grow">
          <span>{bi('联系人 / 电话', 'Contact')}</span>
          <input
            className="input"
            value={q.contact}
            onChange={(e) => setQ({ ...q, contact: e.target.value })}
            placeholder={bi('如 王经理 138...', 'Contact name / phone')}
          />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow">
          <span>{bi(`报价总额 (${q.currency}) *`, `Total Price (${q.currency}) *`)}</span>
          <input
            className="input mono"
            type="number"
            min={0}
            step="0.01"
            value={q.totalYuan}
            onChange={(e) => setQ({ ...q, totalYuan: e.target.value })}
            placeholder="0.00"
            data-testid="proc-quote-total"
          />
        </label>
        <label className="form-row" style={{ width: 140 }}>
          <span>{bi('预计交期（天）', 'Lead Time (Days)')}</span>
          <input
            className="input mono"
            type="number"
            min={0}
            value={q.leadDays}
            onChange={(e) => setQ({ ...q, leadDays: e.target.value })}
            data-testid="proc-quote-lead"
          />
        </label>
        <label className="form-row" style={{ width: 120, justifyContent: 'flex-end' }}>
          <span className="checkbox small" style={{ marginTop: 18 }}>
            <input
              type="checkbox"
              checked={q.taxIncluded}
              onChange={(e) => setQ({ ...q, taxIncluded: e.target.checked })}
            />
            {bi('报价含税', 'Tax Included')}
          </span>
        </label>
      </div>
      <label className="form-row">
        <span>{bi('付款条件 / 账期', 'Payment Terms')}</span>
        <input
          className="input"
          value={q.paymentTerms}
          onChange={(e) => setQ({ ...q, paymentTerms: e.target.value })}
          placeholder={bi('如 普票对公月结 / 预付30%尾款货到付清', 'e.g. Net 30 / 30% deposit')}
        />
      </label>
      <FilePickerField
        label={bi('关联供应商报价单 PDF / 图片（可选）', 'Quote Attachment (Optional)')}
        fileId={q.fileId}
        fileName={q.fileName}
        onPick={(f) => setQ({ ...q, fileId: f.id, fileName: f.name })}
        placeholder={bi('搜索 Vektor 内报价单文件…', 'Search quote files…')}
      />
      <label className="form-row">
        <span>{bi('备注', 'Note')}</span>
        <input
          className="input"
          value={q.note}
          onChange={(e) => setQ({ ...q, note: e.target.value })}
          placeholder={bi('质保条款、运费说明、赠品或折扣条件…', 'Shipping, warranty, discount terms…')}
        />
      </label>
    </Modal>
  );
}

export function ApproveModal({
  req,
  hrEmployees,
  onClose,
  onSaved,
}: {
  req: AdminRequisition;
  hrEmployees: HrEmployee[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [approver, setApprover] = useState(req.approver || '');
  const chosen = (req.chosenQuoteId ? req.quotes.find((q) => q.id === req.chosenQuoteId) : undefined) ?? req.quotes.find((q) => q.selected);

  const confirm = async () => {
    if (!approver.trim()) {
      toast(bi('请填写审批人姓名', 'Please enter approver name'), 'error');
      return;
    }
    const res = await attempt(
      () => procApi.reqSetStatus(req.id, 'approved', { approver: approver.trim() }),
      bi(`已审批通过：${req.code}`, `Approved: ${req.code}`),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={<><Icon name="check" /> {bi('审批通过请购单', 'Approve Requisition')} · {req.code}</>}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={() => void confirm()} data-testid="proc-approve-confirm">
            {bi('确认审批通过', 'Approve')}
          </button>
        </>
      }
    >
      {!chosen && req.quotes.length > 0 && (
        <div className="notice warn" style={{ marginBottom: 10 }}>
          {bi('提示：当前尚未选定中标报价，你仍可先审批，或在比价表中点击「选定该报价」。', 'Note: No quote selected yet. You can still approve now or pick a winning quote first.')}
        </div>
      )}
      {chosen && (
        <div className="notice" style={{ marginBottom: 10 }}>
          {bi(`选定供应商：${chosen.vendor} · 金额 ${fmtMoney(chosen.totalCents, req.currency)}`, `Selected Vendor: ${chosen.vendor} · Total ${fmtMoney(chosen.totalCents, req.currency)}`)}
        </div>
      )}
      <label className="form-row">
        <span>{bi('审批人 *', 'Approver *')}</span>
        <input
          className="input"
          list="proc-approve-hr-employees"
          value={approver}
          onChange={(e) => setApprover(e.target.value)}
          placeholder={bi('输入批准人姓名', 'Approver name')}
          autoFocus
          data-testid="proc-approver-input"
        />
        <datalist id="proc-approve-hr-employees">
          {hrEmployees.map((emp) => (
            <option key={emp.id} value={emp.name}>
              {[emp.empCode, emp.department].filter(Boolean).join(' · ')}
            </option>
          ))}
        </datalist>
      </label>
    </Modal>
  );
}

export function OrderModal({
  req,
  onClose,
  onSaved,
}: {
  req: AdminRequisition;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const chosen = (req.chosenQuoteId ? req.quotes.find((q) => q.id === req.chosenQuoteId) : undefined) ?? req.quotes.find((q) => q.selected);
  const initialOrdered = req.orderedDate || today();
  const defaultEta = req.expectedDelivery || (chosen && chosen.leadDays > 0 ? addDaysYmd(initialOrdered, chosen.leadDays) : '');

  const [orderedDate, setOrderedDate] = useState(initialOrdered);
  const [expectedDelivery, setExpectedDelivery] = useState(defaultEta);

  const confirm = async () => {
    const res = await attempt(
      () => procApi.reqSetStatus(req.id, 'ordered', { orderedDate, expectedDelivery }),
      bi(`已标记下单：${req.code}`, `Marked ordered: ${req.code}`),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={<><Icon name="clock" /> {bi('标记已下单 & 预计到货', 'Mark Ordered & Delivery ETA')} · {req.code}</>}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={() => void confirm()} data-testid="proc-order-confirm">
            {bi('确认已下单', 'Confirm Ordered')}
          </button>
        </>
      }
    >
      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('下单日期', 'Order Date')}</span>
          <input
            className="input"
            type="date"
            value={orderedDate}
            onChange={(e) => setOrderedDate(e.target.value)}
            data-testid="proc-ordered-date"
          />
        </label>
        <label className="form-row grow">
          <span>{bi('预计到货日期（自动推送提醒）', 'Expected Delivery (Reminder)')}</span>
          <input
            className="input"
            type="date"
            value={expectedDelivery}
            onChange={(e) => setExpectedDelivery(e.target.value)}
            data-testid="proc-eta-date"
          />
        </label>
      </div>
      {chosen && (
        <div className="muted small" style={{ marginTop: 6 }}>
          {bi(
            `当前中标：${chosen.vendor}（交期 ${chosen.leadDays || '未填'} 天，金额 ${fmtMoney(chosen.totalCents, req.currency)}）`,
            `Vendor: ${chosen.vendor} (${chosen.leadDays || '—'}d lead, ${fmtMoney(chosen.totalCents, req.currency)})`,
          )}
        </div>
      )}
    </Modal>
  );
}

export function ReceiveModal({
  req,
  hrEmployees,
  onClose,
  onSaved,
}: {
  req: AdminRequisition;
  hrEmployees: HrEmployee[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [receiver, setReceiver] = useState(req.requester || '');
  const [receivedDate, setReceivedDate] = useState(today());
  const [fileId, setFileId] = useState<number | null>(req.fileId);
  const [fileName, setFileName] = useState(req.fileName);
  const [note, setNote] = useState('');
  const [closeShort, setCloseShort] = useState(false);
  const [itemQtys, setItemQtys] = useState<Record<number, string>>(() => {
    const map: Record<number, string> = {};
    for (const it of req.items) {
      map[it.id] = String(Math.max(0, it.qty - it.receivedQty));
    }
    return map;
  });
  const [itemModes, setItemModes] = useState<Record<number, AdminItemMode>>(() => {
    const map: Record<number, AdminItemMode> = {};
    for (const it of req.items) {
      if (!it.adminItemId) {
        map[it.id] = REUSABLE_CATS.has(it.category) ? 'reusable' : 'consumable';
      }
    }
    return map;
  });

  const chosen = (req.chosenQuoteId ? req.quotes.find((q) => q.id === req.chosenQuoteId) : undefined) ?? req.quotes.find((q) => q.selected);

  const hasShortRemainder = useMemo(() => {
    return req.items.some((it) => {
      const rem = Math.max(0, it.qty - it.receivedQty);
      const cur = Math.max(0, Math.floor(Number(itemQtys[it.id] ?? rem) || 0));
      return cur < rem;
    });
  }, [req.items, itemQtys]);

  const submit = async () => {
    const numericQtys: Record<number, number> = {};
    for (const it of req.items) {
      const rem = Math.max(0, it.qty - it.receivedQty);
      const raw = itemQtys[it.id] ?? String(rem);
      const parsed = Math.floor(Number(raw));
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > rem) {
        toast(
          bi(`「${it.name}」本次验收数量应在 0~${rem} 之间`, `Quantity for "${it.name}" must be between 0 and ${rem}`),
          'error',
        );
        return;
      }
      numericQtys[it.id] = parsed;
    }
    const res = await attempt(
      () =>
        procApi.reqReceive(req.id, {
          receiver: receiver.trim(),
          receivedDate,
          fileId,
          note: note.trim(),
          itemModes,
          itemQtys: numericQtys,
          closeShort: hasShortRemainder ? closeShort : false,
        }),
    );
    if (res) {
      const isDone = res.requisition.status === 'received';
      toast(
        isDone
          ? bi(
              `验收完成：补货 ${res.restockedItems.length} 项，新建入库 ${res.createdItems.length} 项`,
              `Received: restocked ${res.restockedItems.length}, created ${res.createdItems.length} supply item(s)`,
            )
          : bi(
              `部分到货已入库（补货 ${res.restockedItems.length}，新建 ${res.createdItems.length}），剩余待继续验收`,
              `Partial receipt stocked (${res.restockedItems.length} restocked, ${res.createdItems.length} created); remaining stays in transit`,
            ),
        'ok',
      );
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={<><Icon name="box" /> {bi('确认到货并自动入库', 'Confirm Receipt & Auto-Restock')} · {req.code}</>}
      onClose={onClose}
      width={660}
      footer={
        <>
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={() => void submit()} data-testid="proc-receive-confirm">
            <Icon name="check" size={14} /> {bi('确认验收入库', 'Confirm & Stock In')}
          </button>
        </>
      }
    >
      <div className="notice" style={{ marginBottom: 10 }}>
        {bi(
          `验收确认后将按本次实收数量原子写入「物料登记与领用」台账${chosen ? `，并同步写入供应商「${chosen.vendor}」` : ''}。支持分批收货。`,
          `Confirming receipt atomically stocks the entered quantities into Supplies${chosen ? ` with vendor "${chosen.vendor}"` : ''}. Supports partial batches.`,
        )}
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('验收人 *', 'Receiver *')}</span>
          <input
            className="input"
            list="proc-receive-hr-employees"
            value={receiver}
            onChange={(e) => setReceiver(e.target.value)}
            placeholder={bi('填写收货验收人', 'Name of receiver')}
            autoFocus
            data-testid="proc-receiver-input"
          />
          <datalist id="proc-receive-hr-employees">
            {hrEmployees.map((emp) => (
              <option key={emp.id} value={emp.name}>
                {[emp.empCode, emp.department].filter(Boolean).join(' · ')}
              </option>
            ))}
          </datalist>
        </label>
        <label className="form-row grow">
          <span>{bi('到货验收日期', 'Received Date')}</span>
          <input
            className="input"
            type="date"
            value={receivedDate}
            onChange={(e) => setReceivedDate(e.target.value)}
            data-testid="proc-received-date"
          />
        </label>
      </div>

      {req.items.length > 0 && (
        <div className="v5-social-nested" style={{ marginTop: 8, marginBottom: 8 }}>
          <div className="v5-social-nested-head">
            <span className="small muted">{bi('本次到货实收明细（可修改为部分收货数量）', 'Items to Receive (Editable for Partial Delivery)')}</span>
          </div>
          {req.items.map((it) => {
            const rem = Math.max(0, it.qty - it.receivedQty);
            return (
              <div key={it.id} className="row between center gap wrap" style={{ padding: '4px 0' }}>
                <div className="row gap center wrap">
                  <b>{it.name}</b>
                  {it.spec && <span className="muted small">{it.spec}</span>}
                  <span className="muted small mono">
                    {bi(`已收 ${it.receivedQty}/${it.qty} ${it.unit}`, `rcvd ${it.receivedQty}/${it.qty} ${it.unit}`)}
                  </span>
                </div>
                <div className="row gap center wrap">
                  <label className="row gap center small">
                    <span className="muted">{bi('本次实收', 'Receive')}</span>
                    <input
                      className="input input-sm mono"
                      style={{ width: 72 }}
                      type="number"
                      min={0}
                      max={rem}
                      disabled={rem === 0}
                      value={itemQtys[it.id] ?? String(rem)}
                      onChange={(e) => setItemQtys({ ...itemQtys, [it.id]: e.target.value })}
                      data-testid={`proc-receive-qty-${it.id}`}
                    />
                    <span className="muted">/ {rem} {it.unit}</span>
                  </label>
                  {it.adminItemId ? (
                    <span className="v5-status-pill st-active">{bi('补货至现有台账', 'Restock Existing')}</span>
                  ) : (
                    <div className="row gap center">
                      <span className="v5-status-pill mode-reusable">{bi('新建台账', 'Create New')}</span>
                      <select
                        className="input input-sm"
                        value={itemModes[it.id] ?? 'consumable'}
                        onChange={(e) => setItemModes({ ...itemModes, [it.id]: e.target.value as AdminItemMode })}
                      >
                        <option value="consumable">{bi('消耗品', 'Consumable')}</option>
                        <option value="reusable">{bi('可借还资产', 'Reusable')}</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {hasShortRemainder && (
            <label className="checkbox small" style={{ marginTop: 8 }}>
              <input
                type="checkbox"
                checked={closeShort}
                onChange={(e) => setCloseShort(e.target.checked)}
                data-testid="proc-receive-close-short"
              />
              {bi('短收结案（剩余未到货不再补收，直接将请购单标为「已验收入库」）', 'Short-close (mark requisition as fully received without waiting for remainder)')}
            </label>
          )}
        </div>
      )}

      <FilePickerField
        label={bi('关联签收单 / 送货单 / 发票（可选）', 'Delivery Receipt / Invoice (Optional)')}
        fileId={fileId}
        fileName={fileName}
        onPick={(f) => {
          setFileId(f.id);
          setFileName(f.name);
        }}
        placeholder={bi('搜索 Vektor 内送货单/发票…', 'Search receipt or invoice…')}
      />
      <label className="form-row">
        <span>{bi('验收备注', 'Inspection Note')}</span>
        <input
          className="input"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={bi('如 包装完好，数量核对无误', 'e.g. Packaging intact, quantity verified')}
          data-testid="proc-receive-note"
        />
      </label>
    </Modal>
  );
}
