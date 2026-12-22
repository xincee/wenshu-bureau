import type { SqlValue } from 'sql.js';
import { addDays, isYmd, ymd } from './calendar';
import { deleteRequisition, saveRequisition, type RequisitionUrgency } from './procurement';
import { deletePublish, savePublish } from './publish';
import { addReminder, deleteReminder } from './reminders';
import type { Store } from './store';
import { tradeList } from './trade';

/**
 * Cross-module Ops Event Rules Engine (Ops Triggers).
 * Evaluates live business state transitions across Sales, Sample Logistics, Inventory, and Seal Registry,
 * firing idempotent, undoable downstream actions (reminders, social schedules, draft requisitions).
 */

export type OpsTriggerType = 'trade_shipped' | 'sample_sent' | 'low_stock' | 'seal_used';
export type OpsActionType = 'add_reminder' | 'create_social_schedule' | 'draft_requisition';

export interface OpsRuleConfig {
  filterText?: string;
  sampleStatuses?: string[];
  requireMissingReceipt?: boolean;
  includeOpenReqItems?: boolean;
}

export interface OpsActionConfig {
  offsetDays?: number;
  remindDays?: number[];
  titleTemplate?: string;
  noteTemplate?: string;
  platform?: string;
  requester?: string;
  department?: string;
  urgency?: RequisitionUrgency;
  minQty?: number;
}

export interface NewOpsRule {
  id?: number;
  name: string;
  enabled: boolean;
  triggerType: OpsTriggerType;
  config?: OpsRuleConfig;
  actionType: OpsActionType;
  action?: OpsActionConfig;
}

