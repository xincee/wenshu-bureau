import { OfficeIcon } from './BureauArt';
import React from 'react';
import type { AppState } from './api';
import { useLocale } from './i18n';

export type WorkbenchTarget =
  | 'projects'
  | 'mindmap'
  | 'knowledge'
  | 'worklog'
  | 'business'
  | 'attendance'
  | 'payroll'
  | 'hr'
  | 'commitments'
  | 'expenses'
  | 'procurement'
  | 'intake'
  | 'admin'
  | 'social'
  | 'reminders'
  | 'rules'
  | 'versions'
  | 'dupes'
  | 'batches'
  | 'vault'
  | 'delivery';

interface WbCard {
  id: WorkbenchTarget | 'seal-studio';
  icon: string;
  title: string;
  desc: string;
  badge?: string;
  warn?: boolean;
  onClick: () => void;
  extra?: React.ReactNode;
}

export function WorkbenchView({
  state,
  onGo,
  openSection,
  onNewProject,
  onOpenSealStudio,
  privacyMode = false,
}: {
  state: AppState;
  openSection?: (id:string)=>void;
  onGo: (target: WorkbenchTarget) => void;
  onNewProject: () => void;
  onOpenSealStudio: () => void;
  privacyMode?: boolean;
}) {
  const { bi } = useLocale();
  const ops = state.ops;
  const kbAttn = (state.kb.attention ?? 0) + (state.kb.drafts ?? 0);
  const adminAlerts =
    (state.admin.openLoanCount ?? 0) +
    (state.admin.lowStockCount ?? 0) +
    (state.admin.expiringSoonCount ?? 0) +
    (ops?.agendaTotal ?? 0);
  const hrAlerts = ops?.hrAlerts ?? 0;
  const expPendingTotal = (ops?.expPending ?? 0) + (ops?.advOpen ?? 0);
  const commitOverdue = ops?.commitOverdue ?? 0;
  const commitDue30 = ops?.commitDue30 ?? 0;
  const procInFlight = ops?.procInFlight ?? 0;
  const procOrdered = ops?.procOrdered ?? 0;
  const intakePending = ops?.intakePending ?? 0;
  const intakeDuplicates = ops?.intakeDuplicates ?? 0;
  const opsRulesActive = ops?.opsRulesActive ?? 0;
  const overdueArParties = ops?.overdueArParties ?? 0;

  const groups: { id: string; title: string; subtitle: string; cards: WbCard[] }[] = [
    {
      id: 'collab',
      title: bi('知识与协作', 'Knowledge & Collaboration'),
      subtitle: '',
      cards: [
        {
          id: 'projects',
          icon: 'board',
          title: bi('项目看板', 'Project Boards'),
          desc: bi(
            `${state.projects.length} 个项目 · 画布与语义连线`,
            `${state.projects.length} projects · Canvas & links`,
          ),
          badge: state.projects.length ? String(state.projects.length) : undefined,
          onClick: () => onGo('projects'),
          extra: (
            <button
              type="button"
              className="btn btn-xs"
              onClick={(e) => {
                e.stopPropagation();
                onNewProject();
              }}
              data-testid="wb-new-project"
            >
              {bi('+ 新建', '+ New')}
            </button>
          ),
        },
        {
          id: 'mindmap',
          icon: 'mindmap',
          title: bi('文件思维导图', 'File Mind Maps'),
          desc: bi(
            `${state.mindmaps.length} 张导图 · 逻辑树与跨分支关联`,
            `${state.mindmaps.length} maps · Logic trees & links`,
          ),
          badge: state.mindmaps.length ? String(state.mindmaps.length) : undefined,
          onClick: () => onGo('mindmap'),
        },
        {
          id: 'knowledge',
          icon: 'book',
          title: bi('知识库', 'Knowledge Base'),
          desc: bi(
            `${state.kb.total} 条知识 · 循证问答与起草`,
            `${state.kb.total} entries · Cited Q&A`,
          ),
          badge: kbAttn > 0 ? bi(`${kbAttn} 待核对`, `${kbAttn} review`) : bi(`${state.kb.total} 条`, `${state.kb.total}`),
          warn: kbAttn > 0,
          onClick: () => onGo('knowledge'),
        },
        {
          id: 'worklog',
          icon: 'clock',
          title: bi('工作日志', 'Work Log'),
          desc: bi('按日时间线 · 一键导出周报', 'Daily timeline · Weekly report'),
          onClick: () => onGo('worklog'),
        },
      ],
    },
    {
      id: 'ops',
      title: bi('行政与运营', 'Admin & Operations'),
      subtitle: '',
      cards: [
        {
          id: 'admin',
          icon: 'box',
          title: bi('行政台账', 'Admin Registry'),
          desc: bi(
            `${state.admin.itemCount} 物料 · ${state.admin.phoneCount} 卡 · ${state.admin.sealCount} 印章`,
            `${state.admin.itemCount} items · ${state.admin.phoneCount} SIMs · ${state.admin.sealCount} seals`,
          ),
          badge: adminAlerts > 0 ? bi(`${adminAlerts} 项预警`, `${adminAlerts} alerts`) : state.admin.sealUsageCount ? bi(`用印 ${state.admin.sealUsageCount}`, `${state.admin.sealUsageCount} seals`) : undefined,
          warn: adminAlerts > 0,
          onClick: () => onGo('admin'),
        },
        ...(!privacyMode ? [
          {id:'business' as const,icon:'book',title:bi('业务台账','Sales ledger'),
            desc:bi('订单、客户跟进、发货与回款','Orders, customer follow-ups, shipping and payments'),
            badge: overdueArParties > 0 ? bi(`${overdueArParties} 户逾期应收`, `${overdueArParties} overdue AR`) : undefined,
            warn: overdueArParties > 0,
            onClick:()=>onGo('business')},
          {
            id: 'hr' as const,
            icon: 'clipboard',
            title: bi('员工花名册', 'HR Roster'),
            desc: bi('入转调离清单、30天签合同红线与离职交接', 'Lifecycle checklists, contract redlines & offboarding'),
            badge: hrAlerts > 0 ? bi(`${hrAlerts} 项预警`, `${hrAlerts} alerts`) : undefined,
            warn: hrAlerts > 0,
            onClick: () => onGo('hr'),
          },
          {id:'attendance' as const,icon:'clock',title:bi('人事考勤','Attendance'),
            desc:bi('员工登记、大小周排班与打卡核对','Staff, rotating weeks and time records'),onClick:()=>onGo('attendance')},
          {id:'payroll' as const,icon:'list',title:bi('财务薪资','Payroll'),
            desc:bi('计件、绩效、提成与实发对账','Piecework, bonuses and payroll reconciliation'),onClick:()=>onGo('payroll')},
          {
            id: 'expenses' as const,
            icon: 'file',
            title: bi('报销与备用金', 'Expenses & Advances'),
            desc: bi('费用报销、发票查重与差旅备用金冲账', 'Claims, invoice dedup & travel advance offset'),
            badge: expPendingTotal > 0 ? bi(`${expPendingTotal} 项待办`, `${expPendingTotal} pending`) : undefined,
            warn: (ops?.expPending ?? 0) > 0,
            onClick: () => onGo('expenses'),
          },
          {
            id: 'intake' as const,
            icon: 'inbox',
            title: bi('批量单据队列', 'Document Intake'),
            desc: bi('批量解析票据、重报检测与多台账智能匹配入账', 'Batch parse, dedup & multi-ledger matching'),
            badge: intakePending > 0 ? bi(`${intakePending} 待核对`, `${intakePending} pending`) : undefined,
            warn: intakeDuplicates > 0,
            onClick: () => onGo('intake'),
          },
        ] : []),
        {
          id: 'commitments' as const,
          icon: 'bell',
          title: bi('周期与车辆台账', 'Commitments & Fleet'),
          desc: bi('房租物业、车检保险、SaaS与证照续费顺延', 'Leases, fleet, SaaS & compliance rollover calendar'),
          badge: commitOverdue > 0
            ? bi(`${commitOverdue} 项逾期`, `${commitOverdue} overdue`)
            : commitDue30 > 0
              ? bi(`${commitDue30} 项将到期`, `${commitDue30} due soon`)
              : undefined,
          warn: commitOverdue > 0,
          onClick: () => onGo('commitments'),
        },
        {
          id: 'procurement' as const,
          icon: 'layers',
          title: bi('请购与比价', 'Procurement'),
          desc: bi('行政请购、多方比价与验收自动入库', 'Requisitions, vendor quotes & auto-restock'),
          badge: procInFlight > 0 ? bi(`${procInFlight} 单进行中`, `${procInFlight} active`) : undefined,
          warn: procOrdered > 0,
          onClick: () => onGo('procurement'),
        },
        {
          id: 'seal-studio',
          icon: 'review',
          title: bi('软件内盖章', 'In-App Seal Studio'),
          desc: bi('PDF / 图片放章与骑缝章', 'Stamp PDFs, images & split seals'),
          badge: state.admin.sealCount ? bi(`${state.admin.sealCount} 枚公章`, `${state.admin.sealCount}`) : undefined,
          onClick: onOpenSealStudio,
        },
        {
          id: 'delivery' as const,
          icon: 'archive',
          title: bi('安全交付包', 'Delivery Packs'),
          desc: bi('去路径脱敏体检 · SHA-256 离线验真 ZIP', 'Path-free privacy audit & SHA-256 ZIP'),
          onClick: () => onGo('delivery'),
        },
        {
          id: 'social',
          icon: 'share',
          title: bi('社媒素材', 'Social Media'),
          desc: bi('素材排期与发布日历', 'Pipeline & publish calendar'),
          onClick: () => onGo('social'),
        },
        {
          id: 'reminders',
          icon: 'bell',
          title: bi('到期提醒', 'Reminders'),
          desc: bi('合同、证照与物料到期预警', 'Contracts, licenses & supply alerts'),
          badge: state.reminderBadge > 0 ? bi(`${state.reminderBadge} 项待处理`, `${state.reminderBadge} due`) : undefined,
          warn: state.reminderBadge > 0,
          onClick: () => onGo('reminders'),
        },
      ],
    },
    {
      id: 'tools',
      title: bi('整理与工具', 'Rules & Utilities'),
      subtitle: '',
      cards: [
        {
          id: 'rules',
          icon: 'wand',
          title: bi('自动规则', 'Auto Rules'),
          desc: bi('按条件自动分类、打标签', 'Auto-categorize & tag by rules'),
          badge: state.queueCount > 0
            ? bi(`${state.queueCount} 待整理`, `${state.queueCount} queued`)
            : opsRulesActive > 0
              ? bi(`${opsRulesActive} 联动启用`, `${opsRulesActive} ops active`)
              : undefined,
          warn: state.queueCount > 0,
          onClick: () => onGo('rules'),
        },
        {
          id: 'versions',
          icon: 'layers',
          title: bi('版本建议', 'Version Groups'),
          desc: bi('归并同组多版本文稿', 'Group multi-version drafts'),
          badge: state.counts.proposals > 0 ? bi(`${state.counts.proposals} 组`, `${state.counts.proposals}`) : undefined,
          warn: state.counts.proposals > 0,
          onClick: () => onGo('versions'),
        },
        {
          id: 'dupes',
          icon: 'dup',
          title: bi('查重', 'Duplicates'),
          desc: bi('指纹查重 · 仅提示不删除', 'Hash scan · Never auto-deletes'),
          badge: state.counts.dupes > 0 ? bi(`${state.counts.dupes} 组`, `${state.counts.dupes}`) : undefined,
          onClick: () => onGo('dupes'),
        },
        {
          id: 'batches',
          icon: 'history',
          title: bi('整理记录', 'Organize History'),
          desc: bi('路径对照与整批一键撤销', 'Path diff & one-click undo'),
          onClick: () => onGo('batches'),
        },
        ...(!privacyMode
          ? [
              {
                id: 'vault' as const,
                icon: 'lock',
                title: bi('密码保险箱', 'Password Vault'),
                desc: bi('KeePass 离线加密保管', 'Offline KeePass (.kdbx) vault'),
                badge: state.vault.unlocked ? bi('已解锁', 'Unlocked') : state.vault.exists ? bi('已锁定', 'Locked') : bi('未创建', 'Empty'),
                onClick: () => onGo('vault'),
              },
            ]
          : []),
      ],
    },
  ];

  const [query,setQuery]=React.useState('');
  const term=query.trim().toLowerCase();
  const aliases:Record<string,string>={mindmap:'思维导图 导图 脑图 逻辑树 关联图 文件树 xmind',payroll:'工资 工资条 月薪 奖金 五险一金 工资核算 salary',attendance:'打卡 排班 请假 缺勤 加班',business:'业务 订单编号 货款 首付款 尾款 运费 型号 客户跟进',hr:'员工档案 劳动合同 社保 入职 离职',dupes:'重复文件 去重'};
  const shortcuts=[
    ['inbox','收件箱','Inbox'],['agenda','办公待办','Work queue'],['skills','办公技能','Office skills'],
    ['forms','自动制表与归档 签字单据库','Forms & archive'],['sales','销售台账','Sales'],['purchases','供应商付款','Purchases'],
    ['invoices','发票档案','Invoices'],['phones','手机号与社媒','Phones & social'],['items','物料登记与领用','Supplies'],
    ['seals','公章与用印','Seals'],['counterparties','客户/达人往来','Counterparties'],['handover','按人交接清单','Handover']
  ].filter(row=>term&&openSection&&row.join(' ').toLowerCase().includes(term));
  const urgent=groups.flatMap(g=>g.cards).filter(c=>c.warn&&c.badge);
  const matching=groups.map(g=>({...g,cards:g.cards.filter(c=>[g.title,c.title,c.desc,aliases[c.id]].join(' ').toLowerCase().includes(term))}));
  return (
    <div className="page v5-workbench" data-searching={!!term} data-testid="workbench-page">
      <div className="home-head">
        <div>
          <h2>{bi('工作台', 'Workbench')}</h2>
        </div>
        <input type="search" aria-label={bi('查找功能','Find a tool')} placeholder={bi('查找功能，如考勤、报销','Find a tool')} value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){setQuery('');e.stopPropagation()}}}/>
      </div>
      {shortcuts.length>0&&<div className="ws-links">{shortcuts.map(([id,cn,en])=><button className="btn" key={id} data-testid={'find-'+id} onClick={()=>openSection?.(id)}>{bi(cn,en)} ↗</button>)}</div>}
      {!term&&urgent.length>0&&<section className="ws-links"><strong>{bi('优先处理','Needs attention')}</strong>{urgent.map(c=><button key={c.id} className="btn" onClick={c.onClick}>{c.title} · {c.badge}</button>)}</section>}
      {term&&!shortcuts.length&&!matching.some(g=>g.cards.length>0)&&<p role="status">{bi('没有匹配的功能','No tools found')} <button className="btn" onClick={()=>setQuery('')}>{bi('显示全部','Show all')}</button></p>}

      {matching.filter(g=>g.cards.length).map((g) => (
        <section key={g.id} className="v5-wb-section" data-testid={`wb-group-${g.id}`}>
          <div className="v5-wb-head">
            <h3>{g.title}</h3>
          </div>
          <div className="v5-wb-grid">
            {g.cards.map((c) => (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                className={`v5-wb-card ${c.warn ? 'has-warn' : ''}`}
                onClick={c.onClick}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    c.onClick();
                  }
                }}
                data-testid={`wb-card-${c.id}`}
              >
                <div className="v5-wb-card-top">
                  <span className="v5-wb-icon">
                    <OfficeIcon id={c.id} fallback={c.icon} />
                  </span>
                  <b className="v5-wb-title">{c.title}</b>
                  <span className="spacer" />
                  {c.extra}
                  {c.badge && (
                    <span className={`v5-wb-badge ${c.warn ? 'is-warn' : ''}`}>{c.badge}</span>
                  )}
                </div>
                <div className="v5-wb-desc">{c.desc}</div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
