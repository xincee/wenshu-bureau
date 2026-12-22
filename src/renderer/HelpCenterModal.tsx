import React, { useState } from 'react';
import type { AdminTab } from './Admin';
import { useLocale } from './i18n';
import { Icon, Modal } from './ui';

export type HelpTarget =
  | { kind: 'home' }
  | { kind: 'workbench' }
  | { kind: 'inbox' }
  | { kind: 'all' }
  | { kind: 'mindmap' }
  | { kind: 'projects' }
  | { kind: 'knowledge' }
  | { kind: 'worklog' }
  | { kind: 'rules' }
  | { kind: 'versions' }
  | { kind: 'dupes' }
  | { kind: 'batches' }
  | { kind: 'reminders' }
  | { kind: 'social' }
  | { kind: 'vault' }
  | { kind: 'business' }
  | { kind: 'attendance' }
  | { kind: 'payroll' }
  | { kind: 'seal' }
  | { kind: 'settings'; tab?: 'backup' | 'folders' | 'general' }
  | { kind: 'admin'; tab: AdminTab };

interface FlowNode {
  id: string;
  label: string;
  hint: string;
  target: HelpTarget;
  privateOnly?: boolean;
}

export function HelpCenterModal({
  privacyMode,
  onClose,
  onNavigate,
  onOpenOnboarding,
  onOpenPalette,
}: {
  privacyMode: boolean;
  onClose: () => void;
  onNavigate: (target: HelpTarget) => void;
  onOpenOnboarding: () => void;
  onOpenPalette: () => void;
}) {
  const { bi } = useLocale();
  const [tab, setTab] = useState<'map' | 'keys'>('map');

  const flows: { id: string; title: string; nodes: FlowNode[] }[] = [
    {
      id: 'files',
      title: bi('日常文件流', 'Daily File Flow'),
      nodes: [
        { id: 'inbox', label: bi('收件箱', 'Inbox'), hint: bi('确认建议分类', 'Review intake'), target: { kind: 'inbox' } },
        { id: 'all', label: bi('全部文件', 'All Files'), hint: bi('搜索、空格预览', 'Search & Space peek'), target: { kind: 'all' } },
        { id: 'rules', label: bi('自动规则', 'Auto Rules'), hint: bi('先预览后归位', 'Preview then organize'), target: { kind: 'rules' } },
        { id: 'dupes', label: bi('查重 / 版本', 'Dupes & Versions'), hint: bi('合并旧稿只提示', 'Safe grouping'), target: { kind: 'dupes' } },
      ],
    },
    {
      id: 'trade',
      title: bi('业务与单据流', 'Orders & Invoices Flow'),
      nodes: [
        { id: 'sales', label: bi('销售订单与跟进', 'Sales & Customers'), hint: bi('记订单、算尾款', 'Orders & balance'), target: { kind: 'business' }, privateOnly: true },
        { id: 'purchases', label: bi('供应商付款', 'Supplier Payments'), hint: bi('付款申请与实付', 'Approvals & ledger'), target: { kind: 'admin', tab: 'purchases' } },
        { id: 'invoices', label: bi('发票档案', 'Invoices'), hint: bi('扫描查重防重报', 'Scan & dedup'), target: { kind: 'admin', tab: 'invoices' } },
        { id: 'forms', label: bi('制表与签批', 'Forms & Sign'), hint: bi('口语排版、导出Word', 'Generate & sign'), target: { kind: 'admin', tab: 'forms' } },
        { id: 'agenda', label: bi('办公待办', 'Work Queue'), hint: bi('催款、发货、待批', 'Overdue & pending'), target: { kind: 'admin', tab: 'agenda' } },
      ],
    },
    {
      id: 'collab',
      title: bi('协作与逻辑流', 'Knowledge & Logic Flow'),
      nodes: [
        { id: 'mindmap', label: bi('文件思维导图', 'File Mind Maps'), hint: bi('按逻辑树串文件', 'Organize by logic tree'), target: { kind: 'mindmap' } },
        { id: 'projects', label: bi('项目看板', 'Project Boards'), hint: bi('线索墙与思维格栅', 'Clue wall & Lattice'), target: { kind: 'projects' } },
        { id: 'kb', label: bi('知识库', 'Knowledge Base'), hint: bi('循证问答与手册', 'Cited Q&A & SOP'), target: { kind: 'knowledge' } },
        { id: 'worklog', label: bi('工作日志', 'Work Log'), hint: bi('按日复盘导出周报', 'Daily & weekly log'), target: { kind: 'worklog' } },
      ],
    },
    {
      id: 'admin',
      title: bi('行政与人事流', 'HR, Admin & Seals Flow'),
      nodes: [
        { id: 'hr', label: bi('员工花名册', 'HR Roster'), hint: bi('入转调离与红线', 'Lifecycle & alerts'), target: { kind: 'admin', tab: 'hr' }, privateOnly: true },
        { id: 'att', label: bi('人事考勤', 'Attendance'), hint: bi('同步名单与大小周', 'Sync roster & shifts'), target: { kind: 'attendance' }, privateOnly: true },
        { id: 'pay', label: bi('财务薪资', 'Payroll'), hint: bi('试算与实发对账', 'Calculate & reconcile'), target: { kind: 'payroll' }, privateOnly: true },
        { id: 'exp', label: bi('报销与备用金', 'Expenses'), hint: bi('选票防重冲借款', 'Claim & advance offset'), target: { kind: 'admin', tab: 'expenses' }, privateOnly: true },
        { id: 'proc', label: bi('请购与比价', 'Procurement'), hint: bi('比价选型自动入库', 'Quotes to restock'), target: { kind: 'admin', tab: 'procurement' } },
        { id: 'seal', label: bi('公章盖章', 'Seal Studio'), hint: bi('PDF放章与骑缝章', 'Stamp PDFs safely'), target: { kind: 'seal' } },
        { id: 'handover', label: bi('按人交接清单', 'Handover'), hint: bi('离职/还电脑核对', 'Offboarding & assets'), target: { kind: 'admin', tab: 'handover' } },
        { id: 'commitments', label: bi('周期与车辆', 'Commitments'), hint: bi('房租/年检/续费提醒', 'Leases, fleet & renewals'), target: { kind: 'admin', tab: 'commitments' } },
        { id: 'phones', label: bi('手机号与社媒', 'SIMs & Social'), hint: bi('工作卡挂接账号', 'Work lines & accounts'), target: { kind: 'admin', tab: 'phones' } },
      ],
    },
    {
      id: 'security',
      title: bi('数据安全与迁移', 'Security & Migration'),
      nodes: [
        { id: 'batches', label: bi('整理记录与撤销', 'Organize History'), hint: bi('一键还原移动前状态', 'Undo organized batches'), target: { kind: 'batches' } },
        { id: 'vault', label: bi('密码保险箱', 'Password Vault'), hint: bi('离线 .kdbx 加密保管', 'Encrypted .kdbx store'), target: { kind: 'vault' }, privateOnly: true },
        { id: 'audit', label: bi('敏感体检与换机单', 'Privacy & Migration'), hint: bi('明文扫雷与换机检查', 'Secret scan & checklist'), target: { kind: 'settings', tab: 'backup' } },
      ],
    },
  ];

  const keyGroups = [
    {
      title: bi('全局与查找', 'Global & Discovery'),
      rows: [
        ['Ctrl + K', bi('命令与「我想做什么」', 'Command & Intent Search')],
        ['? / F1', bi('入口地图与快捷键', 'Feature Map & Shortcuts')],
        ['Ctrl + F', bi('搜索文件库 / 导图节点', 'Search Files or Mind Map Nodes')],
        ['Ctrl + Shift + P', bi('投屏保护模式', 'Screen-Share Privacy Mode')],
        ['Alt + Space', bi('桌面全局快搜条', 'Global Quick Search Bar')],
      ],
    },
    {
      title: bi('文件库与快速整理', 'Library & Quick Triage'),
      rows: [
        ['Space', bi('空格快速预览 / 关闭', 'Quick Look Preview')],
        ['Enter', bi('用默认程序打开文件', 'Open Selected File')],
        ['Ctrl + A', bi('全选当前文件列表', 'Select All Listed Files')],
        ['1-9 / 0', bi('收件箱快排设分类', 'Quick Triage Category')],
        ['A-Y / Z', bi('快排打标签 / 撤销上步', 'Quick Tag / Undo Step')],
      ],
    },
    {
      title: bi('思维导图与项目画布', 'Mind Map & Board Canvas'),
      rows: [
        ['Tab / Enter', bi('导图加子节点 / 同级节点', 'Add Child / Sibling Node')],
        ['F2', bi('重命名选中节点', 'Rename Selected Node')],
        ['Delete', bi('移除节点（不删硬盘原件）', 'Remove Node (Safe)')],
        ['Ctrl + Z / Y', bi('撤销 / 重做导图与画布', 'Undo / Redo Edits')],
        ['Ctrl + Click', bi('导图多选批量拖拽分支', 'Multi-select & Drag Map Nodes')],
        ['Double-click', bi('导图内双击文件直接预览', 'Preview Linked File in Map')],
        ['Shift + Click', bi('画布多选方案对比', 'Select Cards to Compare')],
      ],
    },
  ];

  const jump = (target: HelpTarget) => {
    onClose();
    onNavigate(target);
  };

  return (
    <Modal
      title={<><Icon name="help" /> {bi('Vektor 入口地图与快捷键', 'Feature Map & Shortcuts')}</>}
      onClose={onClose}
      width={800}
      className="help-modal"
      footer={
        <>
          <span className="muted small" style={{ marginRight: 'auto' }}>
            {bi('提示：整理、建单与导图操作默认不删除硬盘原文件。', 'Note: Organizing and mind maps never delete original files on disk.')}
          </span>
          <button type="button" className="btn btn-sm" onClick={() => { onClose(); onOpenPalette(); }} data-testid="help-open-palette">
            <Icon name="command" size={14} /> {bi('搜功能 (Ctrl+K)', 'Find Action (Ctrl+K)')}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => { onClose(); onOpenOnboarding(); }} data-testid="help-open-onboarding">
            <Icon name="wand" size={14} /> {bi('十分钟理好', '10-Min Setup')}
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>
            {bi('知道了', 'Done')}
          </button>
        </>
      }
    >
      <div className="tabs" role="tablist" style={{ marginBottom: 12 }}>
        <button type="button" role="tab" aria-selected={tab === 'map'} className={`tab ${tab === 'map' ? 'on' : ''}`} onClick={() => setTab('map')} data-testid="help-tab-map">
          {bi('入口地图（点选直达）', 'Feature Map')}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'keys'} className={`tab ${tab === 'keys' ? 'on' : ''}`} onClick={() => setTab('keys')} data-testid="help-tab-keys">
          {bi('快捷键速查', 'Shortcuts')}
        </button>
      </div>

      {tab === 'map' ? (
        <div className="help-flows" data-testid="help-map-pane">
          {flows.map((flow) => {
            const nodes = flow.nodes.filter((n) => !privacyMode || !n.privateOnly);
            if (!nodes.length) return null;
            return (
              <section key={flow.id} className="help-flow">
                <h4>{flow.title}</h4>
                <div className="help-flow-row">
                  {nodes.map((node, idx) => (
                    <React.Fragment key={node.id}>
                      {idx > 0 && <span className="help-arrow" aria-hidden>→</span>}
                      <button
                        type="button"
                        className="help-node"
                        onClick={() => jump(node.target)}
                        data-testid={`help-node-${node.id}`}
                      >
                        <b>{node.label}</b>
                        <span>{node.hint}</span>
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="help-keys-grid" data-testid="help-keys-pane">
          {keyGroups.map((g) => (
            <section key={g.title} className="help-key-card">
              <h4>{g.title}</h4>
              <ul>
                {g.rows.map(([k, desc]) => (
                  <li key={k}>
                    <kbd>{k}</kbd>
                    <span>{desc}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Modal>
  );
}