export interface OpsRule extends NewOpsRule {
  id: number;
  config: OpsRuleConfig;
  action: OpsActionConfig;
  runCount: number;
  lastRunAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export type OpsTargetType = 'reminder' | 'publish' | 'requisition';

export interface OpsRuleRun {
  id: number;
  ruleId: number;
  ruleName: string;
  triggerType: OpsTriggerType;
  eventKey: string;
  targetType: OpsTargetType;
  targetId: string;
  summary: string;
  snapshot: Record<string, unknown>;
  undone: boolean;
  createdAt: number;
}

export interface OpsRuleDryRunItem {
  ruleId: number;
  ruleName: string;
  triggerType: OpsTriggerType;
  actionType: OpsActionType;
  eventKey: string;
  eventLabel: string;
  dueDate: string;
  plannedTitle: string;
  plannedNote: string;
}

export interface OpsRuleRunSummary {
  fired: number;
  skipped: number;
  runs: OpsRuleRun[];
}

export const OPS_RULE_TEMPLATES: NewOpsRule[] = [
  {
    name: '外贸出货自动催款提醒',
    enabled: true,
    triggerType: 'trade_shipped',
    config: {},
    actionType: 'add_reminder',
    action: {
      offsetDays: 7,
      remindDays: [3, 1],
      titleTemplate: '催款跟进：{party} · {orderNo}',
      noteTemplate: '未收尾款 {currency} {amount}（触发日 {date}）',
    },
  },
  {
    name: '寄样发出自动建社媒催片排期',
    enabled: true,
    triggerType: 'sample_sent',
    config: { sampleStatuses: ['shipped', 'delivered', 'awaiting_content'] },
    actionType: 'create_social_schedule',
    action: {
      offsetDays: 7,
      platform: 'TikTok',
      noteTemplate: '达人/客户寄样催片：{party} · {item}（单号 {tracking}）',
    },
  },
  {
    name: '物料低于安全库存自动起草请购单',
    enabled: true,
    triggerType: 'low_stock',
    config: {},
    actionType: 'draft_requisition',
    action: {
      offsetDays: 5,
      requester: '行政自动规则',
      department: '行政',
      urgency: 'normal',
      titleTemplate: '低库存自动补货请购：{item}',
      noteTemplate: '当前可用库存 {qty}，触发自动请购草稿',
    },
  },
  {
    name: '公章用印未传底单自动建归档提醒',
    enabled: true,
    triggerType: 'seal_used',
    config: { requireMissingReceipt: true },
    actionType: 'add_reminder',
    action: {
      offsetDays: 2,
      remindDays: [1],
      titleTemplate: '补传用印底单：{seal} · {party}',
      noteTemplate: '用印事由：{purpose}（用印日 {date}）',
    },
  },
];

const SCHEMA_OPS_RULES = `
CREATE TABLE IF NOT EXISTS ops_rules (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  trigger_type TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  action_type TEXT NOT NULL,
  action_json TEXT NOT NULL DEFAULT '{}',
  run_count INTEGER NOT NULL DEFAULT 0,
  last_run_at INTEGER,
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_ops_rules_trigger ON ops_rules(trigger_type, enabled);
CREATE TABLE IF NOT EXISTS ops_rule_runs (
  id INTEGER PRIMARY KEY,
  rule_id INTEGER NOT NULL,
  rule_name TEXT NOT NULL,
  trigger_type TEXT NOT NULL,
  event_key TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  snapshot_json TEXT NOT NULL DEFAULT '{}',
  undone INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_ops_rule_runs_dedup ON ops_rule_runs(rule_id, event_key) WHERE undone = 0;
CREATE INDEX IF NOT EXISTS ix_ops_rule_runs_at ON ops_rule_runs(created_at DESC);
`;

type Row = Record<string, SqlValue>;

const clean = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

const VALID_TRIGGERS: readonly OpsTriggerType[] = ['trade_shipped', 'sample_sent', 'low_stock', 'seal_used'];
const VALID_ACTIONS: readonly OpsActionType[] = ['add_reminder', 'create_social_schedule', 'draft_requisition'];

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  try {
    const parsed = JSON.parse(String(raw ?? ''));
    return parsed && typeof parsed === 'object' ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function mapRule(r: Row): OpsRule {
  return {
    id: Number(r.id),
    name: String(r.name ?? ''),
    enabled: Number(r.enabled ?? 1) !== 0,
    triggerType: String(r.trigger_type) as OpsTriggerType,
    config: safeJsonParse<OpsRuleConfig>(r.config_json, {}),
    actionType: String(r.action_type) as OpsActionType,
    action: safeJsonParse<OpsActionConfig>(r.action_json, {}),
    runCount: Math.max(0, Number(r.run_count ?? 0)),
    lastRunAt: r.last_run_at === null || r.last_run_at === undefined ? null : Number(r.last_run_at),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  };
}

function mapRun(r: Row): OpsRuleRun {
  return {
    id: Number(r.id),
    ruleId: Number(r.rule_id),
    ruleName: String(r.rule_name ?? ''),
    triggerType: String(r.trigger_type) as OpsTriggerType,
    eventKey: String(r.event_key ?? ''),
    targetType: String(r.target_type) as OpsTargetType,
    targetId: String(r.target_id ?? ''),
    summary: String(r.summary ?? ''),
    snapshot: safeJsonParse<Record<string, unknown>>(r.snapshot_json, {}),
    undone: Number(r.undone ?? 0) !== 0,
    createdAt: Number(r.created_at ?? 0),
  };
}

export function ensureOpsRuleSchema(store: Store): void {
  store.db.exec(SCHEMA_OPS_RULES);
}

export function listOpsRules(store: Store): OpsRule[] {
  ensureOpsRuleSchema(store);
  return store.all<Row>('SELECT * FROM ops_rules ORDER BY id DESC').map(mapRule);
}

export function saveOpsRule(store: Store, input: NewOpsRule): OpsRule {
  ensureOpsRuleSchema(store);
  const name = clean(input.name, 120);
  if (!name) throw new Error('联动规则名称不能为空');
  if (!VALID_TRIGGERS.includes(input.triggerType)) throw new Error('无效的业务触发事件');
  if (!VALID_ACTIONS.includes(input.actionType)) throw new Error('无效的联动动作类型');
  const config: OpsRuleConfig = {
    ...(input.config ?? {}),
    filterText: clean(input.config?.filterText, 120) || undefined,
  };
  const action: OpsActionConfig = {
    ...(input.action ?? {}),
    offsetDays: Math.max(0, Math.min(365, Math.round(Number(input.action?.offsetDays ?? 7)))),
    remindDays: Array.isArray(input.action?.remindDays) && input.action!.remindDays!.length ? input.action!.remindDays : [3, 1],
    titleTemplate: clean(input.action?.titleTemplate, 160) || undefined,
    noteTemplate: clean(input.action?.noteTemplate, 400) || undefined,
    platform: clean(input.action?.platform, 40) || undefined,
    requester: clean(input.action?.requester, 60) || undefined,
    department: clean(input.action?.department, 60) || undefined,
    urgency: input.action?.urgency === 'urgent' ? 'urgent' : 'normal',
  };
  const now = Date.now();
  const enabled = input.enabled === false ? 0 : 1;
  let id = input.id ? Number(input.id) : 0;
  if (id) {
    const exists = store.get<Row>('SELECT id FROM ops_rules WHERE id = ?', [id]);
    if (!exists) throw new Error('联动规则不存在');
    store.run(
      'UPDATE ops_rules SET name=?, enabled=?, trigger_type=?, config_json=?, action_type=?, action_json=?, updated_at=? WHERE id=?',
      [name, enabled, input.triggerType, JSON.stringify(config), input.actionType, JSON.stringify(action), now, id],
    );
  } else {
    store.run(
      'INSERT INTO ops_rules (name, enabled, trigger_type, config_json, action_type, action_json, run_count, last_run_at, created_at, updated_at) VALUES (?,?,?,?,?,?,0,NULL,?,?)',
      [name, enabled, input.triggerType, JSON.stringify(config), input.actionType, JSON.stringify(action), now, now],
    );
    id = store.lastId();
  }
  return mapRule(store.get<Row>('SELECT * FROM ops_rules WHERE id = ?', [id])!);
}

export function setOpsRuleEnabled(store: Store, id: number, enabled: boolean): void {
  ensureOpsRuleSchema(store);
  store.run('UPDATE ops_rules SET enabled = ?, updated_at = ? WHERE id = ?', [enabled ? 1 : 0, Date.now(), id]);
}

export function deleteOpsRule(store: Store, id: number): void {
  ensureOpsRuleSchema(store);
  store.run('DELETE FROM ops_rules WHERE id = ?', [id]);
}

export function listOpsRuleRuns(store: Store, limit = 100): OpsRuleRun[] {
  ensureOpsRuleSchema(store);
  const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));
  return store.all<Row>('SELECT * FROM ops_rule_runs ORDER BY id DESC LIMIT ?', [safeLimit]).map(mapRun);
}

