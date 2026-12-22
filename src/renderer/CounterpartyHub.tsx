import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  SAMPLE_STATUS_LABEL, SAMPLE_STATUS_LABEL_EN,
  adminPlatformLabel, adminStatusLabel, api, fmtDate,
  type AppState, type CounterpartyContact, type CounterpartyHubItem, type CounterpartyInput,
  type CounterpartyKind, type CounterpartyRisk, type CounterpartySoaData, type NewPublishRecord, type SampleStatus,
} from './api';
import { attempt, confirmDialog, Icon, Modal, toast } from './ui';
import { useLocale } from './i18n';

const KIND_LABELS: Record<CounterpartyKind, { zh: string; en: string }> = {
  customer: { zh: '客户', en: 'Customer' },
  supplier: { zh: '供应商', en: 'Supplier' },
  influencer: { zh: '达人 / KOL', en: 'Creator / KOL' },
  both: { zh: '客商兼有', en: 'Customer & Supplier' },
};

const RISK_LABELS: Record<CounterpartyRisk, { zh: string; en: string }> = {
  normal: { zh: '常规', en: 'Normal' },
  vip: { zh: '重点 VIP', en: 'VIP' },
  watch: { zh: '账期关注', en: 'Watch' },
  blocked: { zh: '暂停往来', en: 'Blocked' },
};

