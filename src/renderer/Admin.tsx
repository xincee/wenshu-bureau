import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ADMIN_ITEM_CATEGORIES, ADMIN_ITEM_STATUS_LABEL, ADMIN_ITEM_STATUS_LABEL_EN,
  ADMIN_PHONE_STATUS_LABEL, ADMIN_PHONE_STATUS_LABEL_EN, ADMIN_SOCIAL_PLATFORMS,
  ADMIN_SOCIAL_STATUS_LABEL, ADMIN_SOCIAL_STATUS_LABEL_EN, SAMPLE_STATUS_LABEL, SAMPLE_STATUS_LABEL_EN,
  adminCategoryLabel, adminPlatformLabel, adminStatusLabel, api, fmtDate, formatAdminLogAction, today,
  type AdminItem, type AdminItemInput, type AdminLog, type AdminPhone, type AdminPhoneInput,
  type AdminPhoneStatus, type AdminSocialAccountInput, type AppState, type CounterpartyDossier,
  type NewPublishRecord, type PersonHandover, type SampleStatus,
} from './api';
import {
  AdjustModal, BatchCheckoutModal, CabinetSealModal, CheckoutModal, ItemModal,
  PhoneModal, RestockModal, ReturnModal, SocialAccountModal,
} from './AdminModals';
import { PublishModal } from './Social';
import { attempt, confirmDialog, Icon, toast } from './ui';
import { useLocale } from './i18n';

import {OfficeSkills} from './OfficeSkills';
import {OfficeAgenda} from './OfficeAgenda';
import {InvoiceDesk, type InvoiceExpenseIntent} from './InvoiceDesk';
import {TradeDesk} from './TradeDesk';
import { OfficeForms } from './OfficeForms';
import { HrRosterView } from './HrRoster';
import { CommitmentsDesk } from './CommitmentsDesk';
import { ExpenseDesk } from './ExpenseDesk';
import { ProcurementDesk } from './ProcurementDesk';

export type AdminTab =
  | 'skills'
  | 'agenda'
  | 'invoices'
  | 'sales'
  | 'purchases'
  | 'forms'
  | 'expenses'
  | 'hr'
  | 'commitments'
  | 'procurement'
  | 'phones'
  | 'seals'
  | 'items'
  | 'counterparties'
  | 'handover';

function expireDaysLeft(expireDate: string, todayStr: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expireDate)) return null;
  const target = Date.parse(`${expireDate}T00:00:00Z`);
  const base = Date.parse(`${todayStr}T00:00:00Z`);
  if (Number.isNaN(target) || Number.isNaN(base)) return null;
  return Math.round((target - base) / 86400000);
}