interface TriggerCandidate {
  eventKey: string;
  eventLabel: string;
  baseDate: string;
  fileId: number | null;
  tokens: Record<string, string>;
  itemMeta?: {
    adminItemId: number;
    name: string;
    spec: string;
    category: string;
    unit: string;
    reorderQty: number;
  };
}

function renderTemplate(tpl: string | undefined, fallback: string, tokens: Record<string, string>): string {
  const source = tpl && tpl.trim() ? tpl : fallback;
  return source.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => tokens[k] ?? '');
}

function collectCandidates(store: Store, rule: OpsRule, today: string): TriggerCandidate[] {
  const filter = clean(rule.config.filterText, 120).toLowerCase();
  const matchesFilter = (...parts: string[]) => !filter || parts.some((p) => p.toLowerCase().includes(filter));

  if (rule.triggerType === 'trade_shipped') {
    const out: TriggerCandidate[] = [];
    for (const o of tradeList(store)) {
      if (o.kind !== '销售' || o.balance <= 0) continue;
      const shippedAt = clean(o.sale?.shippedAt, 32);
      const isShipped = o.delivery === '已出货' || Boolean(shippedAt);
      if (!isShipped) continue;
      if (!matchesFilter(o.party, o.number, o.products)) continue;
      const shipDate = shippedAt && isYmd(shippedAt.slice(0, 10)) ? shippedAt.slice(0, 10) : (isYmd(o.date) ? o.date : today);
      const eventKey = `trade_shipped:${o.id}:${shippedAt || o.date}`;
      const balStr = (o.balance / 100).toFixed(2);
      out.push({
        eventKey,
        eventLabel: `${o.party} · ${o.number} (${o.currency} ${balStr})`,
        baseDate: shipDate,
        fileId: null,
        tokens: {
          party: o.party,
          orderNo: o.number,
          amount: balStr,
          currency: o.currency,
          item: o.products,
          qty: o.sale?.quantity || '',
          tracking: o.sale?.tracking || '',
          seal: '',
          purpose: '出货回款',
          date: shipDate,
        },
      });
    }
    return out;
  }

  if (rule.triggerType === 'sample_sent') {
    const allowedStatuses = new Set(
      rule.config.sampleStatuses?.length ? rule.config.sampleStatuses : ['shipped', 'delivered', 'awaiting_content'],
    );
    const rows = store.all<Row>(
      `SELECT l.id, l.qty, l.person, l.purpose, l.counterparty, l.tracking_no, l.sample_status, l.follow_up_date, l.file_id, l.created_at,
              i.name AS item_name
       FROM admin_logs l
       JOIN admin_items i ON i.id = l.item_id
       WHERE l.action = 'checkout' AND trim(COALESCE(l.sample_status, '')) <> ''
       ORDER BY l.id ASC`,
    );
    const out: TriggerCandidate[] = [];
    for (const r of rows) {
      const status = String(r.sample_status ?? '').trim();
      if (!allowedStatuses.has(status)) continue;
      const party = clean(r.counterparty) || clean(r.person) || '外部客户/达人';
      const item = clean(r.item_name);
      const tracking = clean(r.tracking_no);
      if (!matchesFilter(party, item, tracking, clean(r.purpose))) continue;
      const createdDate = Number(r.created_at ?? 0) > 0 ? ymd(Number(r.created_at)) : today;
      const baseDate = isYmd(String(r.follow_up_date ?? '')) ? String(r.follow_up_date) : createdDate;
      out.push({
        eventKey: `sample_sent:${r.id}:${status}`,
        eventLabel: `${party} · ${item}${tracking ? ` (${tracking})` : ''}`,
        baseDate,
        fileId: r.file_id === null || r.file_id === undefined ? null : Number(r.file_id),
        tokens: {
          party,
          orderNo: '',
          amount: '',
          currency: '',
          item,
          qty: String(r.qty ?? 1),
          tracking: tracking || '暂无单号',
          seal: '',
          purpose: clean(r.purpose) || '寄样',
          date: baseDate,
        },
      });
    }
    return out;
  }

  if (rule.triggerType === 'low_stock') {
    const openItemIds = new Set<number>();
    if (!rule.config.includeOpenReqItems) {
      const hasReq = store.get<Row>("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'admin_requisitions'");
      const hasReqItems = store.get<Row>("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'admin_req_items'");
      if (hasReq && hasReqItems) {
        for (const r of store.all<Row>(
          `SELECT DISTINCT ri.admin_item_id
           FROM admin_req_items ri
           JOIN admin_requisitions req ON req.id = ri.req_id
           WHERE req.status IN ('draft', 'quoting', 'approved', 'ordered') AND ri.admin_item_id IS NOT NULL`,
        )) {
          openItemIds.add(Number(r.admin_item_id));
        }
      }
    }
    const items = store.all<Row>(
      "SELECT id, code, name, category, spec, unit, available_qty, min_stock, file_id FROM admin_items WHERE status <> 'retired' AND min_stock > 0 AND available_qty <= min_stock ORDER BY id ASC",
    );
    const out: TriggerCandidate[] = [];
    const ym = today.slice(0, 7);
    for (const it of items) {
      const itemId = Number(it.id);
      if (openItemIds.has(itemId)) continue;
      const name = clean(it.name);
      if (!matchesFilter(name, clean(it.code), clean(it.category))) continue;
      const avail = Math.max(0, Number(it.available_qty ?? 0));
      const minStock = Math.max(1, Number(it.min_stock ?? 1));
      const reorderQty = Math.max(1, minStock * 2 - avail, Number(rule.action.minQty ?? 1));
      out.push({
        eventKey: `low_stock:${itemId}:${ym}`,
        eventLabel: `${name} (${avail}/${minStock}${clean(it.unit) || '件'})`,
        baseDate: today,
        fileId: it.file_id === null || it.file_id === undefined ? null : Number(it.file_id),
        tokens: {
          party: '',
          orderNo: clean(it.code),
          amount: '',
          currency: '',
          item: name,
          qty: String(avail),
          tracking: '',
          seal: '',
          purpose: '低库存补货',
          date: today,
        },
        itemMeta: {
          adminItemId: itemId,
          name,
          spec: clean(it.spec),
          category: clean(it.category) || '办公耗材',
          unit: clean(it.unit) || '件',
          reorderQty,
        },
      });
    }
    return out;
  }

  // seal_used
  const requireMissingReceipt = rule.config.requireMissingReceipt !== false;
  const sealRows = store.all<Row>(
    `SELECT l.id, l.person, l.purpose, l.counterparty, l.file_id, l.created_at, i.name AS seal_name
     FROM admin_logs l
     JOIN admin_items i ON i.id = l.item_id
     WHERE l.action = 'seal'
     ORDER BY l.id ASC`,
  );
  const out: TriggerCandidate[] = [];
  for (const r of sealRows) {
    if (requireMissingReceipt && r.file_id !== null && r.file_id !== undefined) continue;
    const sealName = clean(r.seal_name);
    const party = clean(r.counterparty) || clean(r.person) || '用印经办';
    const purpose = clean(r.purpose) || '用印留档';
    if (!matchesFilter(sealName, party, purpose)) continue;
    const stampDate = Number(r.created_at ?? 0) > 0 ? ymd(Number(r.created_at)) : today;
    out.push({
      eventKey: `seal_used:${r.id}`,
      eventLabel: `${sealName} · ${party}`,
      baseDate: stampDate,
      fileId: null,
      tokens: {
        party,
        orderNo: '',
        amount: '',
        currency: '',
        item: sealName,
        qty: '1',
        tracking: '',
        seal: sealName,
        purpose,
        date: stampDate,
      },
    });
  }
  return out;
}