const fmtMoney = (centsVal: number) =>
  (centsVal / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function CounterpartyHub({
  state,
  dataVersion,
  search,
  onSearchChange,
  privacyMode = false,
  onSelectFile,
  onOpenSocial,
  onCreateSocialDraft,
  onJumpToTab,
  onPackFiles,
  onMutated,
}: {
  state: AppState;
  dataVersion: number;
  search: string;
  onSearchChange: (q: string) => void;
  privacyMode?: boolean;
  onSelectFile: (id: number) => void;
  onOpenSocial: () => void;
  onCreateSocialDraft: (draft: NewPublishRecord & { fileName?: string }) => void;
  onJumpToTab: (tab: 'sales' | 'purchases' | 'invoices' | 'commitments' | 'procurement', opts?: { search?: string }) => void;
  onPackFiles?: (fileIds: number[], defaultTitle?: string) => void;
  onMutated: () => Promise<void>;
}) {
  const { isEn, bi } = useLocale();
  const [kindFilter, setKindFilter] = useState<CounterpartyKind | 'all'>('all');
  const [riskFilter, setRiskFilter] = useState<CounterpartyRisk | 'all'>('all');
  const [items, setItems] = useState<CounterpartyHubItem[]>([]);
  const [editorTarget, setEditorTarget] = useState<CounterpartyInput | null>(null);
  const [mergeTarget, setMergeTarget] = useState<CounterpartyHubItem | null>(null);
  const [soaTarget, setSoaTarget] = useState<{ partyName: string; masterId?: number; fileIds?: number[] } | null>(null);

  const load = useCallback(async () => {
    const list = await api.counterpartyList({
      q: search,
      kind: kindFilter,
      riskTag: riskFilter,
    });
    setItems(list);
  }, [search, kindFilter, riskFilter]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const savedMasters = useMemo(
    () => items.filter((x) => x.master !== null).map((x) => x.master!),
    [items],
  );

  const kpis = useMemo(() => {
    const arByCur = new Map<string, number>();
    const apByCur = new Map<string, number>();
    let masterCount = 0;
    let activeSamples = 0;
    for (const it of items) {
      if (it.master) masterCount += 1;
      activeSamples += it.activeSampleCount;
      for (const l of it.ledgers) {
        if (l.receivableCents > 0) arByCur.set(l.currency, (arByCur.get(l.currency) ?? 0) + l.receivableCents);
        if (l.payableCents > 0) apByCur.set(l.currency, (apByCur.get(l.currency) ?? 0) + l.payableCents);
      }
    }
    const fmtCurrencies = (m: Map<string, number>) =>
      m.size
        ? [...m.entries()].map(([cur, c]) => `${cur} ${fmtMoney(c)}`).join(' / ')
        : '—';
    return {
      total: items.length,
      masterCount,
      activeSamples,
      arText: fmtCurrencies(arByCur),
      apText: fmtCurrencies(apByCur),
    };
  }, [items]);

  const afterSave = async () => {
    await load();
    await onMutated();
  };

  const openEditorFor = (d: CounterpartyHubItem) => {
    if (d.master) {
      setEditorTarget({ ...d.master });
    } else {
      setEditorTarget({
        name: d.name,
        kind: d.kind,
        aliases: [],
        currency: d.ledgers[0]?.currency || 'CNY',
        riskTag: 'normal',
        contacts: [],
      });
    }
  };

  const copyBillingInfo = async (d: CounterpartyHubItem) => {
    if (!d.master) return;
    const text = await attempt(() => api.counterpartyBillingText(d.master!.id, isEn ? 'en' : 'zh'));
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast(bi('已复制开票与收款资料到剪贴板', 'Billing info copied to clipboard'), 'ok');
    } catch {
      toast(bi('无法写入剪贴板，请手动复制', 'Clipboard unavailable'), 'error');
    }
  };

  return (
    <div className="v5-admin-section" data-testid="admin-counterparties-pane">
      <div className="v5-admin-kpis">
        <div className="v5-admin-kpi">
          <span>{bi('往来档案总数', 'Counterparties')}</span>
          <b>{kpis.total}</b>
        </div>
        <div className="v5-admin-kpi">
          <span>{bi('已建 CRM/SRM 主档', 'Master Profiles')}</span>
          <b>{kpis.masterCount}</b>
        </div>
        <div className="v5-admin-kpi">
          <span>{bi('寄样跟进中', 'Active Samples')}</span>
          <b>{kpis.activeSamples}</b>
        </div>
        {!privacyMode && (
          <>
            <div className="v5-admin-kpi">
              <span>{bi('应收未收 (AR)', 'Receivable (AR)')}</span>
              <b className="small">{kpis.arText}</b>
            </div>
            <div className="v5-admin-kpi">
              <span>{bi('应付未付 (AP)', 'Payable (AP)')}</span>
              <b className="small">{kpis.apText}</b>
            </div>
          </>
        )}
      </div>

      <div className="v5-admin-toolbar">
        <input
          className="input input-sm"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={bi('搜往来单位、别名、税号、快递单号、物料、印章…', 'Search party, alias, tax ID, tracking no, item…')}
          data-testid="admin-cp-q"
        />
        <select
          className="input input-sm"
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value as CounterpartyKind | 'all')}
          data-testid="cp-kind-filter"
        >
          <option value="all">{bi('全部角色', 'All Roles')}</option>
          {(Object.keys(KIND_LABELS) as CounterpartyKind[]).map((k) => (
            <option key={k} value={k}>{bi(KIND_LABELS[k].zh, KIND_LABELS[k].en)}</option>
          ))}
        </select>
        <select
          className="input input-sm"
          value={riskFilter}
          onChange={(e) => setRiskFilter(e.target.value as CounterpartyRisk | 'all')}
          data-testid="cp-risk-filter"
        >
          <option value="all">{bi('全部等级', 'All Tiers')}</option>
          {(Object.keys(RISK_LABELS) as CounterpartyRisk[]).map((k) => (
            <option key={k} value={k}>{bi(RISK_LABELS[k].zh, RISK_LABELS[k].en)}</option>
          ))}
        </select>
        <div className="spacer" />
        <button
          className="btn btn-sm btn-primary"
          onClick={() => setEditorTarget({ name: '', kind: 'customer', aliases: [], contacts: [], currency: 'CNY', riskTag: 'normal' })}
          data-testid="cp-new-master"
        >
          <Icon name="plus" size={14} /> {bi('新建往来单位主档', 'New Master Profile')}
        </button>
      </div>

      {!items.length ? (
        <div className="empty-state">
          <Icon name="clipboard" size={32} />
          <h3>{bi('暂无外部客户 / 供应商 / 达人往来记录', 'No External Counterparty Records')}</h3>
          <p>{bi('可点击右上角“新建往来单位主档”录入税号、开户行、联系人与别名归并；也可在物料寄样、用印或台账录入时自动汇集。', 'Click "New Master Profile" to record billing, tax ID, contacts, and aliases, or record sample/seal/trade entries to auto-aggregate here.')}</p>
        </div>
      ) : (
        <div className="v5-cp-list">
          {items.map((d) => (
            <div key={d.key} className="v5-cp-card" data-testid="admin-cp-card">
              <div className="v5-cp-head">
                <div className="row center gap wrap">
                  <b>{d.name}</b>
                  <span className="pill">{bi(KIND_LABELS[d.kind].zh, KIND_LABELS[d.kind].en)}</span>
                  {d.master ? (
                    <span className="v5-status-pill is-ok">{bi('已建主档', 'Master')}</span>
                  ) : (
                    <span className="mini-badge">{bi('自动归集', 'Auto-Grouped')}</span>
                  )}
                  {d.riskTag !== 'normal' && (
                    <span className={`v5-status-pill ${d.riskTag === 'vip' ? 'is-ok' : d.riskTag === 'blocked' ? 'is-danger' : 'is-warn'}`}>
                      {bi(RISK_LABELS[d.riskTag].zh, RISK_LABELS[d.riskTag].en)}
                    </span>
                  )}
                  {d.convertedToOrder && (
                    <span className="v5-status-pill is-ok">{bi('寄样转成交', 'Sample Converted')}</span>
                  )}
                  {d.activeSampleCount > 0 && (
                    <span className="v5-status-pill is-warn">{bi(`${d.activeSampleCount} 笔跟进中`, `${d.activeSampleCount} active`)}</span>
                  )}
                  {d.aliases.map((a) => (
                    <span key={a} className="pill small" title={bi('已归并别名', 'Merged alias')}>
                      ≡ {a}
                    </span>
                  ))}
                </div>

                <div className="row center gap wrap">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => openEditorFor(d)}
                    data-testid="cp-edit-master"
                  >
                    <Icon name="edit" size={13} /> {d.master ? bi('编辑主档', 'Edit Master') : bi('建档补全', 'Create Master')}
                  </button>
                  {d.master && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => copyBillingInfo(d)}
                      data-testid="cp-copy-billing"
                    >
                      <Icon name="copy" size={13} /> {bi('复制开票资料', 'Copy Billing')}
                    </button>
                  )}
                  {savedMasters.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setMergeTarget(d)}
                      data-testid="cp-merge-btn"
                    >
                      {bi('合并别名', 'Merge Alias')}
                    </button>
                  )}
                  {!privacyMode && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setSoaTarget({ partyName: d.name, masterId: d.master?.id, fileIds: d.files.map((f) => f.id) })}
                      data-testid="cp-soa-btn"
                    >
                      <Icon name="fileText" size={13} /> {bi('对账单 SOA', 'SOA Statement')}
                    </button>
                  )}
                  {onPackFiles && d.files.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onPackFiles(d.files.map((f) => f.id), `${d.name} 交付包`)}
                      data-testid="cp-pack-files"
                    >
                      <Icon name="archive" size={13} /> {bi(`打包外发 (${d.files.length})`, `Pack (${d.files.length})`)}
                    </button>
                  )}
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() =>
                      onCreateSocialDraft({
                        fileId: d.files[0]?.id ?? null,
                        fileName: d.files[0]?.name ?? '',
                        platform: state.platforms[0] ?? 'TikTok',
                        status: '待剪',
                        date: '',
                        note: `客户/达人：${d.name}`,
                      })
                    }
                    data-testid="admin-cp-to-social"
                  >
                    <Icon name="share" size={13} /> {bi('转建社媒排期', 'Create Social Plan')}
                  </button>
                </div>
              </div>

              <div className="v5-cp-hub-meta">
                <span className="muted small">
                  {bi(
                    `寄样/领用 ${d.sampleLogs.length} · 用印 ${d.sealLogs.length} · 关联文件 ${d.files.length} · 社媒排期 ${d.publishRecords.length}`,
                    `Samples ${d.sampleLogs.length} · Seals ${d.sealLogs.length} · Files ${d.files.length} · Social ${d.publishRecords.length}`,
                  )}
                  {d.followUpCount > 0 && ` · ${bi(`跟进 ${d.followUpCount} 次 (${d.lastFollowUpDate} ${d.lastFollowUpStage})`, `Follow-ups ${d.followUpCount} (${d.lastFollowUpDate})`)}`}
                </span>
                {!privacyMode && d.ledgers.length > 0 && (
                  <div className="row center gap wrap">
                    {d.ledgers.map((l) => (
                      <span key={l.currency} className="pill small mono">
                        {l.currency}
                        {l.receivableCents > 0 ? ` · ${bi('应收', 'AR')} ${fmtMoney(l.receivableCents)}` : ''}
                        {l.payableCents > 0 ? ` · ${bi('应付', 'AP')} ${fmtMoney(l.payableCents)}` : ''}
                        {l.overdueReceivableCents + l.overduePayableCents > 0 ? ` · ${bi('逾期', 'Overdue')} ${fmtMoney(l.overdueReceivableCents + l.overduePayableCents)}` : ''}
                      </span>
                    ))}
                  </div>
                )}
                <div className="row center gap wrap">
                  {!privacyMode && d.tradeOrders > 0 && (
                    <button
                      type="button"
                      className="link small"
                      onClick={() => onJumpToTab(d.purchaseOrderCount > 0 && d.salesOrderCount === 0 ? 'purchases' : 'sales', { search: d.name })}
                      data-testid="admin-cp-jump-trade"
                    >
                      {bi(`台账订单 ${d.tradeOrders}`, `Orders ${d.tradeOrders}`)}
                    </button>
                  )}
                  {!privacyMode && d.invoices > 0 && (
                    <button type="button" className="link small" onClick={() => onJumpToTab('invoices', { search: d.name })} data-testid="admin-cp-jump-invoices">
                      {bi(`发票 ${d.invoices}`, `Invoices ${d.invoices}`)}
                    </button>
                  )}
                  {!privacyMode && d.commitments > 0 && (
                    <button type="button" className="link small" onClick={() => onJumpToTab('commitments', { search: d.name })} data-testid="admin-cp-jump-commitments">
                      {bi(`周期事项 ${d.commitments}`, `Commitments ${d.commitments}`)}
                    </button>
                  )}
                  {d.quotes > 0 && (
                    <button type="button" className="link small" onClick={() => onJumpToTab('procurement', { search: d.name })} data-testid="admin-cp-jump-quotes">
                      {bi(`比价报价 ${d.quotes}`, `Quotes ${d.quotes}`)}
                    </button>
                  )}
                </div>
              </div>

              {d.master && (d.master.taxId || d.master.paymentTerms || d.master.contacts.length > 0) && (
                <div className="v5-cp-hub-billing muted small">
                  {d.master.taxId && <span>{bi(`税号：${d.master.taxId}`, `Tax ID: ${d.master.taxId}`)}</span>}
                  {d.master.paymentTerms && <span>{bi(`账期：${d.master.paymentTerms}`, `Terms: ${d.master.paymentTerms}`)}</span>}
                  {d.master.contacts[0] && (
                    <span>
                      {bi('联系人：', 'Contact: ')}
                      {[d.master.contacts[0].name, d.master.contacts[0].phone, d.master.contacts[0].email].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </div>
              )}

              {d.sampleLogs.length > 0 && (
                <div className="v5-cp-section">
                  <span className="small muted">{bi('寄样 / 物料往来', 'Samples & Item Transfers')}</span>
                  <div className="v5-cp-rows">
                    {d.sampleLogs.map((l) => (
                      <div key={l.id} className="v5-cp-row">
                        <span>
                          <b>{l.itemName}</b> × {l.qty}{l.itemUnit}
                          {l.trackingNo && <span className="pill mono" style={{ marginLeft: 6 }}>{bi('单号 ', 'Track ')}{l.trackingNo}</span>}
                          {l.purpose && <span className="muted small"> · {l.purpose}</span>}
                        </span>
                        <div className="row center gap wrap">
                          <select
                            className="input input-xs"
                            value={l.sampleStatus}
                            onChange={async (e) => {
                              await attempt(() => api.adminUpdateSample(l.id, { sampleStatus: e.target.value as SampleStatus }), bi('已更新寄样状态', 'Sample status updated'));
                              await afterSave();
                            }}
                            data-testid="admin-cp-sample-status"
                          >
                            {(Object.keys(SAMPLE_STATUS_LABEL) as SampleStatus[]).map((k) => (
                              <option key={k || 'none'} value={k}>{adminStatusLabel(SAMPLE_STATUS_LABEL, SAMPLE_STATUS_LABEL_EN, k, isEn)}</option>
                            ))}
                          </select>
                          <input
                            className="input input-xs"
                            type="date"
                            value={l.followUpDate}
                            title={bi('寄样跟进 / 催片提醒日', 'Sample follow-up reminder date')}
                            onChange={async (e) => {
                              await attempt(() => api.adminUpdateSample(l.id, { followUpDate: e.target.value }), bi('已更新跟进日', 'Follow-up date updated'));
                              await afterSave();
                            }}
                            data-testid="admin-cp-followup"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {d.sealLogs.length > 0 && (
                <div className="v5-cp-section">
                  <span className="small muted">{bi('用印记录', 'Seal History')}</span>
                  <div className="row gap wrap">
                    {d.sealLogs.map((s) => (
                      <span key={s.id} className="pill">
                        {[s.itemName, ...(s.sealMeta?.extraSeals ?? []).map((x) => x.name)].join(' + ')}
                        {s.purpose ? ` · ${s.purpose}` : ''}
                        {s.sealMeta?.auditCode ? ` · ${s.sealMeta.auditCode}` : ''}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {d.files.length > 0 && (
                <div className="v5-cp-section">
                  <span className="small muted">{bi('关联文件', 'Linked Files')}</span>
                  <div className="row gap wrap">
                    {d.files.map((f) => (
                      <button key={f.id} className="link small" onClick={() => onSelectFile(f.id)}>{f.name}</button>
                    ))}
                  </div>
                </div>
              )}

              {d.publishRecords.length > 0 && (
                <div className="v5-cp-section">
                  <div className="row between center">
                    <span className="small muted">{bi('关联社媒排期', 'Linked Social Schedules')}</span>
                    <button className="link small" onClick={onOpenSocial}>{bi('前往社媒看板', 'Open Social Board')}</button>
                  </div>
                  <div className="row gap wrap">
                    {d.publishRecords.map((p) => (
                      <span key={p.id} className="pill">
                        【{adminPlatformLabel(p.platform, isEn)}】{p.account || p.brand || bi('未指定账号', 'Unassigned')} · {p.status}{p.date ? ` · ${p.date}` : ''}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {editorTarget && (
        <CounterpartyEditorModal
          initial={editorTarget}
          onClose={() => setEditorTarget(null)}
          onSaved={afterSave}
        />
      )}
      {mergeTarget && (
        <MergeAliasModal
          source={mergeTarget}
          masters={savedMasters.filter((m) => m.id !== mergeTarget.master?.id)}
          onClose={() => setMergeTarget(null)}
          onMerged={afterSave}
        />
      )}
      {soaTarget && (
        <CounterpartySoaModal
          partyName={soaTarget.partyName}
          masterId={soaTarget.masterId}
          fileIds={soaTarget.fileIds}
          onPackFiles={onPackFiles}
          onClose={() => setSoaTarget(null)}
        />
      )}
    </div>
  );
}

function CounterpartyEditorModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: CounterpartyInput;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [form, setForm] = useState<CounterpartyInput>(() => ({
    currency: 'CNY',
    kind: 'customer',
    riskTag: 'normal',
    aliases: [],
    contacts: [],
    ...initial,
  }));
  const [aliasText, setAliasText] = useState(() => (initial.aliases ?? []).join(', '));
  const [contacts, setContacts] = useState<CounterpartyContact[]>(() =>
    initial.contacts?.length ? initial.contacts : [{ name: '', role: '', phone: '', email: '' }],
  );

  const save = async () => {
    const aliases = aliasText
      .split(/[,，\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const saved = await attempt(
      () => api.counterpartySave({ ...form, aliases, contacts }),
      bi('往来单位主档已保存', 'Master profile saved'),
    );
    if (saved) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={form.id ? bi('编辑往来单位主档', 'Edit Master Profile') : bi('新建往来单位主档', 'New Master Profile')}
      onClose={onClose}
      width={720}
      footer={
        <>
          {form.id && (
            <button
              className="btn"
              onClick={async () => {
                if (await confirmDialog(bi('删除主档', 'Delete Master'), bi(`确定删除「${form.name}」的 CRM 主档吗？订单与寄样原始记录不受影响。`, `Delete master profile "${form.name}"? Underlying orders/logs remain intact.`), bi('删除', 'Delete'), true)) {
                  await attempt(() => api.counterpartyDelete(form.id!), bi('主档已删除', 'Master deleted'));
                  await onSaved();
                  onClose();
                }
              }}
            >
              {bi('删除主档', 'Delete')}
            </button>
          )}
          <div className="spacer" />
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={save} data-testid="cp-master-save">{bi('保存主档', 'Save Profile')}</button>
        </>
      }
    >
      <div className="field-row">
        <label>{bi('标准名称', 'Canonical Name')}</label>
        <input className="input grow" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="cp-master-name" />
        <label className="small">{bi('角色', 'Role')}</label>
        <select className="input" value={form.kind ?? 'customer'} onChange={(e) => setForm({ ...form, kind: e.target.value as CounterpartyKind })}>
          {(Object.keys(KIND_LABELS) as CounterpartyKind[]).map((k) => (
            <option key={k} value={k}>{bi(KIND_LABELS[k].zh, KIND_LABELS[k].en)}</option>
          ))}
        </select>
        <select className="input" value={form.riskTag ?? 'normal'} onChange={(e) => setForm({ ...form, riskTag: e.target.value as CounterpartyRisk })}>
          {(Object.keys(RISK_LABELS) as CounterpartyRisk[]).map((k) => (
            <option key={k} value={k}>{bi(RISK_LABELS[k].zh, RISK_LABELS[k].en)}</option>
          ))}
        </select>
      </div>

      <div className="field-row">
        <label>{bi('归并别名', 'Aliases')}</label>
        <input
          className="input grow"
          value={aliasText}
          onChange={(e) => setAliasText(e.target.value)}
          placeholder={bi('多个别名用逗号分隔，如：Acme, ACME Ltd（会自动归并到同一档案）', 'Comma-separated aliases merged into this dossier')}
          data-testid="cp-master-aliases"
        />
      </div>

      <div className="field-row">
        <label>{bi('开票抬头', 'Invoice Title')}</label>
        <input className="input grow" value={form.invoiceTitle ?? ''} onChange={(e) => setForm({ ...form, invoiceTitle: e.target.value })} />
        <label className="small">{bi('税号 / 信用代码', 'Tax ID')}</label>
        <input className="input" value={form.taxId ?? ''} onChange={(e) => setForm({ ...form, taxId: e.target.value })} data-testid="cp-master-taxid" />
      </div>

      <div className="field-row">
        <label>{bi('开户银行', 'Bank Name')}</label>
        <input className="input grow" value={form.bankName ?? ''} onChange={(e) => setForm({ ...form, bankName: e.target.value })} />
        <label className="small">{bi('银行账号', 'Account No')}</label>
        <input className="input grow mono" value={form.bankAccount ?? ''} onChange={(e) => setForm({ ...form, bankAccount: e.target.value })} />
      </div>

      <div className="field-row">
        <label>{bi('单位地址', 'Address')}</label>
        <input className="input grow" value={form.address ?? ''} onChange={(e) => setForm({ ...form, address: e.target.value })} />
      </div>

      <div className="field-row">
        <label>{bi('付款账期', 'Payment Terms')}</label>
        <input className="input grow" value={form.paymentTerms ?? ''} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} placeholder="30%定金，出货前结清 / Net 30" />
        <label className="small">{bi('默认币种', 'Currency')}</label>
        <input className="input input-sm" style={{ width: 76 }} value={form.currency ?? 'CNY'} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} />
      </div>

      <div className="v5-cp-section" style={{ marginTop: 8 }}>
        <div className="row between center">
          <b className="small">{bi('联系人清单', 'Contacts')}</b>
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => setContacts([...contacts, { name: '', role: '', phone: '', email: '' }])}
          >
            + {bi('添加联系人', 'Add Contact')}
          </button>
        </div>
        {contacts.map((c, idx) => (
          <div key={idx} className="row gap wrap" style={{ marginTop: 6 }}>
            <input
              className="input input-sm"
              style={{ width: 120 }}
              value={c.name}
              onChange={(e) => setContacts(contacts.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
              placeholder={bi('姓名', 'Name')}
            />
            <input
              className="input input-sm"
              style={{ width: 100 }}
              value={c.role ?? ''}
              onChange={(e) => setContacts(contacts.map((x, i) => (i === idx ? { ...x, role: e.target.value } : x)))}
              placeholder={bi('职务', 'Role')}
            />
            <input
              className="input input-sm grow"
              value={c.phone ?? ''}
              onChange={(e) => setContacts(contacts.map((x, i) => (i === idx ? { ...x, phone: e.target.value } : x)))}
              placeholder={bi('电话 / WhatsApp', 'Phone')}
            />
            <input
              className="input input-sm grow"
              value={c.email ?? ''}
              onChange={(e) => setContacts(contacts.map((x, i) => (i === idx ? { ...x, email: e.target.value } : x)))}
              placeholder="Email"
            />
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => setContacts(contacts.filter((_, i) => i !== idx))}
              aria-label="Remove contact"
            >
              ×
            </button>
          </div>
        ))}
      </div>

      <div className="field-row" style={{ marginTop: 8 }}>
        <label>{bi('备注', 'Note')}</label>
        <input className="input grow" value={form.note ?? ''} onChange={(e) => setForm({ ...form, note: e.target.value })} />
      </div>
    </Modal>
  );
}

function MergeAliasModal({
  source,
  masters,
  onClose,
  onMerged,
}: {
  source: CounterpartyHubItem;
  masters: { id: number; name: string }[];
  onClose: () => void;
  onMerged: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [targetMasterId, setTargetMasterId] = useState<number>(() => masters[0]?.id ?? source.master?.id ?? 0);
  const [customAlias, setCustomAlias] = useState(() => (source.master ? '' : source.name));

  const submit = async () => {
    const aliasToAdd = customAlias.trim() || source.name;
    const tid = source.master && !masters.length ? source.master.id : targetMasterId;
    if (!tid || !aliasToAdd) return;
    const res = await attempt(() => api.counterpartyMergeAlias(tid, aliasToAdd), bi('别名已归并至主档', 'Alias merged into master'));
    if (res) {
      await onMerged();
      onClose();
    }
  };

  return (
    <Modal
      title={bi(`归并别名：${source.name}`, `Merge Alias: ${source.name}`)}
      onClose={onClose}
      width={520}
      footer={
        <>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={submit} disabled={!targetMasterId}>
            {bi('确认归并', 'Confirm Merge')}
          </button>
        </>
      }
    >
      <p className="muted small">
        {bi(
          '将一个零散名称（或重复主档）作为别名归并到目标标准主档后，所有订单、发票、寄样与用印记录会自动汇总显示在同一个卡片和对账单中。',
          'Merging folds orders, invoices, samples, and seal logs under the chosen canonical master profile.',
        )}
      </p>
      {source.master && masters.length === 0 ? (
        <div className="field-row">
          <label>{bi('新增别名', 'Add Alias')}</label>
          <input
            className="input grow"
            value={customAlias}
            onChange={(e) => setCustomAlias(e.target.value)}
            placeholder={bi('输入需要归并的旧简称/英文名', 'Old name or abbreviation')}
          />
        </div>
      ) : (
        <>
          <div className="field-row">
            <label>{bi('归并到主档', 'Target Master')}</label>
            <select className="input grow" value={targetMasterId} onChange={(e) => setTargetMasterId(Number(e.target.value))}>
              {source.master && <option value={source.master.id}>{source.master.name} ({bi('当前主档', 'Current')})</option>}
              {masters.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </div>
          <div className="field-row">
            <label>{bi('别名名称', 'Alias Name')}</label>
            <input
              className="input grow"
              value={customAlias}
              onChange={(e) => setCustomAlias(e.target.value)}
              placeholder={source.name}
            />
          </div>
        </>
      )}
    </Modal>
  );
}

function CounterpartySoaModal({
  partyName,
  masterId,
  fileIds,
  onPackFiles,
  onClose,
}: {
  partyName: string;
  masterId?: number;
  fileIds?: number[];
  onPackFiles?: (fileIds: number[], defaultTitle?: string) => void;
  onClose: () => void;
}) {
  const { isEn, bi } = useLocale();
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [soa, setSoa] = useState<CounterpartySoaData | null>(null);

  const loadSoa = useCallback(async () => {
    const res = await attempt(() => api.counterpartySoaPreview({ partyName, masterId, fromDate, toDate }));
    if (res) setSoa(res);
  }, [partyName, masterId, fromDate, toDate]);

  useEffect(() => {
    void loadSoa();
  }, [loadSoa]);

  const exportFile = async (format: 'docx' | 'md') => {
    const res = await attempt(() =>
      api.counterpartyExportSoa({
        partyName,
        masterId,
        fromDate,
        toDate,
        format,
        locale: isEn ? 'en' : 'zh',
      }),
    );
    if (res) {
      toast(bi(`已导出对账单：${res.file}`, `Exported SOA: ${res.file}`), 'ok');
    }
  };

  return (
    <Modal
      title={<><Icon name="fileText" /> {bi(`往来对账单 SOA · ${partyName}`, `Statement of Account · ${partyName}`)}</>}
      onClose={onClose}
      width={900}
      footer={
        <>
          <span className="muted small grow">{soa ? bi(`账龄基准日 ${soa.asOf} · 共 ${soa.orders.length} 笔订单 / ${soa.transfers.length} 笔流水`, `As of ${soa.asOf} · ${soa.orders.length} order(s) / ${soa.transfers.length} transfer(s)`) : ''}</span>
          <button className="btn" onClick={onClose}>{bi('关闭', 'Close')}</button>
          {onPackFiles && (fileIds?.length ?? 0) > 0 && (
            <button
              className="btn"
              onClick={() => {
                onClose();
                onPackFiles(fileIds!, `${partyName} 交付包`);
              }}
              data-testid="cp-soa-pack-btn"
            >
              <Icon name="archive" size={13} /> {bi(`打包外发关联文件 (${fileIds!.length})`, `Pack Linked Files (${fileIds!.length})`)}
            </button>
          )}
          <button className="btn" onClick={() => exportFile('md')} data-testid="cp-soa-export-md">
            {bi('导出 Markdown (.md)', 'Export Markdown (.md)')}
          </button>
          <button className="btn btn-primary" onClick={() => exportFile('docx')} data-testid="cp-soa-export-docx">
            {bi('导出 Word 对账单 (.docx)', 'Export Word SOA (.docx)')}
          </button>
        </>
      }
    >
      <div className="row center gap wrap" style={{ marginBottom: 10 }}>
        <label className="small muted">{bi('对账起止日期', 'Period')}</label>
        <input className="input input-sm" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        <span className="muted">~</span>
        <input className="input input-sm" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        <button className="btn btn-sm" onClick={loadSoa}>{bi('刷新对账', 'Refresh')}</button>
      </div>

      {!soa ? (
        <div className="muted pad">{bi('正在汇总账款与流水…', 'Loading statement…')}</div>
      ) : (
        <div className="v5-soa-body">
          {soa.summaries.length > 0 && (
            <div className="v5-soa-block">
              <b className="small">{bi('分币种汇总与账龄', 'Currency Summary & Aging')}</b>
              <table className="plan-table">
                <thead>
                  <tr>
                    <th>{bi('币种', 'Cur')}</th>
                    <th>{bi('销售总额', 'Sales')}</th>
                    <th>{bi('已收', 'Received')}</th>
                    <th>{bi('应收未收', 'AR Open')}</th>
                    <th>{bi('采购总额', 'Purchases')}</th>
                    <th>{bi('已付', 'Paid')}</th>
                    <th>{bi('应付未付', 'AP Open')}</th>
                    <th>{bi('31天+逾期', '31d+ Overdue')}</th>
                  </tr>
                </thead>
                <tbody>
                  {soa.summaries.map((s) => (
                    <tr key={s.currency} className="mono">
                      <td><b>{s.currency}</b></td>
                      <td>{fmtMoney(s.salesTotalCents)}</td>
                      <td>{fmtMoney(s.salesPaidCents)}</td>
                      <td><b>{fmtMoney(s.receivableCents)}</b></td>
                      <td>{fmtMoney(s.purchaseTotalCents)}</td>
                      <td>{fmtMoney(s.purchasePaidCents)}</td>
                      <td><b>{fmtMoney(s.payableCents)}</b></td>
                      <td>{fmtMoney(s.aging.d31_60Cents + s.aging.d61_90Cents + s.aging.d90PlusCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="v5-soa-block">
            <b className="small">{bi(`订单明细 (${soa.orders.length})`, `Order Breakdown (${soa.orders.length})`)}</b>
            <table className="plan-table">
              <thead>
                <tr>
                  <th>{bi('类型', 'Type')}</th>
                  <th>{bi('单号', 'Order No')}</th>
                  <th>{bi('日期', 'Date')}</th>
                  <th>{bi('到期日', 'Due')}</th>
                  <th>{bi('总额', 'Total')}</th>
                  <th>{bi('已结', 'Settled')}</th>
                  <th>{bi('余额', 'Balance')}</th>
                  <th>{bi('逾期', 'Overdue')}</th>
                </tr>
              </thead>
              <tbody>
                {soa.orders.map((o) => (
                  <tr key={o.id}>
                    <td>{o.kind}</td>
                    <td className="mono"><b>{o.number}</b></td>
                    <td className="mono small">{o.date}</td>
                    <td className="mono small">{o.due || '—'}</td>
                    <td className="mono">{o.currency} {fmtMoney(o.totalCents)}</td>
                    <td className="mono">{fmtMoney(o.paidCents)}</td>
                    <td className="mono"><b>{fmtMoney(o.balanceCents)}</b></td>
                    <td>{o.overdueDays > 0 ? <span className="v5-status-pill is-danger">{o.overdueDays}d</span> : '—'}</td>
                  </tr>
                ))}
                {!soa.orders.length && (
                  <tr>
                    <td colSpan={8} className="muted pad">{bi('本期间暂无订单往来', 'No orders in this period')}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}
