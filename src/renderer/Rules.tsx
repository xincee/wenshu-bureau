import React, { useEffect, useRef, useState } from 'react';
import { parseTagInput } from '../core/knowledge';
import {
  api, fmtDate, type Action, type AppState, type Change, type Condition, type FilePlan,
  type NewOpsRule, type NewRule, type OpsActionType, type OpsRule, type OpsRuleDryRunItem,
  type OpsRuleRun, type OpsTriggerType, type QueueItem, type Rule, type RuleLogRec, type Trigger,
} from './api';
import { attempt, confirmDialog, Icon, Modal, toast } from './ui';
import { useLocale } from './i18n';

// ------------------------------------------------------------------ descriptions
export function triggerText(t: Trigger, state: AppState): string {
  if (t.type === 'indexed') return '新文件收录时';
  if (t.type === 'changed') return '文件内容变化时';
  if (t.type === 'contentIndexed') return '正文 / OCR 提取完成时';
  const f = state.fields.find((x) => x.id === t.fieldId);
  return `每天检查：「${f?.name ?? '?'}」前 ${t.daysBefore} 天`;
}
const KIND_NAMES = (state: AppState, kinds: string[]) => kinds.map((k) => state.kindLabels[k] ?? k).join('/');
export function conditionText(c: Condition, state: AppState): string {
  switch (c.type) {
    case 'folder': return c.rootId ? `在文件夹「${state.roots.find((r) => r.id === c.rootId)?.label ?? '?'}」${c.pathContains ? `且路径含「${c.pathContains}」` : ''}` : `路径包含「${c.pathContains ?? ''}」`;
    case 'name': return c.op === 'regex' ? `文件名匹配 /${c.value}/` : `文件名${c.op === 'contains' ? '包含' : '不含'}「${c.value.split('|').join('」或「')}」`;
    case 'content': return c.op === 'regex' ? `文档正文匹配 /${c.value}/` : `文档正文${c.op === 'contains' ? '包含' : '不含'}「${c.value.split('|').join('」或「')}」`;
    case 'kind': return `类型是 ${KIND_NAMES(state, c.kinds)}`;
    case 'ext': return `扩展名是 ${c.exts.join('、')}`;
    case 'size': return `大小 ${c.op === 'gte' ? '≥' : '≤'} ${c.mb} MB`;
    case 'date': return { withinDays: `最近 ${c.value} 天内修改`, olderDays: `${c.value} 天前修改的`, before: `修改日期早于 ${c.value}`, after: `修改日期晚于 ${c.value}` }[c.op];
    case 'tag': return `${c.op === 'has' ? '有' : '没有'}标签「${c.tag}」（含下级标签）`;
    case 'field': {
      const f = state.fields.find((x) => x.id === c.fieldId)?.name ?? '?';
      return { eq: `「${f}」等于 ${c.value}`, contains: `「${f}」包含 ${c.value}`, empty: `「${f}」为空`, notempty: `「${f}」已填`, gte: `「${f}」≥ ${c.value}`, lte: `「${f}」≤ ${c.value}` }[c.op];
    }
    case 'category': return c.op === 'empty' ? '还没分类' : `类别是「${c.value}」`;
  }
}
export function actionText(a: Action, state: AppState): string {
  switch (a.type) {
    case 'setCategory': return `设类别「${a.category}」`;
    case 'addTags': return `加标签 ${a.tags.map((t) => `「${t}」`).join('')}`;
    case 'setField': return `「${state.fields.find((x) => x.id === a.fieldId)?.name ?? '?'}」填 ${a.value}`;
    case 'extractFieldRegex': return `从正文正则提取到「${state.fields.find((x) => x.id === a.fieldId)?.name ?? '?'}」`;
    case 'addReminder': return `加提醒「${a.title}」：${a.fieldId ? `按「${state.fields.find((x) => x.id === a.fieldId)?.name ?? '?'}」的日期` : `${a.days ?? 0} 天后到期`}，提前 ${a.remindDays.join('/')} 天`;
    case 'organize': return `排队整理（预览确认后才改名/移动）${a.keepFolder ? '：留在原文件夹' : a.folder ? `：放到 ${a.folder}` : ''}${a.name ? `，命名 ${a.name}` : ''}`;
  }
}
export function changeText(c: Change): string {
  switch (c.type) {
    case 'category': return `类别 ${c.from ?? '未分类'} → ${c.to}`;
    case 'tags': return `加标签 ${c.add.join('、')}`;
    case 'field': return `${c.field}：${c.from || '空'} → ${c.to}`;
    case 'reminder': return `提醒「${c.title}」${c.dueDate} 到期`;
    case 'organize': return `排队等整理${c.folder ? `（${c.folder}）` : ''}`;
  }
}

const OPS_TRIGGER_LABEL: Record<OpsTriggerType, { zh: string; en: string }> = {
  trade_shipped: { zh: '外贸出货（未收尾款）', en: 'Sales Shipped (Unpaid Balance)' },
  sample_sent: { zh: '寄样出库 / 待催片', en: 'Sample Dispatched / Awaiting Content' },
  low_stock: { zh: '物料低于安全库存', en: 'Low Inventory Stock' },
  seal_used: { zh: '公章用印登记', en: 'Seal Usage Recorded' },
};

const OPS_ACTION_LABEL: Record<OpsActionType, { zh: string; en: string }> = {
  add_reminder: { zh: '自动新建提醒', en: 'Create Reminder' },
  create_social_schedule: { zh: '自动建社媒排期', en: 'Create Social Schedule' },
  draft_requisition: { zh: '自动起草请购单', en: 'Draft Purchase Requisition' },
};

const OPS_DEFAULT_PLATFORMS = ['TikTok', 'Instagram', 'YouTube', 'Facebook', 'LinkedIn', '抖音', '小红书', '视频号'];