function buildPlan(rule: OpsRule, cand: TriggerCandidate): { dueDate: string; plannedTitle: string; plannedNote: string } {
  const offset = Math.max(0, Math.round(Number(rule.action.offsetDays ?? 7)));
  const dueDate = addDays(cand.baseDate, offset);
  if (rule.actionType === 'add_reminder') {
    const defTitle =
      rule.triggerType === 'seal_used'
        ? '补传用印底单：{seal} · {party}'
        : rule.triggerType === 'trade_shipped'
          ? '催款跟进：{party} · {orderNo}'
          : '业务跟进：{party} · {item}';
    const defNote =
      rule.triggerType === 'seal_used'
        ? '用印事由：{purpose}（用印日 {date}）'
        : '未收尾款 {currency} {amount}';
    return {
      dueDate,
      plannedTitle: renderTemplate(rule.action.titleTemplate, defTitle, cand.tokens),
      plannedNote: renderTemplate(rule.action.noteTemplate, defNote, cand.tokens),
    };
  }
  if (rule.actionType === 'create_social_schedule') {
    const platform = clean(rule.action.platform, 40) || 'TikTok';
    const note = renderTemplate(rule.action.noteTemplate, '社媒催片排期：{party} · {item}（{tracking}）', cand.tokens);
    return {
      dueDate,
      plannedTitle: `[${platform}] ${cand.tokens.party || cand.tokens.item || '社媒排期'}`,
      plannedNote: note,
    };
  }
  const qty = cand.itemMeta?.reorderQty ?? 1;
  const title = renderTemplate(rule.action.titleTemplate, '低库存自动补货请购：{item}', cand.tokens);
  const note = renderTemplate(rule.action.noteTemplate, `当前库存 {qty}，建议请购 ${qty} ${cand.itemMeta?.unit || '件'}`, cand.tokens);
  return {
    dueDate,
    plannedTitle: `${title} (${qty}${cand.itemMeta?.unit || '件'})`,
    plannedNote: note,
  };
}