export function AdminView({
  state,
  dataVersion,
  initialTab,
  initialRecordId,
  privacyMode = false,
  onSelectFile,
  onOpenSocial,
  onOpenVault,
  onOpenSealStudio,
  onOpenAttendance,
  onChanged,
}: {
  state: AppState;
  dataVersion: number;
  initialTab?: AdminTab;
  initialRecordId?: string;
  privacyMode?: boolean;
  onSelectFile: (id: number) => void;
  onOpenSocial: () => void;
  onOpenVault: () => void;
  onOpenSealStudio: (sealId?: number) => void;
  onOpenAttendance?: () => void;
  onChanged: () => void;
}) {
  const { isEn, bi } = useLocale();
  const domains:[string,AdminTab[]][]=[
    [bi('办公','Office'),['agenda','skills','forms']],
    [bi('业务与财务','Finance'),['sales','purchases','invoices','expenses','counterparties']],
    [bi('人事与交接','People'),['handover','hr','phones']],
    [bi('资产与采购','Assets'),['items','procurement','commitments','seals']],
  ];
  const labels:Record<AdminTab,string>={
    agenda:bi('办公待办','Work Queue'),skills:bi('办公技能','Office Skills'),forms:bi('自动制表与归档','Forms & Archive'),
    sales:bi('销售台账','Sales'),purchases:bi('供应商付款','Purchases'),invoices:bi('发票档案','Invoices'),
    expenses:bi('报销与备用金','Expenses & Advances'),counterparties:bi('客户/达人往来','Counterparties'),
    hr:bi('员工花名册','HR Roster'),handover:bi('按人交接清单','Handover'),
    phones:bi('手机号与社媒','Phones & Social')+' ('+state.admin.phoneCount+')',
    items:bi('物料登记与领用','Supplies & Assets')+' ('+state.admin.itemCount+')',
    procurement:bi('请购与比价','Procurement'),commitments:bi('周期与车辆台账','Commitments & Fleet'),
    seals:bi('公章与用印','Seals & Stamping')+' ('+state.admin.sealCount+')'
  };
  const [formKey,setFormKey]=useState(() => (initialTab === 'forms' && initialRecordId ? initialRecordId : ''));
  const [formReturnTo, setFormReturnTo] = useState<{ label: string; tab: AdminTab } | null>(null);
  const [procPrefillItem, setProcPrefillItem] = useState<AdminItem | null>(null);
  const [tabSearch, setTabSearch] = useState('');
  const [expSubTab, setExpSubTab] = useState<'expenses' | 'advances' | undefined>(undefined);
  const [invoiceExpenseIntent, setInvoiceExpenseIntent] = useState<InvoiceExpenseIntent | null>(null);
  const PRIVACY_HIDDEN_TABS = useMemo(
    () => new Set<AdminTab>(['hr', 'expenses', 'sales', 'purchases', 'invoices', 'commitments', 'handover']),
    [],
  );
  const sanitizeTab = useCallback(
    (next?: AdminTab): AdminTab => {
      const target = next ?? 'agenda';
      if (privacyMode && PRIVACY_HIDDEN_TABS.has(target)) return 'items';
      return target;
    },
    [privacyMode, PRIVACY_HIDDEN_TABS],
  );
  const [tab, setActiveTab] = useState<AdminTab>(() => sanitizeTab(initialTab));
  const [recordId,setRecordId] = useState(initialTab === 'forms' ? '' : (initialRecordId ?? ''));
  function setTab(next:AdminTab) {
    setRecordId('');
    setTabSearch('');
    setExpSubTab(undefined);
    setInvoiceExpenseIntent(null);
    if(next!=='forms')setFormReturnTo(null);
    setActiveTab(sanitizeTab(next));
  }
  const jumpToTab = (
    next: AdminTab,
    opts?: { search?: string; recordId?: string; subTab?: 'expenses' | 'advances'; expenseIntent?: InvoiceExpenseIntent },
  ) => {
    const cleanNext = sanitizeTab(next);
    if (cleanNext !== 'forms') setFormReturnTo(null);
    setRecordId(opts?.recordId ?? '');
    setTabSearch(opts?.search ?? '');
    setExpSubTab(opts?.subTab);
    setInvoiceExpenseIntent(opts?.expenseIntent ?? null);
    if (opts?.search !== undefined) {
      if (cleanNext === 'items') {
        setItemQ(opts.search);
        setLogQ(opts.search);
      } else if (cleanNext === 'phones') {
        setPhoneQ(opts.search);
      } else if (cleanNext === 'handover' && opts.search) {
        setPerson(opts.search);
      } else if (cleanNext === 'counterparties') {
        setCpQ(opts.search);
      }
    }
    setActiveTab(cleanNext);
  };
  useEffect(() => {
    if (initialTab) {
      if (initialTab === 'forms' && initialRecordId) {
        setFormKey(initialRecordId);
        setRecordId('');
      } else {
        setRecordId(initialRecordId ?? '');
      }
      setTabSearch('');
      setExpSubTab(undefined);
      setInvoiceExpenseIntent(null);
      setActiveTab(sanitizeTab(initialTab));
    }
  }, [initialTab, initialRecordId, sanitizeTab]);
  useEffect(() => {
    if (privacyMode && PRIVACY_HIDDEN_TABS.has(tab)) {
      setActiveTab('items');
    }
  }, [privacyMode, tab, PRIVACY_HIDDEN_TABS]);

  // Phones & nested social accounts
  const [phones, setPhones] = useState<AdminPhone[]>([]);
  const [phoneQ, setPhoneQ] = useState('');
  const [phonePlatform, setPhonePlatform] = useState('');
  const [phoneStatus, setPhoneStatus] = useState('');
  const [editPhone, setEditPhone] = useState<AdminPhoneInput | null>(null);
  const [editSocial, setEditSocial] = useState<(AdminSocialAccountInput & { phoneLabel?: string }) | null>(null);

  // All items & logs (filtered cleanly in memory for instant switching across 物料 / 公章 / 设备)
  const [allItems, setAllItems] = useState<AdminItem[]>([]);
  const [allLogs, setAllLogs] = useState<AdminLog[]>([]);
  const [itemQ, setItemQ] = useState('');
  const [itemCat, setItemCat] = useState('');
  const [itemMode, setItemMode] = useState('');
  const [onlyLow, setOnlyLow] = useState(false);
  const [onlyOpenLoans, setOnlyOpenLoans] = useState(false);
  const [logQ, setLogQ] = useState('');
  const [onlySamples, setOnlySamples] = useState(false);
  const [sealQ, setSealQ] = useState('');
  const [sealFilterId, setSealFilterId] = useState(0);

  // Modals
  const [editItem, setEditItem] = useState<(AdminItemInput & { fileName?: string; hasSealPin?: boolean }) | null>(null);
  const [checkoutTarget, setCheckoutTarget] = useState<AdminItem | null>(null);
  const [restockTarget, setRestockTarget] = useState<AdminItem | null>(null);
  const [returnTarget, setReturnTarget] = useState<AdminLog | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<AdminItem | null>(null);
  const [cabinetSealTarget, setCabinetSealTarget] = useState<AdminItem | null>(null);
  const [batchCheckoutOpen, setBatchCheckoutOpen] = useState(false);
  const [verifyRes, setVerifyRes] = useState<{ fileName: string; sha256: string; matches: AdminLog[] } | null>(null);
  const [publishDraft, setPublishDraft] = useState<(NewPublishRecord & { fileName?: string }) | null>(null);

  // Counterparty dossiers
  const [cpQ, setCpQ] = useState('');
  const [dossiers, setDossiers] = useState<CounterpartyDossier[]>([]);

  // Handover
  const [people, setPeople] = useState<string[]>([]);
  const [person, setPerson] = useState('');
  const [handover, setHandover] = useState<PersonHandover | null>(null);

  const loadAll = useCallback(async () => {
    const [pList, iList, lList, ppl] = await Promise.all([
      api.adminListPhones({ q: phoneQ, platform: phonePlatform, status: phoneStatus }),
      api.adminListItems({}),
      api.adminListLogs({ limit: 350 }),
      api.adminListPeople(),
    ]);
    setPhones(pList);
    setAllItems(iList);
    setAllLogs(lList);
    setPeople(ppl);
    if (!person && ppl.length) setPerson(ppl[0]);
  }, [phoneQ, phonePlatform, phoneStatus, person]);

  useEffect(() => {
    void loadAll();
  }, [dataVersion, phoneQ, phonePlatform, phoneStatus]);

  useEffect(() => {
    if (tab !== 'handover') return;
    const target = person.trim();
    if (!target) {
      setHandover(null);
      return;
    }
    let alive = true;
    void api.adminPersonHandover(target).then((res) => {
      if (alive) setHandover(res);
    });
    return () => {
      alive = false;
    };
  }, [tab, person, dataVersion, phones, allItems, allLogs]);

  useEffect(() => {
    if (tab !== 'counterparties') return;
    let alive = true;
    void api.adminCounterparties(cpQ).then((res) => {
      if (alive) setDossiers(res);
    });
    return () => {
      alive = false;
    };
  }, [tab, cpQ, dataVersion, allLogs]);

  const refreshAfterMutation = async () => {
    await loadAll();
    onChanged();
  };

  const items = useMemo(() => {
    let list = allItems;
    if (itemCat) list = list.filter((x) => x.category === itemCat);
    if (itemMode) list = list.filter((x) => x.mode === itemMode);
    if (onlyLow) list = list.filter((x) => x.lowStock);
    const q = itemQ.trim().toLowerCase();
    if (q) {
      list = list.filter((x) =>
        [x.code, x.name, x.category, x.spec, x.location, x.custodian, x.supplier, x.unitPrice, x.note, ...x.linkedPhones.map((p) => `${p.phoneNumber} ${p.label}`)]
          .join(' ')
          .toLowerCase()
          .includes(q),
      );
    }
    return list;
  }, [allItems, itemCat, itemMode, onlyLow, itemQ]);

  const logs = useMemo(() => {
    let out = allLogs;
    if (onlyOpenLoans) out = out.filter((l) => l.action === 'checkout' && l.itemMode === 'reusable' && l.remainingQty > 0);
    if (onlySamples) out = out.filter((l) => Boolean(l.counterparty || l.trackingNo || l.sampleStatus));
    const q = logQ.trim().toLowerCase();
    if (q) {
      out = out.filter((l) =>
        [l.counterparty, l.trackingNo, l.person, l.purpose, l.note, l.itemName, l.itemCode, l.fileName]
          .join(' ')
          .toLowerCase()
          .includes(q),
      );
    }
    return out;
  }, [allLogs, onlyOpenLoans, onlySamples, logQ]);

  const allSealItems = useMemo(() => allItems.filter((x) => x.category === '证件印章'), [allItems]);

  const sealItems = useMemo(() => {
    const q = sealQ.trim().toLowerCase();
    if (!q) return allSealItems;
    return allSealItems.filter((x) => [x.code, x.name, x.spec, x.location, x.custodian, x.note].join(' ').toLowerCase().includes(q));
  }, [allSealItems, sealQ]);

  const sealLogs = useMemo(
    () =>
      allLogs.filter(
        (l) =>
          (l.action === 'seal' || l.itemCategory === '证件印章')
          && (!sealFilterId || l.itemId === sealFilterId || (l.sealMeta?.extraSeals ?? []).some((x) => x.id === sealFilterId)),
      ),
    [allLogs, sealFilterId],
  );

  const exportCsv = (
    kind: 'seals' | 'items' | 'phones',
    opts: { itemId?: number; q?: string; status?: string; platform?: string; holder?: string } = {},
  ) =>
    attempt(async () => {
      const res = await api.adminSaveCsv(kind, opts);
      if (res) toast(bi(`已导出 ${res.rows} 条记录到 ${res.file}`, `Exported ${res.rows} record(s) to ${res.file}`), 'ok');
      return res;
    });

  const todayStr = today();
  const renderExpireMeta = (it: AdminItem) => {
    if (!it.expireDate) return null;
    const daysLeft = expireDaysLeft(it.expireDate, todayStr);
    const isWarn = it.status !== 'retired' && daysLeft !== null && daysLeft <= 30;
    const warnText = daysLeft === null
      ? ''
      : daysLeft < 0
        ? bi(`已过期 ${-daysLeft} 天`, `Overdue ${-daysLeft}d`)
        : daysLeft === 0
          ? bi('今天到期', 'Due today')
          : bi(`${daysLeft} 天后到期`, `Due in ${daysLeft}d`);
    return (
      <span>
        {bi('到期日：', 'Expires: ')}<b className="mono">{it.expireDate}</b>
        {isWarn && <span className="v5-status-pill is-warn" style={{ marginLeft: 4 }}>{warnText}</span>}
      </span>
    );
  };

  const deviceOptions = allItems.filter((i) => i.mode === 'reusable' && i.status !== 'retired');
  const allPlatforms = [...new Set([...ADMIN_SOCIAL_PLATFORMS, ...state.platforms, ...phones.flatMap((p) => p.accounts.map((a) => a.platform))])];

  const batchReturnAll = async (batchId: string) => {
    const openBatchLoans = allLogs.filter((l) => l.batchId === batchId && l.action === 'checkout' && l.remainingQty > 0);
    if (!openBatchLoans.length) return;
    const ok = await confirmDialog(
      bi('整批核对归还', 'Return Whole Batch'),
      bi(`将归还批号 ${batchId} 下的 ${openBatchLoans.length} 项未还物料全部剩余数量。`, `Return all remaining quantities for ${openBatchLoans.length} open item(s) in batch ${batchId}.`),
    );
    if (!ok) return;
    await attempt(
      () => api.adminBatchReturn({ items: openBatchLoans.map((l) => ({ logId: l.id })), note: `整批归还 (${batchId})` }),
      bi(`已归还批号 ${batchId} 全部物料`, `Returned all items in batch ${batchId}`),
    );
    await refreshAfterMutation();
  };

  return (
    <div className="page v5-admin" data-testid="admin">
      <div className="office-mast">
        <h2>{bi('行政台账', 'Office records')}</h2>
        <nav className="ws-office-nav" aria-label={bi('办公模块','Office modules')}>
          <div className="ws-domains">{domains.map(([name,keys])=>
            <button type="button" key={name} aria-pressed={keys.includes(tab)}
              data-testid={'domain-'+keys[0]} onClick={()=>{if(!keys.includes(tab))setTab(keys[0])}}>{name}</button>)}</div>
          {domains.map(([name,keys])=><div key={name} className="ws-subpages" hidden={!keys.includes(tab)}>
            {keys.filter(key=>!privacyMode||!PRIVACY_HIDDEN_TABS.has(key)).map(key=>
              <button key={key} data-testid={'admin-tab-'+key} className={tab===key?'on':''}
                aria-current={tab===key?'page':undefined} onClick={()=>setTab(key)}>{labels[key]}</button>)}
          </div>)}
        </nav>
      </div>

      {!['skills','agenda','forms','sales','purchases','invoices','hr','commitments','expenses','procurement'].includes(tab) && <div className="v5-admin-kpis">
        <div className="v5-stat-card">
          <span className="muted small">{bi('在用工作手机号', 'Work SIM Cards')}</span>
          <b data-testid="admin-kpi-phones">{bi(`${state.admin.phoneCount} 张`, `${state.admin.phoneCount} SIMs`)}</b>
        </div>
        <div className="v5-stat-card">
          <span className="muted small">{bi('手机号下社媒账号', 'Bound Social Accounts')}</span>
          <b data-testid="admin-kpi-social">{bi(`${state.admin.socialCount} 个`, `${state.admin.socialCount} Accounts`)}</b>
        </div>
        <div className="v5-stat-card">
          <span className="muted small">{bi(`登记物料 / 印章（用印 ${state.admin.sealUsageCount} 次）`, `Items / Seals (${state.admin.sealUsageCount} uses)`)}</span>
          <b data-testid="admin-kpi-items">{bi(`${state.admin.itemCount} 项 · ${state.admin.sealCount} 枚印章`, `${state.admin.itemCount} Items · ${state.admin.sealCount} Seals`)}</b>
        </div>
        <div className={`v5-stat-card ${(state.admin.openLoanCount + state.admin.lowStockCount) > 0 ? 'has-warn' : ''}`}>
          <span className="muted small">{bi('待归还借用 / 库存预警', 'Open Loans / Low Stock')}</span>
          <b data-testid="admin-kpi-alerts">{bi(`${state.admin.openLoanCount} 笔借出 · ${state.admin.lowStockCount} 项预警`, `${state.admin.openLoanCount} Loan(s) · ${state.admin.lowStockCount} Low`)}</b>
        </div>
      </div>}

      {tab==='skills'?<OfficeSkills ai={state.ai.ready} openForm={key=>{setFormKey(key);setFormReturnTo({label:bi('回办公技能','Back to Skills'),tab:'skills'});setTab('forms');}} openInvoice={id=>{setRecordId(id);setActiveTab('invoices');}}/>:tab==='agenda'?<OfficeAgenda ai={state.ai.ready} version={dataVersion} open={task=>{setRecordId(task.recordId);setActiveTab(task.source);}}/>:tab==='invoices' && !privacyMode?<InvoiceDesk initialId={recordId} initialSearch={tabSearch} onOpenExpense={(intent) => jumpToTab('expenses', { expenseIntent: intent })} onOpenOrder={(kind, id, s) => jumpToTab(kind === 'sale' ? 'sales' : 'purchases', { recordId: id, search: s })}/>:(tab==='sales'||tab==='purchases') && !privacyMode?<TradeDesk initialId={recordId} initialSearch={tabSearch} key={tab} kind={tab==='sales'?'销售':'采购'} ai={state.ai.ready} onOpen={key=>{setFormKey(key);setFormReturnTo({label:tab==='sales'?bi('回销售台账','Back to Sales'):bi('回采购台账','Back to Purchases'),tab});setTab('forms');}}/>:tab === 'forms' ? <OfficeForms aiReady={state.ai.ready} initialKey={formKey} onOpenOrder={(id) => { setRecordId(id); setFormReturnTo(null); setActiveTab('purchases'); }} returnTo={formReturnTo} onReturn={formReturnTo ? () => { const target = formReturnTo.tab; setFormReturnTo(null); setTab(target); } : undefined}/> : tab === 'hr' && !privacyMode ? <HrRosterView dataVersion={dataVersion} onSelectFile={onSelectFile} onOpenTab={(nextTab, search) => jumpToTab(nextTab as AdminTab, { search, subTab: nextTab === 'expenses' ? 'advances' : undefined })} onOpenAttendance={onOpenAttendance} onChanged={refreshAfterMutation} /> : tab === 'commitments' && !privacyMode ? <CommitmentsDesk dataVersion={dataVersion} initialSearch={tabSearch} onSelectFile={onSelectFile} onChanged={refreshAfterMutation} /> : tab === 'expenses' && !privacyMode ? <ExpenseDesk dataVersion={dataVersion} initialSearch={tabSearch} initialSubTab={expSubTab} invoiceIntent={invoiceExpenseIntent} onConsumeInvoiceIntent={() => setInvoiceExpenseIntent(null)} onSelectFile={onSelectFile} onOpenForms={(key) => { setFormKey(key ?? ''); setFormReturnTo({ label: bi('回报销台账', 'Back to Expenses'), tab: 'expenses' }); setTab('forms'); }} onChanged={refreshAfterMutation} /> : tab === 'procurement' ? <ProcurementDesk dataVersion={dataVersion} initialSearch={tabSearch} prefillItem={procPrefillItem} onClearPrefill={() => setProcPrefillItem(null)} onSelectFile={onSelectFile} onOpenForms={(key) => { setFormKey(key ?? ''); setFormReturnTo({ label: bi('回请购台账', 'Back to Procurement'), tab: 'procurement' }); setTab('forms'); }} onChanged={refreshAfterMutation} /> : tab === 'phones' ? (
        <div className="v5-admin-section" data-testid="admin-phones-pane">
          <div className="v5-admin-toolbar">
            <input className="input input-sm" value={phoneQ} onChange={(e) => setPhoneQ(e.target.value)} placeholder={bi('搜手机号、别名、保管人、社媒账号或品牌…', 'Search phone, label, holder, or social handle…')} data-testid="admin-phone-q" />
            <select className="input input-sm" value={phonePlatform} onChange={(e) => setPhonePlatform(e.target.value)}>
              <option value="">{bi('全部社媒平台', 'All Platforms')}</option>
              {allPlatforms.map((p) => <option key={p} value={p}>{adminPlatformLabel(p, isEn)}</option>)}
            </select>
            <select className="input input-sm" value={phoneStatus} onChange={(e) => setPhoneStatus(e.target.value)}>
              <option value="">{bi('全部卡状态', 'All Statuses')}</option>
              {(Object.keys(ADMIN_PHONE_STATUS_LABEL) as AdminPhoneStatus[]).map((k) => (
                <option key={k} value={k}>{adminStatusLabel(ADMIN_PHONE_STATUS_LABEL, ADMIN_PHONE_STATUS_LABEL_EN, k, isEn)}</option>
              ))}
            </select>
            <div className="spacer" />
            <button
              className="btn"
              onClick={() => exportCsv('phones', { q: phoneQ, platform: phonePlatform, status: phoneStatus })}
              data-testid="admin-phones-csv"
            >
              <Icon name="share" size={14} /> {bi('导出 CSV', 'Export CSV')}
            </button>
            <button
              className="btn btn-primary"
              onClick={() => setEditPhone({ phoneNumber: '', label: '', carrier: '中国移动', region: '中国大陆', status: 'active' })}
              data-testid="admin-phone-new"
            >
              <Icon name="plus" size={14} /> {bi('登记工作手机号', 'Register Work SIM')}
            </button>
          </div>

          {!phones.length ? (
            <div className="empty-state">
              <Icon name="phone" size={32} />
              <h3>{bi('还没有登记工作手机号', 'No Work SIMs Registered')}</h3>
              <p>{bi('每张工作手机卡下都可以直接挂多个 TikTok / Instagram / 微信 / 小红书 等社媒账号，并关联插卡的实体工作手机。', 'Bind social accounts (TikTok, Instagram, WeChat, etc.) and device hardware directly under each work phone line.')}</p>
              <button className="btn btn-primary" onClick={() => setEditPhone({ phoneNumber: '', label: '', carrier: '中国移动', region: '中国大陆', status: 'active' })}>
                {bi('登记第一个工作手机号', 'Register First SIM')}
              </button>
            </div>
          ) : (
            <div className="v5-phone-list">
              {phones.map((p) => (
                <div key={p.id} className="v5-phone-card" data-testid="admin-phone-card">
                  <div className="v5-phone-head">
                    <div className="v5-phone-title">
                      <Icon name="phone" size={16} />
                      <b className="mono">{p.phoneNumber}</b>
                      {p.label && <span className="pill">{p.label}</span>}
                      <span className={`v5-status-pill st-${p.status}`}>{adminStatusLabel(ADMIN_PHONE_STATUS_LABEL, ADMIN_PHONE_STATUS_LABEL_EN, p.status, isEn)}</span>
                      <span className="muted small">{bi(`名下 ${p.accounts.length} 个社媒账号`, `${p.accounts.length} bound account(s)`)}</span>
                    </div>
                    <div className="row gap">
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => setEditSocial({ phoneId: p.id, phoneLabel: p.label ? `${p.phoneNumber}（${p.label}）` : p.phoneNumber, platform: 'TikTok', accountName: '', operator: p.holder, status: 'active' })}
                        data-testid="admin-social-new"
                      >
                        <Icon name="plus" size={13} /> {bi('挂社媒账号', 'Bind Account')}
                      </button>
                      <button className="btn btn-sm" onClick={() => setEditPhone({ ...p })} data-testid="admin-phone-edit">{bi('编辑', 'Edit')}</button>
                      <button
                        className="btn btn-sm"
                        onClick={async () => {
                          if (!await confirmDialog(
                            bi('删除手机号', 'Delete Phone Line'),
                            bi(`将删除 ${p.phoneNumber} 及其名下 ${p.accounts.length} 个社媒账号记录。`, `Delete ${p.phoneNumber} and its ${p.accounts.length} bound social account(s)?`),
                            bi('删除', 'Delete'),
                            true,
                          )) return;
                          await attempt(() => api.adminDeletePhone(p.id), bi('已删除手机号', 'Phone deleted'));
                          await refreshAfterMutation();
                        }}
                      >
                        {bi('删除', 'Delete')}
                      </button>
                    </div>
                  </div>

                  <div className="v5-phone-meta">
                    {p.carrier && <span>{bi('运营商：', 'Carrier: ')}<b>{p.carrier}</b>{p.region ? `（${p.region}）` : ''}</span>}
                    {p.planInfo && <span>{bi('套餐：', 'Plan: ')}<b>{p.planInfo}</b></span>}
                    {p.holder && <span>{bi('保管人：', 'Holder: ')}<b>{p.holder}</b></span>}
                    {p.realName && <span>{bi('实名主体：', 'Registered To: ')}<b>{p.realName}</b></span>}
                    {p.deviceLabel && <span className="v5-device-chip" title={bi('关联的实体手机物料', 'Linked hardware device')}><Icon name="box" size={12} /> {bi('所在设备：', 'Device: ')}{p.deviceLabel}</span>}
                    {p.renewDate && <span>{bi('续费日：', 'Renewal: ')}<b className="mono">{p.renewDate}</b></span>}
                    {p.fileId && <button className="link small" onClick={() => onSelectFile(p.fileId!)}>{bi('凭证：', 'Voucher: ')}{p.fileName}</button>}
                  </div>
                  {p.note && <div className="muted small">{p.note}</div>}

                  <div className="v5-social-nested">
                    <div className="v5-social-nested-head">
                      <span className="small muted">{bi('名下关联社媒 / 运营账号', 'Bound Social & Operations Accounts')}</span>
                    </div>
                    {!p.accounts.length ? (
                      <div className="muted small">{bi('暂未挂载社媒账号，点右上角「+ 挂社媒账号」添加。', 'No social accounts bound yet. Click "+ Bind Account" to add one.')}</div>
                    ) : (
                      <div className="v5-social-grid">
                        {p.accounts.map((a) => (
                          <div key={a.id} className="v5-social-row" data-testid="admin-social-row">
                            <div className="row between center">
                              <div className="row gap center">
                                <span className="pill">{adminPlatformLabel(a.platform, isEn)}</span>
                                <b>{a.accountName}</b>
                                {a.handle && <span className="mono small muted">{a.handle}</span>}
                                <span className={`v5-status-pill st-${a.status}`}>{adminStatusLabel(ADMIN_SOCIAL_STATUS_LABEL, ADMIN_SOCIAL_STATUS_LABEL_EN, a.status, isEn)}</span>
                              </div>
                              <div className="row gap">
                                {a.publishCount > 0 && (
                                  <button className="btn btn-xs" onClick={onOpenSocial} title={bi('在社媒素材看该账号排期', 'View schedule in Social Media')}>
                                    {bi(`社媒排期 ${a.publishCount}`, `Posts ${a.publishCount}`)}
                                  </button>
                                )}
                                {a.vaultHint && (
                                  <button className="btn btn-xs" onClick={onOpenVault} title={bi(`密码保险箱条目提示：${a.vaultHint}`, `Vault entry hint: ${a.vaultHint}`)}>
                                    <Icon name="lock" size={11} /> {bi('保险箱', 'Vault')}
                                  </button>
                                )}
                                <button
                                  className="btn btn-xs"
                                  onClick={() => setEditSocial({ ...a, phoneLabel: p.label ? `${p.phoneNumber}（${p.label}）` : p.phoneNumber })}
                                  data-testid="admin-social-edit"
                                >
                                  {bi('编辑', 'Edit')}
                                </button>
                                <button
                                  className="btn btn-xs"
                                  onClick={async () => {
                                    if (!await confirmDialog(
                                      bi('删除社媒账号', 'Remove Social Account'),
                                      bi(`确认从 ${p.phoneNumber} 名下移除【${a.platform}】${a.accountName}？`, `Remove [${adminPlatformLabel(a.platform, isEn)}] ${a.accountName} from ${p.phoneNumber}?`),
                                      bi('删除', 'Delete'),
                                      true,
                                    )) return;
                                    await attempt(() => api.adminDeleteSocialAccount(a.id), bi('已移除账号', 'Account removed'));
                                    await refreshAfterMutation();
                                  }}
                                >
                                  {bi('删除', 'Delete')}
                                </button>
                              </div>
                            </div>
                            <div className="v5-social-sub">
                              {a.brand && <span>{bi('品牌/业务：', 'Brand: ')}<b>{a.brand}</b></span>}
                              {a.operator && <span>{bi('运营人：', 'Operator: ')}<b>{a.operator}</b></span>}
                              {a.boundEmail && <span>{bi('绑定邮箱：', 'Email: ')}<b className="mono">{a.boundEmail}</b></span>}
                              {a.followers && <span>{bi('体量：', 'Followers: ')}<b>{a.followers}</b></span>}
                              {a.vaultHint && <span>{bi('保险箱对应条目：', 'Vault Entry: ')}<b>{a.vaultHint}</b></span>}
                              {a.profileUrl && <span className="mono small muted">{a.profileUrl}</span>}
                            </div>
                            {a.note && <div className="small muted">{a.note}</div>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'seals' ? (
        <div className="v5-admin-section" data-testid="admin-seals-pane">
          <div className="v5-admin-toolbar">
            <input className="input input-sm" value={sealQ} onChange={(e) => setSealQ(e.target.value)} placeholder={bi('搜印章名称、编号、保管人、格口位置…', 'Search seal name, code, custodian, locker…')} />
            <select
              className="input input-sm"
              value={sealFilterId}
              onChange={(e) => setSealFilterId(Number(e.target.value))}
              data-testid="admin-seal-filter"
            >
              <option value={0}>{bi('全部印章', 'All Seals')}</option>
              {allSealItems.map((s) => (
                <option key={s.id} value={s.id}>{s.code ? `${s.code} · ${s.name}` : s.name}</option>
              ))}
            </select>
            <div className="spacer" />
            <button
              className="btn btn-sm"
              onClick={() => void attempt(async () => {
                const res = await api.adminPickAndVerifySealFile();
                if (res) setVerifyRes(res);
              })}
              data-testid="admin-verify-seal"
            >
              <Icon name="check" size={14} /> {bi('文件验真', 'Verify File')}
            </button>
            <button
              className="btn btn-sm"
              onClick={() => attempt(async () => { const md = await api.adminExportSealLedger({ itemId: sealFilterId || undefined }); await api.copyText(md); }, bi('已复制《用印审计台账》Markdown', 'Copied Seal Audit Ledger Markdown'))}
              data-testid="admin-seal-ledger-copy"
            >
              <Icon name="copy" size={14} /> {bi('复制《用印台账》', 'Copy Seal Ledger')}
            </button>
            <button
              className="btn btn-sm"
              onClick={() => void exportCsv('seals', { itemId: sealFilterId || undefined })}
              data-testid="admin-seal-csv-export"
            >
              <Icon name="file" size={14} /> {bi('导出 CSV', 'Export CSV')}
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setEditItem({ name: '', category: '证件印章', mode: 'reusable', unit: '枚', totalQty: 1, minStock: 0, status: 'normal', sealMm: 42 })}
              data-testid="admin-seal-new"
            >
              <Icon name="plus" size={14} /> {bi('登记公章 / 证照', 'Register Seal / License')}
            </button>
            <button className="btn btn-primary" onClick={() => onOpenSealStudio()} data-testid="admin-seal-studio-btn">
              <Icon name="review" size={14} /> {bi('软件内盖章', 'In-App Seal Studio')}
            </button>
          </div>

          {verifyRes && (
            <div className={`notice ${verifyRes.matches.length ? '' : 'warn'}`} data-testid="seal-verify-result" style={{ marginBottom: 10 }}>
              <div className="row between center gap">
                <b>
                  {verifyRes.matches.length
                    ? bi(`验真通过：${verifyRes.fileName} 匹配 ${verifyRes.matches.length} 条用印记录`, `Verified: ${verifyRes.fileName} matches ${verifyRes.matches.length} seal log(s)`)
                    : bi(`未匹配：${verifyRes.fileName} 在本机用印台账中无此 SHA-256 哈希（可能经二次修改或非本软件盖章）`, `No match: ${verifyRes.fileName} SHA-256 does not match any seal log here`)}
                </b>
                <button type="button" className="btn btn-xs" onClick={() => setVerifyRes(null)}>{bi('关闭', 'Dismiss')}</button>
              </div>
              <div className="mono small muted">SHA-256: {verifyRes.sha256}</div>
              {verifyRes.matches.map((m) => (
                <div key={m.id} className="small" style={{ marginTop: 4 }}>
                  <span className="pill mono">{m.sealMeta?.auditCode || `#${m.id}`}</span>{' '}
                  <b>{[m.itemName, ...(m.sealMeta?.extraSeals ?? []).map((x) => x.name)].join(' + ')}</b> · {m.person} · {m.counterparty || '—'} · {m.purpose} · {fmtDate(m.createdAt, true)}
                </div>
              ))}
            </div>
          )}

          {!sealItems.length ? (
            <div className="empty-state">
              <Icon name="review" size={32} />
              <h3>{bi('还没有登记公章或重要证照', 'No Seals or Licenses Registered')}</h3>
              <p>{bi('登记公司公章、合同章、财务章或营业执照：上传 PNG 透明章图（或用内置工具从白纸红章自动抠图），就能直接在 PDF 报价单/PI/合同上盖章与加盖骑缝章并留存台账。', 'Register official seals to stamp PDFs/images directly with transparent cutouts, date marks, and cross-page split seals while logging an audit trail.')}</p>
              <button
                className="btn btn-primary"
                onClick={() => setEditItem({ name: '', category: '证件印章', mode: 'reusable', unit: '枚', totalQty: 1, minStock: 0, status: 'normal', sealMm: 42 })}
              >
                {bi('登记第一枚印章', 'Register First Seal')}
              </button>
            </div>
          ) : (
            <div className="v5-seal-grid">
              {sealItems.map((seal) => (
                <div key={seal.id} className="v5-seal-card" data-testid="admin-seal-card">
                  <div className="v5-seal-thumb">
                    {seal.sealImage ? <img src={seal.sealImage} alt={seal.name} /> : <span className="muted small">{bi('无章图', 'No Image')}</span>}
                  </div>
                  <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                    <div className="row between center wrap gap">
                      <div className="row gap center wrap">
                        {seal.code && <span className="pill mono">{seal.code}</span>}
                        <b>{seal.name}</b>
                        {seal.hasSealPin && <span className="pill" title={bi('已启用用印口令保护', 'PIN-protected seal')}><Icon name="lock" size={11} /> {bi('口令保护', 'PIN Lock')}</span>}
                        {seal.openLoanQty > 0 ? (
                          <span className="v5-status-pill is-warn">{bi(`外带未还 (${seal.openLoanQty}${seal.unit})`, `Checked Out (${seal.openLoanQty})`)}</span>
                        ) : (
                          <span className="v5-status-pill st-active">{bi('在柜可调用', 'In Cabinet')}</span>
                        )}
                      </div>
                      <div className="row gap wrap">
                        <button
                          className="btn btn-xs btn-primary"
                          disabled={seal.status === 'retired' || !seal.sealImage}
                          title={seal.sealImage ? bi('在 PDF / 图片上视觉盖章', 'Stamp onto PDF or image') : bi('请先点「编辑」上传或抠图印章 PNG', 'Click Edit to upload or cut out a seal PNG first')}
                          onClick={() => onOpenSealStudio(seal.id)}
                          data-testid="seal-apply-btn"
                        >
                          {bi('软件盖章', 'Digital Stamp')}
                        </button>
                        <button className="btn btn-xs" disabled={seal.status === 'retired'} onClick={() => setCabinetSealTarget(seal)} data-testid="seal-cabinet-btn">
                          {bi('在柜用印', 'Physical Seal')}
                        </button>
                        <button className="btn btn-xs" disabled={seal.availableQty <= 0 || seal.status === 'retired'} onClick={() => setCheckoutTarget(seal)} data-testid="seal-checkout-btn">
                          {bi('外带借出', 'Check Out')}
                        </button>
                        <button className="btn btn-xs" onClick={() => setEditItem({ ...seal })} data-testid="seal-edit-btn">{bi('编辑', 'Edit')}</button>
                      </div>
                    </div>
                    <div className="v5-item-meta">
                      <span>{bi('尺寸：', 'Size: ')}<b className="mono">{seal.sealMm} mm</b></span>
                      {seal.custodian && <span>{bi('保管人：', 'Custodian: ')}<b>{seal.custodian}</b></span>}
                      {seal.location && <span>{bi('存放格口：', 'Cabinet Slot: ')}<b>{seal.location}</b></span>}
                      {renderExpireMeta(seal)}
                      {seal.fileId && <button className="link small" onClick={() => onSelectFile(seal.fileId!)}>{bi('备案件：', 'Record: ')}{seal.fileName}</button>}
                    </div>
                    {seal.note && <div className="muted small">{seal.note}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="v5-admin-logs-panel">
            <h3>{bi('用印与印章外带审计流水', 'Seal Usage & Loan Audit Log')}</h3>
            {!sealLogs.length ? (
              <div className="muted small" style={{ padding: '8px 0' }}>{bi('暂无用印或外带记录。', 'No seal logs recorded yet.')}</div>
            ) : (
              <table className="table v5-admin-log-table" data-testid="admin-seal-log-table">
                <thead>
                  <tr>
                    <th>{bi('时间', 'Time')}</th>
                    <th>{bi('方式', 'Method')}</th>
                    <th>{bi('印章 / 证照', 'Seal / License')}</th>
                    <th>{bi('申请人', 'Applicant')}</th>
                    <th>{bi('对方单位', 'Counterparty')}</th>
                    <th>{bi('事由 / 批准人', 'Purpose / Approver')}</th>
                    <th>{bi('份数 / 骑缝', 'Copies / Split')}</th>
                    <th>{bi('留档扫描件 / 成品', 'Output File')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {sealLogs.map((l) => (
                    <tr key={l.id} data-testid="admin-seal-log-row">
                      <td className="mono small muted">{fmtDate(l.createdAt, true)}</td>
                      <td>
                        <span className={`v5-status-pill log-${l.action}`}>
                          {formatAdminLogAction(l.action, l.itemMode, l.sealMeta?.mode, isEn)}
                        </span>
                      </td>
                      <td>
                        <b>{l.itemName}</b>
                        {l.sealMeta?.extraSeals?.length ? <span className="muted small"> + {l.sealMeta.extraSeals.map((x) => x.name).join(' + ')}</span> : null}
                      </td>
                      <td>{l.person}</td>
                      <td>{l.counterparty || <span className="muted">—</span>}</td>
                      <td className="small">
                        {l.purpose || '—'}
                        {l.sealMeta?.approver && <span className="muted">{bi(` · 批：${l.sealMeta.approver}`, ` · Approver: ${l.sealMeta.approver}`)}</span>}
                        {l.sealMeta?.auditCode && <span className="pill mono" style={{ marginLeft: 4 }}>{l.sealMeta.auditCode}</span>}
                        {l.sealMeta?.watermarkText && <div className="muted small">{bi('水印：', 'Watermark: ')}{l.sealMeta.watermarkText}</div>}
                      </td>
                      <td className="small">
                        {l.action === 'seal'
                          ? bi(`${l.sealMeta?.copies ?? l.qty} 份${l.sealMeta?.crossPage ? ' · 含骑缝' : ''}`, `${l.sealMeta?.copies ?? l.qty} cop.${l.sealMeta?.crossPage ? ' · Split' : ''}`)
                          : bi(`${l.qty}${l.itemUnit}${l.remainingQty > 0 ? `（未还 ${l.remainingQty}）` : ''}`, `${l.qty} ${l.itemUnit}${l.remainingQty > 0 ? ` (${l.remainingQty} open)` : ''}`)}
                      </td>
                      <td className="small">
                        {l.fileId ? (
                          <button className="link small" onClick={() => onSelectFile(l.fileId!)} data-testid="seal-log-file-link">{l.fileName}</button>
                        ) : l.fileName ? (
                          <span className="muted">{l.fileName}{bi('（已移出索引）', ' (unindexed)')}</span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        {l.remainingQty > 0 && (
                          <button className="btn btn-xs btn-primary" onClick={() => setReturnTarget(l)}>{bi('归还', 'Return')}</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : tab === 'items' ? (
        <div className="v5-admin-section" data-testid="admin-items-pane">
          <div className="v5-admin-toolbar">
            <input className="input input-sm" value={itemQ} onChange={(e) => setItemQ(e.target.value)} placeholder={bi('搜编号、名称、规格、位置、供应商…', 'Search code, name, spec, location, supplier…')} data-testid="admin-item-q" />
            <select className="input input-sm" value={itemCat} onChange={(e) => setItemCat(e.target.value)}>
              <option value="">{bi('全部分类', 'All Categories')}</option>
              {ADMIN_ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{adminCategoryLabel(c, isEn)}</option>)}
            </select>
            <select className="input input-sm" value={itemMode} onChange={(e) => setItemMode(e.target.value)}>
              <option value="">{bi('全部类型', 'All Modes')}</option>
              <option value="reusable">{bi('可借还资产', 'Reusable Loan')}</option>
              <option value="consumable">{bi('消耗领用物料', 'Consumable')}</option>
            </select>
            <label className="checkbox small">
              <input type="checkbox" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} />
              {bi('仅看库存预警', 'Low Stock Only')}
            </label>
            <div className="spacer" />
            <button className="btn btn-sm" onClick={() => void exportCsv('items')} data-testid="admin-items-csv-export">
              <Icon name="file" size={14} /> {bi('导出 CSV', 'Export CSV')}
            </button>
            <button className="btn btn-sm" onClick={() => setBatchCheckoutOpen(true)} data-testid="admin-batch-checkout">
              <Icon name="layers" size={14} /> {bi('批量打包借出', 'Batch Checkout')}
            </button>
            <button
              className="btn btn-primary"
              onClick={() => setEditItem({ name: '', category: '工作手机', mode: 'reusable', unit: '台', totalQty: 1, minStock: 0, status: 'normal' })}
              data-testid="admin-item-new"
            >
              <Icon name="plus" size={14} /> {bi('登记物料 / 资产', 'Register Item / Asset')}
            </button>
          </div>

          {!items.length ? (
            <div className="empty-state">
              <Icon name="box" size={32} />
              <h3>{bi('还没有登记物料或设备', 'No Supplies or Assets Registered')}</h3>
              <p>{bi('可以登记工作手机、拍摄器材、样品展品、宣传折页、印章证照与办公耗材，记录领用、借出归还、盘点核销和补货流水。', 'Track work phones, camera gear, samples, brochures, seals, and consumables with full check-out, return, stock adjust, and restock logs.')}</p>
              <button className="btn btn-primary" onClick={() => setEditItem({ name: '', category: '工作手机', mode: 'reusable', unit: '台', totalQty: 1, minStock: 0, status: 'normal' })}>
                {bi('登记第一件物料', 'Register First Item')}
              </button>
            </div>
          ) : (
            <div className="v5-item-list">
              {items.map((it) => (
                <div key={it.id} className={`v5-item-card ${it.lowStock ? 'is-low' : ''}`} data-testid="admin-item-row">
                  <div className="row between center wrap gap">
                    <div className="row gap center wrap">
                      {it.code && <span className="pill mono">{it.code}</span>}
                      <b>{it.name}</b>
                      <span className="pill">{adminCategoryLabel(it.category, isEn)}</span>
                      <span className={`v5-status-pill mode-${it.mode}`}>{it.mode === 'reusable' ? bi('可借还', 'Reusable') : bi('消耗品', 'Consumable')}</span>
                      {it.status !== 'normal' && <span className={`v5-status-pill st-${it.status}`}>{adminStatusLabel(ADMIN_ITEM_STATUS_LABEL, ADMIN_ITEM_STATUS_LABEL_EN, it.status, isEn)}</span>}
                      {it.lowStock && <span className="v5-status-pill is-warn">{bi(`库存低于预警线 (${it.minStock}${it.unit})`, `Low Stock (min ${it.minStock})`)}</span>}
                    </div>
                    <div className="row gap wrap">
                      <button
                        className="btn btn-sm btn-primary"
                        disabled={it.availableQty <= 0 || it.status === 'retired'}
                        onClick={() => setCheckoutTarget(it)}
                        data-testid="admin-item-checkout"
                      >
                        {it.mode === 'reusable' ? bi('借出登记', 'Check Out') : bi('领用出库', 'Issue')}
                      </button>
                      {it.lowStock && (
                        <button
                          className="btn btn-sm"
                          onClick={() => {
                            setProcPrefillItem(it);
                            setTab('procurement');
                          }}
                          data-testid="admin-item-req"
                        >
                          {bi('发起请购', 'Requisition')}
                        </button>
                      )}
                      <button className="btn btn-sm" onClick={() => setRestockTarget(it)} data-testid="admin-item-restock">{bi('补货入库', 'Restock')}</button>
                      <button className="btn btn-sm" onClick={() => setAdjustTarget(it)} data-testid="admin-item-adjust">{bi('盘点/核销', 'Adjust')}</button>
                      <button className="btn btn-sm" onClick={() => setEditItem({ ...it })}>{bi('编辑', 'Edit')}</button>
                      <button
                        className="btn btn-sm"
                        onClick={async () => {
                          if (!await confirmDialog(
                            bi('删除物料台账', 'Delete Item'),
                            bi(`确认删除「${it.name}」及其所有领用流水？`, `Delete "${it.name}" and all its transaction logs?`),
                            bi('删除', 'Delete'),
                            true,
                          )) return;
                          await attempt(() => api.adminDeleteItem(it.id), bi('已删除物料', 'Item deleted'));
                          await refreshAfterMutation();
                        }}
                      >
                        {bi('删除', 'Delete')}
                      </button>
                    </div>
                  </div>
                  <div className="v5-item-meta">
                    <span>{bi('库存：', 'Stock: ')}<b>{it.availableQty}</b> / {it.totalQty} {it.unit}{it.openLoanQty > 0 ? bi(`（借出未还 ${it.openLoanQty}${it.unit}）`, ` (${it.openLoanQty} out)`) : ''}</span>
                    {it.spec && <span>{bi('规格：', 'Spec: ')}<b>{it.spec}</b></span>}
                    {it.location && <span>{bi('存放点：', 'Location: ')}<b>{it.location}</b></span>}
                    {it.custodian && <span>{bi('默认保管人：', 'Custodian: ')}<b>{it.custodian}</b></span>}
                    {renderExpireMeta(it)}
                    {it.supplier && <span>{bi('供应商：', 'Supplier: ')}<b>{it.supplier}</b></span>}
                    {it.unitPrice && <span>{bi('单价/MOQ：', 'Price/MOQ: ')}<b>{it.unitPrice}</b></span>}
                    {it.linkedPhones.map((ph) => (
                      <span key={ph.id} className="v5-device-chip" onClick={() => setTab('phones')} style={{ cursor: 'pointer' }}>
                        <Icon name="phone" size={12} /> {bi('绑定手机号：', 'Linked SIM: ')}{ph.phoneNumber}{ph.label ? `（${ph.label}）` : ''}
                      </span>
                    ))}
                    {it.fileId && <button className="link small" onClick={() => onSelectFile(it.fileId!)}>{bi('关联文件：', 'File: ')}{it.fileName}</button>}
                  </div>
                  {it.note && <div className="muted small">{it.note}</div>}
                </div>
              ))}
            </div>
          )}

          <div className="v5-admin-logs-panel">
            <div className="row between center wrap gap">
              <h3>{bi('领用 / 借还 / 盘点 / 用印全流水', 'Full Transaction & Seal Audit Log')}</h3>
              <div className="row center gap wrap">
                <input
                  className="input input-sm"
                  style={{ width: 210 }}
                  value={logQ}
                  onChange={(e) => setLogQ(e.target.value)}
                  placeholder={bi('搜客户 / 快递单号 / 经办人…', 'Search party, tracking, person…')}
                  data-testid="admin-log-q"
                />
                <label className="checkbox small">
                  <input type="checkbox" checked={onlySamples} onChange={(e) => setOnlySamples(e.target.checked)} data-testid="admin-only-samples" />
                  {bi('仅看寄样/外部往来', 'Samples / External Only')}
                </label>
                <label className="checkbox small">
                  <input type="checkbox" checked={onlyOpenLoans} onChange={(e) => setOnlyOpenLoans(e.target.checked)} data-testid="admin-only-open-loans" />
                  {bi('仅看待归还借用', 'Open Loans Only')}
                </label>
              </div>
            </div>
            {!logs.length ? (
              <div className="muted small" style={{ padding: '8px 0' }}>{bi('暂无登记流水。', 'No transactions logged yet.')}</div>
            ) : (
              <table className="table v5-admin-log-table" data-testid="admin-log-table">
                <thead>
                  <tr>
                    <th>{bi('时间', 'Time')}</th>
                    <th>{bi('动作', 'Action')}</th>
                    <th>{bi('物料', 'Item')}</th>
                    <th>{bi('数量', 'Qty')}</th>
                    <th>{bi('经办/领用人', 'Person')}</th>
                    <th>{bi('用途 / 对方 / 快递', 'Purpose / Party / Tracking')}</th>
                    <th>{bi('状态 / 留档文件', 'Status / File')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id} data-testid="admin-log-row">
                      <td className="mono small muted">{fmtDate(l.createdAt, true)}</td>
                      <td>
                        <span className={`v5-status-pill log-${l.action}`}>
                          {formatAdminLogAction(l.action, l.itemMode, l.sealMeta?.mode, isEn)}
                        </span>
                      </td>
                      <td>
                        <b>{l.itemName}</b>
                        {l.batchId && <span className="pill mono" style={{ marginLeft: 4 }}>{bi('批 ', 'Batch ')}{l.batchId.slice(0, 8)}</span>}
                      </td>
                      <td className="mono">{l.qty} {l.itemUnit}</td>
                      <td>{l.person}</td>
                      <td className="small muted">
                        {[
                          l.department,
                          l.purpose,
                          l.counterparty ? `${bi('对象:', 'Party:')}${l.counterparty}` : '',
                          l.trackingNo ? `${bi('快递:', 'Tracking:')}${l.trackingNo}` : '',
                        ].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="small">
                        {l.action === 'checkout' && l.itemMode === 'reusable' ? (
                          l.remainingQty > 0 ? (
                            <span className="v5-loan-open">{bi(`未还 ${l.remainingQty}${l.itemUnit}${l.dueDate ? ` · 应还 ${l.dueDate}` : ''}`, `${l.remainingQty} open${l.dueDate ? ` · due ${l.dueDate}` : ''}`)}</span>
                          ) : (
                            <span className="muted">{bi('已全部归还/平账', 'Returned / Settled')}</span>
                          )
                        ) : (
                          <span className="muted">{l.note || '—'}</span>
                        )}
                        {l.action === 'checkout' && (l.sampleStatus || l.counterparty || l.trackingNo) && (
                          <span className="row center gap" style={{ display: 'inline-flex', marginLeft: 6 }}>
                            <select
                              className="input input-xs"
                              value={l.sampleStatus}
                              onChange={async (e) => {
                                await attempt(() => api.adminUpdateSample(l.id, { sampleStatus: e.target.value as SampleStatus }), bi('已更新寄样状态', 'Sample status updated'));
                                await refreshAfterMutation();
                              }}
                              data-testid="admin-log-sample-status"
                            >
                              {(Object.keys(SAMPLE_STATUS_LABEL) as SampleStatus[]).map((k) => (
                                <option key={k || 'none'} value={k}>{adminStatusLabel(SAMPLE_STATUS_LABEL, SAMPLE_STATUS_LABEL_EN, k, isEn)}</option>
                              ))}
                            </select>
                            {l.followUpDate && <span className="v5-status-pill">{bi(`跟进 ${l.followUpDate}`, `Follow-up ${l.followUpDate}`)}</span>}
                          </span>
                        )}
                        {l.fileId && (
                          <>
                            {' · '}
                            <button className="link small" onClick={() => onSelectFile(l.fileId!)}>{l.fileName}</button>
                          </>
                        )}
                      </td>
                      <td className="row gap">
                        {l.remainingQty > 0 && (
                          <>
                            <button className="btn btn-xs btn-primary" onClick={() => setReturnTarget(l)} data-testid="admin-loan-return">
                              {bi('归还', 'Return')}
                            </button>
                            {l.batchId && (
                              <button className="btn btn-xs" onClick={() => void batchReturnAll(l.batchId)} data-testid="admin-batch-return">
                                {bi('整批还', 'Return Batch')}
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : tab === 'counterparties' ? (
        <div className="v5-admin-section" data-testid="admin-counterparties-pane">
          <div className="v5-admin-toolbar">
            <input
              className="input input-sm"
              value={cpQ}
              onChange={(e) => setCpQ(e.target.value)}
              placeholder={bi('搜客户 / 达人名称、快递单号、物料、印章…', 'Search customer, creator, tracking no, item…')}
              data-testid="admin-cp-q"
            />
            <span className="pill">{bi(`共 ${dossiers.length} 个往来档案`, `${dossiers.length} dossier(s)`)}</span>
            <div className="spacer" />
            <span className="muted small">{bi('按对方单位/达人自动归集寄样、用印、文件与社媒排期', 'Aggregates sample dispatches, seals, indexed files & social schedules')}</span>
          </div>

          {!dossiers.length ? (
            <div className="empty-state">
              <Icon name="clipboard" size={32} />
              <h3>{bi('暂无外部客户 / 达人往来记录', 'No External Counterparty Records')}</h3>
              <p>{bi('在“物料借还/领用”或“公章用印”登记时填写“外部收件方 / 对方单位”，这里会自动汇总该对象的全部寄样进度、快递单号、盖章底单与关联文件。', 'Fill in Counterparty / External Recipient during item checkout or seal stamping to track sample status, seal history, linked files, and social schedules in one place.')}</p>
            </div>
          ) : (
            <div className="v5-cp-list">
              {dossiers.map((d) => (
                <div key={d.name} className="v5-cp-card" data-testid="admin-cp-card">
                  <div className="v5-cp-head">
                    <div className="row center gap wrap">
                      <b>{d.name}</b>
                      {d.activeSampleCount > 0 && <span className="v5-status-pill is-warn">{bi(`${d.activeSampleCount} 笔跟进中`, `${d.activeSampleCount} active`)}</span>}
                      <span className="muted small">
                        {bi(
                          `寄样/领用 ${d.sampleLogs.length} · 用印 ${d.sealLogs.length} · 关联文件 ${d.files.length} · 社媒排期 ${d.publishRecords.length}`,
                          `Samples ${d.sampleLogs.length} · Seals ${d.sealLogs.length} · Files ${d.files.length} · Social ${d.publishRecords.length}`,
                        )}
                      </span>
                      {(d.tradeOrders ?? 0) > 0 && (
                        <button type="button" className="link small" onClick={() => jumpToTab('sales', { search: d.name })} data-testid="admin-cp-jump-trade">
                          {bi(`台账订单 ${d.tradeOrders}`, `Orders ${d.tradeOrders}`)}
                        </button>
                      )}
                      {(d.invoices ?? 0) > 0 && (
                        <button type="button" className="link small" onClick={() => jumpToTab('invoices', { search: d.name })} data-testid="admin-cp-jump-invoices">
                          {bi(`发票 ${d.invoices}`, `Invoices ${d.invoices}`)}
                        </button>
                      )}
                      {(d.commitments ?? 0) > 0 && (
                        <button type="button" className="link small" onClick={() => jumpToTab('commitments', { search: d.name })} data-testid="admin-cp-jump-commitments">
                          {bi(`周期事项 ${d.commitments}`, `Commitments ${d.commitments}`)}
                        </button>
                      )}
                      {(d.quotes ?? 0) > 0 && (
                        <button type="button" className="link small" onClick={() => jumpToTab('procurement', { search: d.name })} data-testid="admin-cp-jump-quotes">
                          {bi(`比价报价 ${d.quotes}`, `Quotes ${d.quotes}`)}
                        </button>
                      )}
                    </div>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() =>
                        setPublishDraft({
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
                                  await refreshAfterMutation();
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
                                  await refreshAfterMutation();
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
        </div>
      ) : tab === 'handover' && !privacyMode ? (
        <div className="v5-admin-section" data-testid="admin-handover-pane">
          <div className="v5-admin-toolbar">
            <input
              className="input input-sm"
              value={person}
              onChange={(e) => setPerson(e.target.value)}
              placeholder={bi('输入或点击人员姓名查看名下物料与社媒账号…', 'Type or pick a teammate to build their handover list…')}
              data-testid="admin-handover-person"
            />
            <div className="row gap wrap">
              {people.map((p) => (
                <button key={p} className={`btn btn-sm ${person === p ? 'btn-primary' : ''}`} onClick={() => setPerson(p)} data-testid="admin-handover-chip">
                  {p}
                </button>
              ))}
            </div>
            <div className="spacer" />
            {handover && (
              <button
                className="btn btn-primary"
                onClick={() => attempt(async () => { await api.copyText(handover.markdown); }, bi('已复制 Markdown 交接清单', 'Copied handover Markdown'))}
                data-testid="admin-handover-copy"
              >
                <Icon name="copy" size={14} /> {bi('复制 Markdown 交接单', 'Copy Markdown Handover')}
              </button>
            )}
          </div>

          {!person.trim() ? (
            <div className="empty-state">
              <Icon name="clipboard" size={32} />
              <h3>{bi('选择一位同事生成交接清单', 'Select a Person for Handover')}</h3>
              <p>{bi('汇总此人名下未归还借出物料、保管的工作手机卡、运营社媒账号以及默认保管印章/资产。', 'Aggregates unreturned loans, managed work SIM cards, operated social accounts, and custodian seals/assets.')}</p>
            </div>
          ) : handover && handover.person.toLowerCase() === person.trim().toLowerCase() && (
            <div className="v5-handover-grid">
              <div className="v5-result-panel">
                <div className="row between center">
                  <b>{bi(`一、未归还借用物料（${handover.openLoans.length} 笔）`, `1. Unreturned Equipment Loans (${handover.openLoans.length})`)}</b>
                </div>
                {!handover.openLoans.length ? (
                  <p className="muted small">{bi('无未归还借用。', 'No unreturned loans.')}</p>
                ) : (
                  <div className="v5-handover-list">
                    {handover.openLoans.map((l) => (
                      <div key={l.id} className="row between center v5-handover-item">
                        <span><b>{l.itemName}</b> · {bi(`未还 ${l.remainingQty}${l.itemUnit}${l.dueDate ? `（应还 ${l.dueDate}）` : ''}`, `${l.remainingQty} open${l.dueDate ? ` (due ${l.dueDate})` : ''}`)}</span>
                        <button className="btn btn-xs btn-primary" onClick={() => setReturnTarget(l)}>{bi('办理归还', 'Return')}</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="v5-result-panel">
                <b>{bi(`二、保管工作手机号及绑定社媒账号（${handover.phones.length} 张卡）`, `2. Held Work SIMs & Bound Accounts (${handover.phones.length})`)}</b>
                {!handover.phones.length ? (
                  <p className="muted small">{bi('名下暂无保管的工作手机号。', 'No work SIM cards held.')}</p>
                ) : (
                  <div className="v5-handover-list">
                    {handover.phones.map((p) => (
                      <div key={p.id} className="v5-handover-phone">
                        <div><b className="mono">{p.phoneNumber}</b> {p.label && <span className="pill">{p.label}</span>} {p.deviceLabel && <span className="muted small">· {p.deviceLabel}</span>}</div>
                        <div className="v5-handover-sub">
                          {p.accounts.length ? p.accounts.map((a) => (
                            <span key={a.id} className="pill">【{adminPlatformLabel(a.platform, isEn)}】{a.accountName}{a.handle ? ` (${a.handle})` : ''}</span>
                          )) : <span className="muted small">{bi('暂无挂载社媒账号', 'No bound social accounts')}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="v5-result-panel">
                <b>{bi(`三、参与运营的其它社媒账号（${handover.operatedAccounts.length} 个）`, `3. Other Operated Social Accounts (${handover.operatedAccounts.length})`)}</b>
                {!handover.operatedAccounts.length ? (
                  <p className="muted small">{bi('无。', 'None.')}</p>
                ) : (
                  <div className="v5-handover-list">
                    {handover.operatedAccounts.map((a) => (
                      <div key={a.id} className="v5-handover-item">
                        <b>【{adminPlatformLabel(a.platform, isEn)}】{a.accountName}</b> · {bi('绑卡 ', 'SIM ')}<span className="mono">{a.phoneNumber}</span>{bi(`（保管人：${a.phoneHolder || '未填'}）`, ` (Holder: ${a.phoneHolder || 'Unset'})`)}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="v5-result-panel" data-testid="admin-handover-custodians">
                <b>{bi(`四、作为默认责任人保管的资产 / 印章（${handover.custodianItems.length} 项）`, `4. Custodian Assets & Seals (${handover.custodianItems.length})`)}</b>
                {!handover.custodianItems.length ? (
                  <p className="muted small">{bi('无默认保管资产。', 'No custodian items.')}</p>
                ) : (
                  <div className="v5-handover-list">
                    {handover.custodianItems.map((i) => (
                      <div key={i.id} className="v5-handover-item">
                        <b>{i.name}</b>{i.code ? `（${i.code}）` : ''} · {adminCategoryLabel(i.category, isEn)} · {bi(`在库 ${i.availableQty}/${i.totalQty}${i.unit}`, `In Stock ${i.availableQty}/${i.totalQty}`)}{i.location ? bi(` · 位置：${i.location}`, ` · Loc: ${i.location}`) : ''}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="v5-result-panel" style={{ gridColumn: '1 / -1' }}>
                <b>{bi('五、Markdown 交接单预览', '5. Handover Markdown Preview')}</b>
                <pre className="v5-handover-md" data-testid="admin-handover-preview">{handover.markdown}</pre>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {editPhone && <PhoneModal initial={editPhone} devices={deviceOptions} onClose={() => setEditPhone(null)} onSaved={refreshAfterMutation} />}
      {editSocial && <SocialAccountModal initial={editSocial} platforms={allPlatforms} onClose={() => setEditSocial(null)} onSaved={refreshAfterMutation} />}
      {editItem && <ItemModal initial={editItem} onClose={() => setEditItem(null)} onSaved={refreshAfterMutation} />}
      {checkoutTarget && <CheckoutModal item={checkoutTarget} onClose={() => setCheckoutTarget(null)} onSaved={refreshAfterMutation} />}
      {restockTarget && <RestockModal item={restockTarget} onClose={() => setRestockTarget(null)} onSaved={refreshAfterMutation} />}
      {returnTarget && <ReturnModal log={returnTarget} onClose={() => setReturnTarget(null)} onSaved={refreshAfterMutation} />}
      {adjustTarget && (
        <AdjustModal
          item={adjustTarget}
          openLoans={allLogs.filter((l) => l.itemId === adjustTarget.id && l.action === 'checkout' && l.remainingQty > 0)}
          onClose={() => setAdjustTarget(null)}
          onSaved={refreshAfterMutation}
        />
      )}
      {cabinetSealTarget && <CabinetSealModal seal={cabinetSealTarget} onClose={() => setCabinetSealTarget(null)} onSaved={refreshAfterMutation} />}
      {batchCheckoutOpen && <BatchCheckoutModal items={allItems} onClose={() => setBatchCheckoutOpen(false)} onSaved={refreshAfterMutation} />}
      {publishDraft && <PublishModal state={state} initial={publishDraft} onClose={() => setPublishDraft(null)} onSaved={refreshAfterMutation} />}
    </div>
  );
}