// ------------------------------------------------------------------ page
export function RulesView({ state, dataVersion, onChanged, onSelect, onOrganizeQueue }: {
  state: AppState; dataVersion: number; onChanged: () => void; onSelect: (id: number) => void; onOrganizeQueue: () => void;
}) {
  const { isEn, bi } = useLocale();
  const [tab, setTab] = useState<'rules' | 'ops' | 'log' | 'queue'>('rules');
  const [rules, setRules] = useState<Rule[]>([]);
  const [log, setLog] = useState<RuleLogRec[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [templates, setTemplates] = useState<NewRule[]>([]);
  const [edit, setEdit] = useState<NewRule | null>(null);
  const [dry, setDry] = useState<{ rule: NewRule; matched: number; plans: FilePlan[] } | null>(null);

  const [opsRulesList, setOpsRulesList] = useState<OpsRule[]>([]);
  const [opsTemplates, setOpsTemplates] = useState<NewOpsRule[]>([]);
  const [opsRuns, setOpsRuns] = useState<OpsRuleRun[]>([]);
  const [opsEdit, setOpsEdit] = useState<NewOpsRule | null>(null);
  const [opsDry, setOpsDry] = useState<{ items: OpsRuleDryRunItem[]; ruleId?: number; title: string } | null>(null);

  const load = async () => {
    setRules(await api.listRules());
    setLog(await api.ruleLog());
    setQueue(await api.organizeQueue());
    setTemplates(await api.ruleTemplates());
    setOpsRulesList(await api.opsRuleList());
    setOpsTemplates(await api.opsRuleTemplates());
    setOpsRuns(await api.opsRuleRuns());
  };
  useEffect(() => {
    void load();
  }, [dataVersion]);
  const changed = async () => {
    await load();
    onChanged();
  };
  const testRun = async (r: NewRule) => {
    const res = await attempt(() => api.dryRunRule(r));
    if (res) setDry({ rule: r, ...res });
  };
  const runOpsDry = async (rule?: OpsRule) => {
    const items = await attempt(() => api.opsRuleDryRun(rule ? { ruleId: rule.id } : undefined));
    if (items) {
      setOpsDry({
        items,
        ruleId: rule?.id,
        title: rule ? rule.name : bi('全部已启用联动规则', 'All Enabled Ops Rules'),
      });
    }
  };
  const runOpsNow = async (ruleId?: number) => {
    const res = await attempt(() => api.opsRuleRun(ruleId ? { ruleId } : undefined));
    if (res) {
      toast(
        res.fired > 0
          ? bi(`已触发 ${res.fired} 条业务联动动作（跳过 ${res.skipped} 条已执行事件）`, `Triggered ${res.fired} ops action(s) (${res.skipped} already processed)`)
          : bi(`没有需要新触发的联动事件（已跳过 ${res.skipped} 条已处理事件）`, `No new ops events to trigger (${res.skipped} already processed)`),
        res.fired > 0 ? 'ok' : undefined,
      );
      await changed();
    }
  };
  return (
    <div className="page" data-testid="rules">
      <div className="row between center">
        <div>
          <h2>{bi('自动规则与业务联动', 'Auto Rules & Ops Triggers')}</h2>
          <p className="muted small">{bi('文件自动分类与打标签 · 跨模块业务事件自动联动（防重复 / 可撤销）', 'File auto-tagging & categorization · Cross-module ops event automation (idempotent & undoable)')}</p>
        </div>
        {tab === 'ops' ? (
          <div className="row gap wrap">
            <select
              className="input"
              value=""
              onChange={(e) => {
                const tpl = opsTemplates[Number(e.target.value)];
                if (tpl) setOpsEdit({ ...tpl, config: { ...(tpl.config ?? {}) }, action: { ...(tpl.action ?? {}) }, enabled: true });
              }}
              data-testid="ops-template-select"
            >
              <option value="">{bi('从业务模板添加…', 'From Ops Template…')}</option>
              {opsTemplates.map((t, i) => <option key={i} value={i}>{t.name}</option>)}
            </select>
            <button className="btn" onClick={() => runOpsDry()} data-testid="ops-rule-dry">
              <Icon name="eye" size={14} /> {bi('空跑预览', 'Dry-Run All')}
            </button>
            <button className="btn" onClick={() => runOpsNow()} data-testid="ops-rule-run">
              <Icon name="play" size={14} /> {bi('立即扫库执行', 'Run Enabled Now')}
            </button>
            <button
              className="btn btn-primary"
              onClick={() => setOpsEdit({
                name: '',
                enabled: true,
                triggerType: 'trade_shipped',
                config: {},
                actionType: 'add_reminder',
                action: { offsetDays: 7, remindDays: [3, 1], titleTemplate: '催款跟进：{party} · {orderNo}', noteTemplate: '未收尾款 {currency} {amount}' },
              })}
              data-testid="ops-rule-new"
            >
              <Icon name="plus" size={14} /> {bi('新建联动规则', 'New Ops Rule')}
            </button>
          </div>
        ) : (
          <div className="row gap">
            <select className="input" value="" onChange={(e) => { const t = templates[Number(e.target.value)]; if (t) setEdit({ ...t, enabled: true }); }}>
              <option value="">{bi('从模板新建…', 'From Template…')}</option>
              {templates.map((t, i) => <option key={i} value={i}>{t.name}</option>)}
            </select>
            <button className="btn btn-primary" onClick={() => setEdit({ name: '', enabled: true, trigger: { type: 'indexed' }, match: 'all', conditions: [], actions: [] })} data-testid="rule-new"><Icon name="plus" size={14} /> {bi('新建规则', 'New Rule')}</button>
          </div>
        )}
      </div>
      <div className="tabs" style={{ margin: '10px 0 12px' }}>
        <button className={tab === 'rules' ? 'on' : ''} onClick={() => setTab('rules')}>{bi(`文件规则（${rules.length}）`, `File Rules (${rules.length})`)}</button>
        <button className={tab === 'ops' ? 'on' : ''} onClick={() => setTab('ops')} data-testid="rule-ops-tab">{bi(`业务联动（${opsRulesList.length}）`, `Ops Triggers (${opsRulesList.length})`)}</button>
        <button className={tab === 'log' ? 'on' : ''} onClick={() => setTab('log')} data-testid="rule-log-tab">{bi('执行记录', 'Run Log')}</button>
        <button className={tab === 'queue' ? 'on' : ''} onClick={() => setTab('queue')}>{bi(`等待整理（${queue.length}）`, `Organize Queue (${queue.length})`)}</button>
      </div>
      {tab === 'rules' && (
        <>
          {rules.length === 0 && <div className="empty-state"><p>{bi('还没有规则。可以从模板开始，例如「合同/PI 自动归类」「无人机素材加标签」。', 'No rules configured yet. Start from a template or create one.')}</p></div>}
          {rules.map((r) => (
            <div key={r.id} className={`rule-item ${r.enabled ? '' : 'off'}`} data-testid="rule-item">
              <label className="switch" title={r.enabled ? bi('点击停用', 'Click to disable') : bi('点击启用', 'Click to enable')}>
                <input type="checkbox" checked={r.enabled} onChange={(e) => attempt(async () => { await api.setRuleEnabled(r.id, e.target.checked); await changed(); })} />
                <span />
              </label>
              <div className="grow">
                <div className="rule-name">{r.name}{!r.enabled && <span className="mini-badge">{bi('已停用', 'Disabled')}</span>}</div>
                <div className="rule-flow">
                  <span className="flow-step when">{triggerText(r.trigger, state)}</span>
                  <span className="flow-arrow">→</span>
                  <span className="flow-step if">{r.conditions.length ? r.conditions.map((c) => conditionText(c, state)).join(r.match === 'all' ? bi(' 且 ', ' AND ') : bi(' 或 ', ' OR ')) : bi('所有文件', 'All files')}</span>
                  <span className="flow-arrow">→</span>
                  <span className="flow-step then">{r.actions.map((a) => actionText(a, state)).join('; ')}</span>
                </div>
                <div className="muted small">{bi(`已执行 ${r.runCount} 次`, `Ran ${r.runCount} time(s)`)}{r.lastRunAt ? ` · ${bi('上次', 'Last')} ${fmtDate(r.lastRunAt, true)}` : ''}</div>
              </div>
              <div className="rule-btns">
                <button className="btn btn-sm" onClick={() => testRun(r)} data-testid="rule-dry"><Icon name="eye" size={14} /> {bi('试运行', 'Dry Run')}</button>
                <button className="btn btn-sm" onClick={() => setEdit(r)}>{bi('编辑', 'Edit')}</button>
                <button className="btn btn-sm" onClick={async () => { if (await confirmDialog(bi('删除规则', 'Delete Rule'), bi(`删除规则「${r.name}」？已经做过的改动不受影响。`, `Delete rule "${r.name}"? Past changes stay intact.`), bi('删除', 'Delete'), true)) await attempt(async () => { await api.deleteRule(r.id); await changed(); }); }}>{bi('删除', 'Delete')}</button>
              </div>
            </div>
          ))}
        </>
      )}
      {tab === 'ops' && (
        <div className="v5-ops-pane" data-testid="ops-rules-pane">
          <div className="v5-ops-banner">
            <div>
              <b>{bi('跨模块业务联动引擎（Ops Triggers）', 'Cross-Module Ops Event Engine')}</b>
              <div className="muted small">
                {bi(
                  '监听外贸出货、寄样状态、物料安全库存与公章用印，自动生成跟进提醒、社媒催片排期或请购单草稿；同一业务事件仅触发一次，并支持一键撤销。',
                  'Watches shipped orders, sample dispatches, low inventory, and seal usage to generate reminders, social schedules, or requisition drafts — idempotent & undoable.',
                )}
              </div>
            </div>
          </div>

          {opsRulesList.length === 0 ? (
            <div className="empty-state">
              <Icon name="zap" size={28} />
              <h3>{bi('还没有业务联动规则', 'No Ops Trigger Rules Yet')}</h3>
              <p>{bi('可从右上角「从业务模板添加…」快速启用外贸出货催款、寄样催片、低库存请购或公章底单归档规则。', 'Use "From Ops Template…" above to enable shipped-order follow-ups, sample reminders, auto-requisitions, or seal receipt alerts.')}</p>
            </div>
          ) : (
            <div className="v5-ops-list">
              {opsRulesList.map((r) => (
                <div key={r.id} className={`rule-item ${r.enabled ? '' : 'off'}`} data-testid="ops-rule-item">
                  <label className="switch" title={r.enabled ? bi('点击停用', 'Click to disable') : bi('点击启用', 'Click to enable')}>
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      onChange={(e) => attempt(async () => { await api.opsRuleSetEnabled(r.id, e.target.checked); await changed(); })}
                    />
                    <span />
                  </label>
                  <div className="grow">
                    <div className="rule-name">
                      {r.name}
                      {!r.enabled && <span className="mini-badge">{bi('已停用', 'Disabled')}</span>}
                    </div>
                    <div className="rule-flow">
                      <span className="flow-step when">
                        {bi(OPS_TRIGGER_LABEL[r.triggerType].zh, OPS_TRIGGER_LABEL[r.triggerType].en)}
                      </span>
                      {r.config.filterText && (
                        <>
                          <span className="flow-arrow">·</span>
                          <span className="flow-step if">{bi(`含「${r.config.filterText}」`, `Matches "${r.config.filterText}"`)}</span>
                        </>
                      )}
                      <span className="flow-arrow">→</span>
                      <span className="flow-step then">
                        {bi(OPS_ACTION_LABEL[r.actionType].zh, OPS_ACTION_LABEL[r.actionType].en)}
                        {r.actionType === 'create_social_schedule' && r.action.platform ? ` [${r.action.platform}]` : ''}
                        {` (+${r.action.offsetDays ?? 7}${bi('天', 'd')})`}
                      </span>
                    </div>
                    <div className="muted small">
                      {bi(`已触发 ${r.runCount} 次`, `Fired ${r.runCount} time(s)`)}
                      {r.lastRunAt ? ` · ${bi('上次', 'Last')} ${fmtDate(r.lastRunAt, true)}` : ''}
                    </div>
                  </div>
                  <div className="rule-btns">
                    <button
                      className="btn btn-sm"
                      disabled={!r.enabled}
                      title={!r.enabled ? bi('请先启用规则再空跑预览', 'Enable rule first to preview') : ''}
                      onClick={() => runOpsDry(r)}
                      data-testid="ops-rule-item-dry"
                    >
                      <Icon name="eye" size={14} /> {bi('预览', 'Preview')}
                    </button>
                    <button className="btn btn-sm" onClick={() => setOpsEdit({ ...r, config: { ...r.config }, action: { ...r.action } })}>
                      {bi('编辑', 'Edit')}
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={async () => {
                        if (await confirmDialog(
                          bi('删除联动规则', 'Delete Ops Rule'),
                          bi(`删除规则「${r.name}」？已生成的提醒/排期/请购草稿不受影响。`, `Delete rule "${r.name}"? Existing generated records remain intact.`),
                          bi('删除', 'Delete'),
                          true,
                        )) {
                          await attempt(async () => { await api.opsRuleDelete(r.id); await changed(); });
                        }
                      }}
                    >
                      {bi('删除', 'Delete')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="v5-ops-history">
            <div className="row between center" style={{ marginBottom: 8 }}>
              <b>{bi(`业务联动执行历史（${opsRuns.length}）`, `Ops Trigger Run History (${opsRuns.length})`)}</b>
              <span className="muted small">{bi('每条自动动作均可安全撤销，撤销将同步移除自动建立的提醒、排期或请购草稿', 'Undo cleanly deletes the auto-created reminder, social schedule, or draft requisition')}</span>
            </div>
            <table className="plan-table">
              <thead>
                <tr>
                  <th>{bi('时间', 'Time')}</th>
                  <th>{bi('规则', 'Rule')}</th>
                  <th>{bi('触发与结果', 'Summary')}</th>
                  <th>{bi('对象', 'Target')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {opsRuns.map((run) => (
                  <tr key={run.id} data-testid="ops-rule-run-row">
                    <td className="nowrap">{fmtDate(run.createdAt, true)}</td>
                    <td><b>{run.ruleName}</b></td>
                    <td className="small">{run.summary}</td>
                    <td><span className="pill small">{run.targetType} #{run.targetId}</span></td>
                    <td className="nowrap">
                      {run.undone ? (
                        <span className="muted small">{bi('已撤销', 'Undone')}</span>
                      ) : (
                        <button
                          className="btn btn-xs"
                          onClick={() => attempt(async () => {
                            const res = await api.opsRuleUndo(run.id);
                            if (res.undone) toast(bi('已撤销联动生成记录', 'Ops rule action undone'), 'ok');
                            await changed();
                          })}
                          data-testid="ops-rule-undo"
                        >
                          <Icon name="undo" size={12} /> {bi('撤销', 'Undo')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!opsRuns.length && (
                  <tr>
                    <td colSpan={5} className="muted pad">{bi('暂无联动执行记录', 'No ops trigger runs recorded yet')}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {tab === 'log' && (
        <table className="plan-table">
          <thead><tr><th>{bi('时间', 'Time')}</th><th>{bi('规则', 'Rule')}</th><th>{bi('触发', 'Trigger')}</th><th>{bi('文件', 'Files')}</th><th>{bi('改动', 'Changes')}</th><th /></tr></thead>
          <tbody>
            {log.map((l) => (
              <tr key={l.id} data-testid="rule-log-row">
                <td className="nowrap">{fmtDate(l.at, true)}</td>
                <td><b>{l.ruleName}</b></td>
                <td className="small">{l.trigger}</td>
                <td>{l.files}</td>
                <td className="small">{l.changes.slice(0, 3).map((p) => <div key={p.fileId}><button className="link" onClick={() => onSelect(p.fileId)}>{p.name}</button>：{p.changes.map(changeText).join('；')}</div>)}{l.changes.length > 3 && <div className="muted">… 共 {l.changes.length} 个文件</div>}</td>
                <td className="nowrap">{l.undoneAt ? <span className="muted small">已撤销</span> : <button className="btn btn-xs" onClick={() => attempt(async () => { const n = await api.undoRuleLog(l.id); toast(`已撤销 ${n} 个文件的改动`, 'ok'); await changed(); })} data-testid="rule-undo"><Icon name="undo" size={12} /> 撤销</button>}</td>
              </tr>
            ))}
            {!log.length && <tr><td colSpan={6} className="muted pad">还没有执行记录</td></tr>}
          </tbody>
        </table>
      )}
      {tab === 'queue' && (
        <>
          <div className="row gap center" style={{ marginBottom: 10 }}>
            <span className="muted">规则决定要整理（改名/移动）的文件，等你预览确认：</span>
            <div className="spacer" />
            <button className="btn btn-sm" disabled={!queue.length} onClick={() => attempt(async () => { await api.clearOrganizeQueue(); await changed(); }, '已清空队列（文件不动）')}>清空队列</button>
            <button className="btn btn-sm btn-accent" disabled={!queue.length} onClick={onOrganizeQueue}><Icon name="wand" size={14} /> 预览并整理</button>
          </div>
          <table className="plan-table">
            <thead><tr><th>文件</th><th>规则</th><th>目标</th><th /></tr></thead>
            <tbody>
              {queue.map((q) => (
                <tr key={q.fileId}>
                  <td><button className="link" onClick={() => onSelect(q.fileId)}>{q.fileName}</button><div className="muted small path">{q.path}</div></td>
                  <td>{q.ruleName}</td>
                  <td className="small mono">{q.keepFolder ? '（原文件夹）' : q.folder ?? '（按分类规则）'} {q.name ? `/ ${q.name}` : ''}</td>
                  <td><button className="btn btn-xs" onClick={() => attempt(async () => { await api.clearOrganizeQueue([q.fileId]); await changed(); })}>移出队列</button></td>
                </tr>
              ))}
              {!queue.length && <tr><td colSpan={4} className="muted pad">队列是空的</td></tr>}
            </tbody>
          </table>
        </>
      )}
      {edit && <RuleEditor state={state} initial={edit} onClose={() => setEdit(null)} onSaved={changed} onTest={testRun} />}
      {dry && <DryRunModal state={state} dry={dry} onClose={() => setDry(null)} onApplied={changed} />}
      {opsEdit && <OpsRuleEditor initial={opsEdit} onClose={() => setOpsEdit(null)} onSaved={changed} />}
      {opsDry && (
        <OpsDryRunModal
          title={opsDry.title}
          items={opsDry.items}
          ruleId={opsDry.ruleId}
          onClose={() => setOpsDry(null)}
          onApplied={changed}
        />
      )}
    </div>
  );
}

function DryRunModal({ state, dry, onClose, onApplied }: { state: AppState; dry: { rule: NewRule; matched: number; plans: FilePlan[] }; onClose: () => void; onApplied: () => void }) {
  const id = dry.rule.id;
  return (
    <Modal title={<><Icon name="eye" /> 试运行：{dry.rule.name || '未命名规则'}</>} onClose={onClose} width={860}
      footer={<>
        <span className="muted small grow">试运行不改任何东西。{id ? '' : '先保存规则才能对现有文件执行。'}</span>
        <button className="btn" onClick={onClose}>关闭</button>
        {id ? <button className="btn btn-primary" disabled={!dry.plans.length} data-testid="rule-apply" onClick={async () => {
          if (!(await confirmDialog('对现有文件执行', <>对 <b>{dry.plans.length}</b> 个文件执行上面的改动？执行后可以在「执行记录」里撤销。</>, '执行'))) return;
          const r = await attempt(() => api.applyRule(id));
          if (r) {
            toast(`已对 ${r.files} 个文件执行`, 'ok');
            onApplied();
            onClose();
          }
        }}>对这 {dry.plans.length} 个文件执行</button> : null}
      </>}>
      <p className="muted" data-testid="dry-summary">符合条件 <b>{dry.matched}</b> 个文件，其中 <b>{dry.plans.length}</b> 个会有改动（已经符合的不重复改）。</p>
      <div className="plan-body">
        <table className="plan-table">
          <thead><tr><th>文件</th><th>会做的改动</th></tr></thead>
          <tbody>
            {dry.plans.slice(0, 300).map((p) => (
              <tr key={p.fileId} data-testid="dry-row"><td title={p.path}>{p.name}</td><td>{p.changes.map(changeText).join('；')}</td></tr>
            ))}
            {!dry.plans.length && <tr><td colSpan={2} className="muted pad">没有文件需要改动</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="muted small" style={{ marginTop: 6 }}>{triggerText(dry.rule.trigger, state)}自动执行；这里是对现有文件的模拟。</div>
    </Modal>
  );
}

// ------------------------------------------------------------------ editor
const COND_TYPES: [Condition['type'], string][] = [
  ['name', '文件名'], ['content', '文档正文/OCR'], ['folder', '所在文件夹/路径'], ['kind', '文件类型'], ['ext', '扩展名'], ['size', '大小'], ['date', '修改日期'], ['tag', '标签'], ['field', '字段值'], ['category', '类别'],
];
const ACTION_TYPES: [Action['type'], string][] = [
  ['setCategory', '设类别'], ['addTags', '加标签'], ['setField', '填字段'], ['extractFieldRegex', '从正文提取字段'], ['addReminder', '加提醒'], ['organize', '排队整理（改名/移动）'],
];

function defaultCondition(t: Condition['type'], state: AppState): Condition {
  switch (t) {
    case 'name': return { type: 'name', op: 'contains', value: '' };
    case 'content': return { type: 'content', op: 'contains', value: '' };
    case 'folder': return { type: 'folder', rootId: state.roots[0]?.id, pathContains: '' };
    case 'kind': return { type: 'kind', kinds: ['video'] };
    case 'ext': return { type: 'ext', exts: ['pdf'] };
    case 'size': return { type: 'size', op: 'gte', mb: 100 };
    case 'date': return { type: 'date', op: 'withinDays', value: '7' };
    case 'tag': return { type: 'tag', op: 'has', tag: '' };
    case 'field': return { type: 'field', fieldId: state.fields[0]?.id ?? 0, op: 'notempty', value: '' };
    case 'category': return { type: 'category', op: 'empty' };
  }
}
function defaultAction(t: Action['type'], state: AppState): Action {
  const dateField = state.fields.find((f) => f.type === 'date');
  switch (t) {
    case 'setCategory': return { type: 'setCategory', category: state.categories[0] ?? '' };
    case 'addTags': return { type: 'addTags', tags: [] };
    case 'setField': return { type: 'setField', fieldId: state.fields[0]?.id ?? 0, value: '' };
    case 'extractFieldRegex': return { type: 'extractFieldRegex', fieldId: state.fields[0]?.id ?? 0, pattern: '' };
    case 'addReminder': return { type: 'addReminder', title: '{文件名} 到期', fieldId: dateField?.id, remindDays: [30, 7, 1] };
    case 'organize': return { type: 'organize', keepFolder: true, name: '' };
  }
}

function RuleEditor({ state, initial, onClose, onSaved, onTest }: { state: AppState; initial: NewRule; onClose: () => void; onSaved: () => void; onTest: (r: NewRule) => void }) {
  const rowSeq = useRef(0);
  const nextKey = () => `row-${++rowSeq.current}`;
  const [r, setR] = useState<NewRule>(JSON.parse(JSON.stringify(initial)));
  const [condKeys, setCondKeys] = useState<string[]>(() => initial.conditions.map(() => nextKey()));
  const [actKeys, setActKeys] = useState<string[]>(() => initial.actions.map(() => nextKey()));
  const setCond = (i: number, c: Condition) => setR({ ...r, conditions: r.conditions.map((x, j) => (j === i ? c : x)) });
  const setAct = (i: number, a: Action) => setR({ ...r, actions: r.actions.map((x, j) => (j === i ? a : x)) });
  const removeCond = (i: number) => {
    setCondKeys((ks) => ks.filter((_, j) => j !== i));
    setR({ ...r, conditions: r.conditions.filter((_, j) => j !== i) });
  };
  const addCond = () => {
    setCondKeys((ks) => [...ks, nextKey()]);
    setR({ ...r, conditions: [...r.conditions, defaultCondition('name', state)] });
  };
  const removeAct = (i: number) => {
    setActKeys((ks) => ks.filter((_, j) => j !== i));
    setR({ ...r, actions: r.actions.filter((_, j) => j !== i) });
  };
  const addAct = () => {
    setActKeys((ks) => [...ks, nextKey()]);
    setR({ ...r, actions: [...r.actions, defaultAction('addTags', state)] });
  };
  const dateFields = state.fields.filter((f) => f.type === 'date');
  const save = async () => {
    const id = await attempt(() => api.saveRule(r), '规则已保存');
    if (id !== undefined) {
      onSaved();
      onClose();
    }
  };
  return (
    <Modal title={<><Icon name="wand" /> {r.id ? '编辑规则' : '新建规则'}</>} onClose={onClose} width={900} className="rule-editor"
      footer={<>
        <button className="btn" onClick={onClose}>取消</button>
        <button className="btn" onClick={() => onTest(r)} data-testid="rule-editor-dry"><Icon name="eye" size={14} /> 对现有文件试运行</button>
        <button className="btn btn-primary" onClick={save} data-testid="rule-save">保存</button>
      </>}>
      <label className="form-row"><span>规则名称</span><input className="input" value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder="如：合同 PDF 自动归类" data-testid="rule-name" autoFocus /></label>

      <div className="flow-block when">
        <div className="flow-head">① 什么时候</div>
        <div className="row gap center">
          <select className="input" value={r.trigger.type} onChange={(e) => {
            const t = e.target.value as Trigger['type'];
            setR({ ...r, trigger: t === 'schedule' ? { type: 'schedule', fieldId: dateFields[0]?.id ?? 0, daysBefore: 30 } : { type: t } });
          }} data-testid="rule-trigger">
            <option value="indexed">新文件收录时</option>
            <option value="changed">文件内容变化时</option>
            <option value="contentIndexed">正文 / OCR 提取完成时</option>
            <option value="schedule" disabled={!dateFields.length}>按日期字段（每天检查）</option>
          </select>
          {r.trigger.type === 'schedule' && (
            <>
              <select className="input" value={r.trigger.fieldId} onChange={(e) => setR({ ...r, trigger: { ...(r.trigger as any), fieldId: Number(e.target.value) } })}>
                {dateFields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              <span>的日期前</span>
              <input className="input" style={{ width: 70 }} type="number" min={0} value={r.trigger.daysBefore} onChange={(e) => setR({ ...r, trigger: { ...(r.trigger as any), daysBefore: Number(e.target.value) } })} />
              <span>天（每个文件只执行一次）</span>
            </>
          )}
        </div>
      </div>

      <div className="flow-block if">
        <div className="flow-head">② 满足条件
          <select className="input input-xs" value={r.match} onChange={(e) => setR({ ...r, match: e.target.value as 'all' | 'any' })}>
            <option value="all">全部满足</option>
            <option value="any">满足任意一条</option>
          </select>
          <span className="muted small">{r.conditions.length ? '' : '（没有条件 = 所有文件）'}</span>
        </div>
        {r.conditions.map((c, i) => (
          <div key={condKeys[i] ?? `c-${i}`} className="cond-row" data-testid="cond-row">
            <select className="input input-sm" value={c.type} onChange={(e) => setCond(i, defaultCondition(e.target.value as Condition['type'], state))}>
              {COND_TYPES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <ConditionParams c={c} state={state} onChange={(nc) => setCond(i, nc)} />
            <button className="icon-btn" onClick={() => removeCond(i)} title="删除条件"><Icon name="x" size={14} /></button>
          </div>
        ))}
        <button className="btn btn-sm" onClick={addCond} data-testid="cond-add"><Icon name="plus" size={13} /> 加条件</button>
      </div>

      <div className="flow-block then">
        <div className="flow-head">③ 自动做</div>
        {r.actions.map((a, i) => (
          <div key={actKeys[i] ?? `a-${i}`} className="cond-row" data-testid="action-row">
            <select className="input input-sm" value={a.type} onChange={(e) => setAct(i, defaultAction(e.target.value as Action['type'], state))}>
              {ACTION_TYPES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <ActionParams a={a} state={state} onChange={(na) => setAct(i, na)} />
            <button className="icon-btn" onClick={() => removeAct(i)} title="删除动作"><Icon name="x" size={14} /></button>
          </div>
        ))}
        <button className="btn btn-sm" onClick={addAct} data-testid="action-add"><Icon name="plus" size={13} /> 加动作</button>
        <div className="muted small" style={{ marginTop: 6 }}>规则从不删除文件；「排队整理」只把文件放进待整理队列，真正改名/移动要你在「自动整理」里预览后确认，并且可以撤销。</div>
      </div>
      <label className="form-row checkbox" style={{ marginTop: 10 }}><input type="checkbox" checked={r.enabled} onChange={(e) => setR({ ...r, enabled: e.target.checked })} /> 启用</label>
    </Modal>
  );
}

const csv = (s: string) => s.split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean);

function TokenInput({
  value,
  onCommit,
  format,
  placeholder,
  className = 'input input-sm grow',
  style,
  list,
  testId,
}: {
  value: string;
  onCommit: (raw: string) => void;
  format?: (raw: string) => string;
  placeholder?: string;
  className?: string;
  style?: React.CSSProperties;
  list?: string;
  testId?: string;
}) {
  const [text, setText] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value);
  }, [value]);
  return (
    <input
      className={className}
      style={style}
      list={list}
      value={text}
      placeholder={placeholder}
      data-testid={testId}
      onFocus={() => { focused.current = true; }}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        onCommit(next);
      }}
      onBlur={(e) => {
        focused.current = false;
        const raw = e.target.value;
        onCommit(raw);
        if (format) setText(format(raw));
      }}
    />
  );
}

function ConditionParams({ c, state, onChange }: { c: Condition; state: AppState; onChange: (c: Condition) => void }) {
  switch (c.type) {
    case 'name':
      return (
        <>
          <select className="input input-sm" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as any })}>
            <option value="contains">包含</option><option value="notContains">不含</option><option value="regex">匹配正则</option>
          </select>
          <input className="input input-sm grow" value={c.value} onChange={(e) => onChange({ ...c, value: e.target.value })} placeholder={c.op === 'regex' ? '如 ^DJI_\\d+' : '多个词用 | 分开，如 合同|PI|contract'} data-testid="cond-value" />
        </>
      );
    case 'content':
      return (
        <>
          <select className="input input-sm" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as any })}>
            <option value="contains">正文包含</option><option value="notContains">正文不含</option><option value="regex">正文匹配正则</option>
          </select>
          <input className="input input-sm grow" value={c.value} onChange={(e) => onChange({ ...c, value: e.target.value })} placeholder={c.op === 'regex' ? '如 有效期至\\s*\\d{4}' : '多个词用 | 分开，如 合同|有效期至|发票'} />
        </>
      );
    case 'folder':
      return (
        <>
          <select className="input input-sm" value={c.rootId ?? ''} onChange={(e) => onChange({ ...c, rootId: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">任意文件夹</option>
            {state.roots.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
          <input className="input input-sm grow" value={c.pathContains ?? ''} onChange={(e) => onChange({ ...c, pathContains: e.target.value })} placeholder="且路径包含（可空），如 \装车\" />
        </>
      );
    case 'kind':
      return (
        <div className="multi grow">
          {Object.entries(state.kindLabels).map(([k, v]) => (
            <button key={k} type="button" className={`chip ${c.kinds.includes(k) ? 'chip-on' : ''}`} onClick={() => onChange({ ...c, kinds: c.kinds.includes(k) ? c.kinds.filter((x) => x !== k) : [...c.kinds, k] })}>{v}</button>
          ))}
        </div>
      );
    case 'ext':
      return (
        <TokenInput
          value={c.exts.join(', ')}
          onCommit={(raw) => onChange({ ...c, exts: csv(raw.toLowerCase()).map((x) => x.replace(/^\./, '')) })}
          format={(raw) => csv(raw.toLowerCase()).map((x) => x.replace(/^\./, '')).join(', ')}
          placeholder="pdf, docx, xlsx"
        />
      );
    case 'size':
      return (
        <>
          <select className="input input-sm" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as any })}><option value="gte">≥</option><option value="lte">≤</option></select>
          <input className="input input-sm" type="number" min={0} style={{ width: 90 }} value={c.mb} onChange={(e) => onChange({ ...c, mb: Number(e.target.value) })} /> <span>MB</span>
        </>
      );
    case 'date':
      return (
        <>
          <select className="input input-sm" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as any, value: ['before', 'after'].includes(e.target.value) ? '' : '7' })}>
            <option value="withinDays">最近 N 天内</option><option value="olderDays">N 天以前</option><option value="before">早于日期</option><option value="after">晚于日期</option>
          </select>
          <input className="input input-sm" type={['before', 'after'].includes(c.op) ? 'date' : 'number'} style={{ width: 150 }} value={c.value} onChange={(e) => onChange({ ...c, value: e.target.value })} />
        </>
      );
    case 'tag':
      return (
        <>
          <select className="input input-sm" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as any })}><option value="has">有</option><option value="notHas">没有</option></select>
          <input className="input input-sm grow" list="tag-list" value={c.tag} onChange={(e) => onChange({ ...c, tag: e.target.value })} placeholder="标签名或别名（含下级标签）" />
        </>
      );
    case 'field': {
      const fd = state.fields.find((f) => f.id === c.fieldId);
      return (
        <>
          <select className="input input-sm" value={c.fieldId} onChange={(e) => onChange({ ...c, fieldId: Number(e.target.value) })}>
            {state.fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <select className="input input-sm" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as any })}>
            <option value="eq">等于</option><option value="contains">包含</option><option value="empty">为空</option><option value="notempty">已填</option><option value="gte">≥</option><option value="lte">≤</option>
          </select>
          {!['empty', 'notempty'].includes(c.op) && <input className="input input-sm grow" type={fd?.type === 'date' ? 'date' : 'text'} value={c.value ?? ''} onChange={(e) => onChange({ ...c, value: e.target.value })} />}
        </>
      );
    }
    case 'category':
      return (
        <>
          <select className="input input-sm" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as any, value: e.target.value === 'is' ? state.categories[0] : undefined })}><option value="empty">还没分类</option><option value="is">是</option></select>
          {c.op === 'is' && <select className="input input-sm" value={c.value} onChange={(e) => onChange({ ...c, value: e.target.value })}>{state.categories.map((x) => <option key={x} value={x}>{x}</option>)}</select>}
        </>
      );
  }
}