function getActiveEventKeys(store: Store, ruleId: number): Set<string> {
  const rows = store.all<{ event_key: string }>('SELECT event_key FROM ops_rule_runs WHERE rule_id = ? AND undone = 0', [ruleId]);
  return new Set(rows.map((r) => String(r.event_key)));
}

function selectTargetRules(store: Store, opts?: { ruleId?: number; triggerTypes?: OpsTriggerType[] }): OpsRule[] {
  let rules = listOpsRules(store).filter((r) => r.enabled);
  if (opts?.ruleId !== undefined) rules = rules.filter((r) => r.id === opts.ruleId);
  if (opts?.triggerTypes?.length) {
    const set = new Set(opts.triggerTypes);
    rules = rules.filter((r) => set.has(r.triggerType));
  }
  return rules;
}

export function dryRunOpsRules(
  store: Store,
  opts: { ruleId?: number; triggerTypes?: OpsTriggerType[]; today?: string } = {},
): OpsRuleDryRunItem[] {
  ensureOpsRuleSchema(store);
  const today = opts.today && isYmd(opts.today) ? opts.today : ymd();
  const rules = selectTargetRules(store, opts);
  const out: OpsRuleDryRunItem[] = [];
  for (const rule of rules) {
    const seen = getActiveEventKeys(store, rule.id);
    for (const cand of collectCandidates(store, rule, today)) {
      if (seen.has(cand.eventKey)) continue;
      const plan = buildPlan(rule, cand);
      out.push({
        ruleId: rule.id,
        ruleName: rule.name,
        triggerType: rule.triggerType,
        actionType: rule.actionType,
        eventKey: cand.eventKey,
        eventLabel: cand.eventLabel,
        dueDate: plan.dueDate,
        plannedTitle: plan.plannedTitle,
        plannedNote: plan.plannedNote,
      });
    }
  }
  return out;
}

export function runOpsRules(
  store: Store,
  opts: { ruleId?: number; triggerTypes?: OpsTriggerType[]; today?: string } = {},
): OpsRuleRunSummary {
  ensureOpsRuleSchema(store);
  const today = opts.today && isYmd(opts.today) ? opts.today : ymd();
  const rules = selectTargetRules(store, opts);
  const createdRuns: OpsRuleRun[] = [];
  let fired = 0;
  let skipped = 0;

  for (const rule of rules) {
    const seen = getActiveEventKeys(store, rule.id);
    const candidates = collectCandidates(store, rule, today);
    let ruleFired = 0;

    for (const cand of candidates) {
      if (seen.has(cand.eventKey)) {
        skipped += 1;
        continue;
      }
      const plan = buildPlan(rule, cand);
      let targetType: OpsTargetType;
      let targetId: string;
      let summary: string;

      if (rule.actionType === 'add_reminder') {
        const remindDays = rule.action.remindDays?.length ? rule.action.remindDays : [3, 1];
        const remId = addReminder(store, {
          fileId: cand.fileId,
          title: plan.plannedTitle,
          dueDate: plan.dueDate,
          remindDays,
          note: plan.plannedNote,
          source: 'ops-rule',
        });
        targetType = 'reminder';
        targetId = String(remId);
        summary = `已建提醒：${plan.plannedTitle}（到期 ${plan.dueDate}）`;
      } else if (rule.actionType === 'create_social_schedule') {
        const platform = clean(rule.action.platform, 40) || 'TikTok';
        const pub = savePublish(store, {
          fileId: cand.fileId,
          platform,
          status: '待剪',
          date: plan.dueDate,
          note: plan.plannedNote,
        });
        targetType = 'publish';
        targetId = String(pub.id);
        summary = `已建社媒排期：[${platform}] ${plan.dueDate} · ${plan.plannedNote.slice(0, 60)}`;
      } else {
        const item = cand.itemMeta;
        const reqTitle = renderTemplate(rule.action.titleTemplate, '低库存自动补货请购：{item}', cand.tokens);
        const req = saveRequisition(store, {
          title: reqTitle,
          requester: clean(rule.action.requester, 60) || '行政自动规则',
          department: clean(rule.action.department, 60) || '行政',
          urgency: rule.action.urgency === 'urgent' ? 'urgent' : 'normal',
          neededDate: plan.dueDate,
          status: 'draft',
          note: plan.plannedNote,
          items: item
            ? [
                {
                  adminItemId: item.adminItemId,
                  name: item.name,
                  spec: item.spec,
                  category: item.category,
                  unit: item.unit,
                  qty: item.reorderQty,
                },
              ]
            : [
                {
                  name: cand.tokens.item || '行政补货物料',
                  qty: Math.max(1, Number(rule.action.minQty ?? 1)),
                },
              ],
        });
        targetType = 'requisition';
        targetId = String(req.id);
        summary = `已起草请购单 ${req.code}：${reqTitle}`;
      }

      const now = Date.now();
      store.run(
        `INSERT INTO ops_rule_runs (rule_id, rule_name, trigger_type, event_key, target_type, target_id, summary, snapshot_json, undone, created_at)
         VALUES (?,?,?,?,?,?,?,?,0,?)`,
        [
          rule.id,
          rule.name,
          rule.triggerType,
          cand.eventKey,
          targetType,
          targetId,
          summary,
          JSON.stringify({ eventLabel: cand.eventLabel, dueDate: plan.dueDate }),
          now,
        ],
      );
      const runId = store.lastId();
      seen.add(cand.eventKey);
      fired += 1;
      ruleFired += 1;
      createdRuns.push(mapRun(store.get<Row>('SELECT * FROM ops_rule_runs WHERE id = ?', [runId])!));
    }

    if (ruleFired > 0) {
      store.run(
        'UPDATE ops_rules SET run_count = run_count + ?, last_run_at = ?, updated_at = ? WHERE id = ?',
        [ruleFired, Date.now(), Date.now(), rule.id],
      );
    }
  }

  return { fired, skipped, runs: createdRuns };
}

export function undoOpsRuleRun(store: Store, runId: number): { undone: boolean; summary: string } {
  ensureOpsRuleSchema(store);
  const row = store.get<Row>('SELECT * FROM ops_rule_runs WHERE id = ?', [runId]);
  if (!row) throw new Error('找不到对应的联动执行记录');
  const run = mapRun(row);
  if (run.undone) {
    return { undone: false, summary: run.summary };
  }

  const numericId = Number.parseInt(run.targetId, 10);
  if (Number.isFinite(numericId) && numericId > 0) {
    if (run.targetType === 'reminder') {
      deleteReminder(store, numericId);
    } else if (run.targetType === 'publish') {
      deletePublish(store, numericId);
    } else if (run.targetType === 'requisition') {
      deleteRequisition(store, numericId);
    }
  }

  store.run('UPDATE ops_rule_runs SET undone = 1 WHERE id = ?', [runId]);
  return { undone: true, summary: run.summary };
}