function ActionParams({ a, state, onChange }: { a: Action; state: AppState; onChange: (a: Action) => void }) {
  switch (a.type) {
    case 'setCategory':
      return <select className="input input-sm" value={a.category} onChange={(e) => onChange({ ...a, category: e.target.value })}>{state.categories.map((x) => <option key={x} value={x}>{x}</option>)}</select>;
    case 'addTags':
      return (
        <TokenInput
          list="tag-list"
          value={a.tags.join('，')}
          onCommit={(raw) => onChange({ ...a, tags: parseTagInput(raw) })}
          format={(raw) => parseTagInput(raw).join('，')}
          placeholder="多个标签用逗号分开；「中东 > 沙特」可建层级"
          testId="action-tags"
        />
      );
    case 'setField':
      return (
        <>
          <select className="input input-sm" value={a.fieldId} onChange={(e) => onChange({ ...a, fieldId: Number(e.target.value), value: '' })}>{state.fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
          <input className="input input-sm grow" value={a.value} onChange={(e) => onChange({ ...a, value: e.target.value })} placeholder="值" />
        </>
      );
    case 'extractFieldRegex':
      return (
        <>
          <select className="input input-sm" value={a.fieldId} onChange={(e) => onChange({ ...a, fieldId: Number(e.target.value) })}>{state.fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
          <input className="input input-sm mono grow" value={a.pattern} onChange={(e) => onChange({ ...a, pattern: e.target.value })} placeholder="正则（用括号捕获值），如 有效期至[:：\\s]*(\\d{4}-\\d{2}-\\d{2})" />
        </>
      );
    case 'addReminder': {
      const dateFields = state.fields.filter((f) => f.type === 'date');
      return (
        <>
          <input className="input input-sm" style={{ width: 170 }} value={a.title} onChange={(e) => onChange({ ...a, title: e.target.value })} placeholder="{文件名} 到期" title="可以用 {文件名}" />
          <select className="input input-sm" value={a.fieldId ? `f${a.fieldId}` : 'days'} onChange={(e) => onChange(e.target.value === 'days' ? { ...a, fieldId: undefined, days: 30 } : { ...a, fieldId: Number(e.target.value.slice(1)), days: undefined })}>
            {dateFields.map((f) => <option key={f.id} value={`f${f.id}`}>按「{f.name}」的日期</option>)}
            <option value="days">N 天后到期</option>
          </select>
          {!a.fieldId && <input className="input input-sm" type="number" min={0} style={{ width: 70 }} value={a.days ?? 30} onChange={(e) => onChange({ ...a, days: Number(e.target.value) })} />}
          <span className="small">提前</span>
          <TokenInput
            className="input input-sm"
            style={{ width: 90 }}
            value={a.remindDays.join(',')}
            onCommit={(raw) => onChange({ ...a, remindDays: csv(raw).map(Number).filter((n) => Number.isFinite(n)) })}
            format={(raw) => csv(raw).map(Number).filter((n) => Number.isFinite(n)).join(',')}
          />
          <span className="small">天</span>
        </>
      );
    }
    case 'organize':
      return (
        <>
          <label className="checkbox small"><input type="checkbox" checked={!!a.keepFolder} onChange={(e) => onChange({ ...a, keepFolder: e.target.checked, folder: e.target.checked ? undefined : a.folder })} /> 留在原文件夹</label>
          {!a.keepFolder && <input className="input input-sm" style={{ width: 200 }} value={a.folder ?? ''} onChange={(e) => onChange({ ...a, folder: e.target.value })} placeholder="目录模板（空=按分类规则）" />}
          <input className="input input-sm grow" value={a.name ?? ''} onChange={(e) => onChange({ ...a, name: e.target.value })} placeholder="命名模板（空=按分类规则），如 {日期}_{客户}_{原名}" />
        </>
      );
  }
}

function OpsDryRunModal({
  title,
  items,
  ruleId,
  onClose,
  onApplied,
}: {
  title: string;
  items: OpsRuleDryRunItem[];
  ruleId?: number;
  onClose: () => void;
  onApplied: () => void;
}) {
  const { bi } = useLocale();
  return (
    <Modal
      title={<><Icon name="eye" /> {bi(`空跑预览：${title}`, `Dry-Run Preview: ${title}`)}</>}
      onClose={onClose}
      width={860}
      footer={
        <>
          <span className="muted small grow">{bi('预览模式不会写入数据库或修改台账；已触发且未撤销的事件会自动去重跳过。', 'Dry-run does not mutate the database; active previously-fired events are skipped automatically.')}</span>
          <button className="btn" onClick={onClose}>{bi('关闭', 'Close')}</button>
          <button
            className="btn btn-primary"
            disabled={!items.length}
            data-testid="ops-dry-apply"
            onClick={async () => {
              const res = await attempt(() => api.opsRuleRun(ruleId ? { ruleId } : undefined));
              if (res) {
                toast(bi(`已触发 ${res.fired} 条联动动作`, `Fired ${res.fired} ops action(s)`), 'ok');
                await onApplied();
                onClose();
              }
            }}
          >
            {bi(`确认立即执行（${items.length}）`, `Confirm & Run (${items.length})`)}
          </button>
        </>
      }
    >
      <p className="muted" data-testid="ops-dry-summary">
        {bi(`共检测到 ${items.length} 个待触发业务事件。`, `Detected ${items.length} pending event(s) ready to trigger.`)}
      </p>
      <div className="plan-body">
        <table className="plan-table">
          <thead>
            <tr>
              <th>{bi('规则', 'Rule')}</th>
              <th>{bi('命中业务事件', 'Matched Event')}</th>
              <th>{bi('目标日期', 'Due / Target Date')}</th>
              <th>{bi('拟执行动作', 'Planned Action')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={`${it.ruleId}:${it.eventKey}`} data-testid="ops-dry-row">
                <td><b>{it.ruleName}</b></td>
                <td className="small">{it.eventLabel}</td>
                <td className="nowrap mono small">{it.dueDate}</td>
                <td className="small">
                  <div><b>{it.plannedTitle}</b></div>
                  {it.plannedNote && <div className="muted">{it.plannedNote}</div>}
                </td>
              </tr>
            ))}
            {!items.length && (
              <tr>
                <td colSpan={4} className="muted pad">{bi('当前没有符合条件且未执行过的新业务事件', 'No pending unmatched events right now')}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

function OpsRuleEditor({
  initial,
  onClose,
  onSaved,
}: {
  initial: NewOpsRule;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { bi } = useLocale();
  const [r, setR] = useState<NewOpsRule>(() => ({
    ...initial,
    config: { ...(initial.config ?? {}) },
    action: { offsetDays: 7, remindDays: [3, 1], ...(initial.action ?? {}) },
  }));

  const save = async () => {
    const saved = await attempt(() => api.opsRuleSave(r), bi('联动规则已保存', 'Ops rule saved'));
    if (saved) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={r.id ? bi('编辑业务联动规则', 'Edit Ops Rule') : bi('新建业务联动规则', 'New Ops Rule')}
      onClose={onClose}
      width={680}
      footer={
        <>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={save} data-testid="ops-rule-save">{bi('保存规则', 'Save Rule')}</button>
        </>
      }
    >
      <div className="field-row">
        <label>{bi('规则名称', 'Rule Name')}</label>
        <input
          className="input grow"
          value={r.name}
          onChange={(e) => setR({ ...r, name: e.target.value })}
          placeholder={bi('如：外贸出货 7 天自动催款提醒', 'e.g. Sales shipped payment follow-up')}
          data-testid="ops-rule-name"
        />
        <label className="checkbox">
          <input type="checkbox" checked={r.enabled} onChange={(e) => setR({ ...r, enabled: e.target.checked })} />
          {bi('启用', 'Enabled')}
        </label>
      </div>

      <div className="field-row">
        <label>{bi('业务触发事件', 'Trigger Event')}</label>
        <select
          className="input grow"
          value={r.triggerType}
          onChange={(e) => setR({ ...r, triggerType: e.target.value as OpsTriggerType })}
          data-testid="ops-rule-trigger"
        >
          {(Object.keys(OPS_TRIGGER_LABEL) as OpsTriggerType[]).map((k) => (
            <option key={k} value={k}>{bi(OPS_TRIGGER_LABEL[k].zh, OPS_TRIGGER_LABEL[k].en)}</option>
          ))}
        </select>
      </div>

      <div className="field-row">
        <label>{bi('关键词过滤', 'Keyword Filter')}</label>
        <input
          className="input grow"
          value={r.config?.filterText ?? ''}
          onChange={(e) => setR({ ...r, config: { ...(r.config ?? {}), filterText: e.target.value } })}
          placeholder={bi('可选：仅匹配含该关键词的客户、物料、单号或印章', 'Optional: filter by party, item, order no, or seal')}
        />
      </div>

      <div className="field-row">
        <label>{bi('自动动作', 'Action')}</label>
        <select
          className="input grow"
          value={r.actionType}
          onChange={(e) => setR({ ...r, actionType: e.target.value as OpsActionType })}
          data-testid="ops-rule-action"
        >
          {(Object.keys(OPS_ACTION_LABEL) as OpsActionType[]).map((k) => (
            <option key={k} value={k}>{bi(OPS_ACTION_LABEL[k].zh, OPS_ACTION_LABEL[k].en)}</option>
          ))}
        </select>
        <label className="small">{bi('延迟天数', 'Offset Days')}</label>
        <input
          className="input input-sm"
          type="number"
          min={0}
          max={365}
          style={{ width: 80 }}
          value={r.action?.offsetDays ?? 7}
          onChange={(e) => setR({ ...r, action: { ...(r.action ?? {}), offsetDays: Number(e.target.value) } })}
          data-testid="ops-rule-offset"
        />
      </div>

      {r.actionType === 'create_social_schedule' && (
        <div className="field-row">
          <label>{bi('社媒平台', 'Platform')}</label>
          <select
            className="input"
            value={r.action?.platform ?? 'TikTok'}
            onChange={(e) => setR({ ...r, action: { ...(r.action ?? {}), platform: e.target.value } })}
          >
            {OPS_DEFAULT_PLATFORMS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
      )}

      {r.actionType === 'draft_requisition' && (
        <div className="field-row">
          <label>{bi('请购紧急度', 'Urgency')}</label>
          <select
            className="input"
            value={r.action?.urgency ?? 'normal'}
            onChange={(e) => setR({ ...r, action: { ...(r.action ?? {}), urgency: e.target.value === 'urgent' ? 'urgent' : 'normal' } })}
          >
            <option value="normal">{bi('普通', 'Normal')}</option>
            <option value="urgent">{bi('加急', 'Urgent')}</option>
          </select>
          <label className="small">{bi('申请人', 'Requester')}</label>
          <input
            className="input input-sm grow"
            value={r.action?.requester ?? '行政自动规则'}
            onChange={(e) => setR({ ...r, action: { ...(r.action ?? {}), requester: e.target.value } })}
          />
        </div>
      )}

      {r.actionType !== 'create_social_schedule' && (
        <div className="field-row">
          <label>{bi('标题模板', 'Title Template')}</label>
          <input
            className="input grow"
            value={r.action?.titleTemplate ?? ''}
            onChange={(e) => setR({ ...r, action: { ...(r.action ?? {}), titleTemplate: e.target.value } })}
            placeholder="{party} · {orderNo} / {item} / {seal}"
          />
        </div>
      )}

      <div className="field-row">
        <label>{bi('备注模板', 'Note Template')}</label>
        <input
          className="input grow"
          value={r.action?.noteTemplate ?? ''}
          onChange={(e) => setR({ ...r, action: { ...(r.action ?? {}), noteTemplate: e.target.value } })}
          placeholder={bi('可用变量：{party} {orderNo} {amount} {currency} {item} {qty} {tracking} {seal} {purpose} {date}', 'Tokens: {party} {orderNo} {amount} {currency} {item} {qty} {tracking} {seal} {purpose} {date}')}
        />
      </div>
    </Modal>
  );
}
