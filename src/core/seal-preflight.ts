import fs from 'node:fs';
import path from 'node:path';
import { isValidCnId18, maskSecret } from './privacy-audit';
import type { ContentSearch, Store } from './store';
import { readOrder } from './trade';
import { cents, money, type TradeOrder } from './trade-types';

export type PreflightSeverity = 'error' | 'warn' | 'ok';

export interface PreflightCheck {
  id: string;
  severity: PreflightSeverity;
  title: string;
  detail: string;
}

export interface SealPreflightReport {
  fileId: number;
  fileName: string;
  ok: boolean;
  errors: number;
  warnings: number;
  checks: PreflightCheck[];
}

const PLAIN_EXTS = new Set(['txt', 'md', 'csv', 'json', 'xml', 'html', 'htm', 'log', 'ini', 'cfg']);
const PEM_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g;
const API_KEY_RES = [/\bsk-[A-Za-z0-9_-]{16,}\b/g, /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, /\bAKIA[0-9A-Z]{16}\b/g] as const;
const CN_ID_RE = /(^|[^\d])([1-9]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx])(?=$|[^\d])/g;

function readSafeDocText(store: Store, content: ContentSearch | null, fileId: number, filePath: string, ext: string): string {
  const fromContent = content?.get?.(fileId)?.text ?? '';
  if (fromContent.trim()) return fromContent;
  const cleanExt = ext.toLowerCase().replace(/^\./, '');
  if (PLAIN_EXTS.has(cleanExt) && filePath && fs.existsSync(filePath)) {
    try {
      const st = fs.statSync(filePath);
      if (st.isFile() && st.size > 0 && st.size <= 64 * 1024) {
        return fs.readFileSync(filePath, 'utf8');
      }
    } catch {
      /* ignore */
    }
  }
  return '';
}

function amountVariants(totalCents: number): string[] {
  const formatted = money(totalCents);
  const plain = (totalCents / 100).toFixed(2);
  const out = new Set<string>([formatted, plain, formatted.replace(/\.00$/, ''), plain.replace(/\.00$/, '')]);
  return [...out].filter(Boolean);
}

export function runSealPreflight(
  store: Store,
  content: ContentSearch | null,
  opts: {
    fileId: number;
    orderId?: string;
    counterparty?: string;
    contractKind?: '销售合同' | '采购合同' | '';
  },
): SealPreflightReport {
  const file = store.getFile(Number(opts.fileId));
  if (!file) throw new Error('找不到要预检的文件');
  const checks: PreflightCheck[] = [];
  const text = readSafeDocText(store, content, file.id, file.path, file.ext);
  const trimmed = text.trim();

  // 1. Text extraction coverage check
  if (!trimmed) {
    checks.push({
      id: 'text',
      severity: 'warn',
      title: '未获取到文档文字正文',
      detail: '尚未提取该文件正文（扫描件需先开启文字搜索/OCR，或由人工目视核对后再落章）。',
    });
  } else {
    checks.push({
      id: 'text',
      severity: 'ok',
      title: '已载入文档正文进行预检',
      detail: `共检索 ${trimmed.length} 个字符正文内容。`,
    });
  }

  // 2. Sensitive secret & unmasked CN ID detection (masked previews only)
  const maskedSecrets: string[] = [];
  if (trimmed) {
    for (const m of trimmed.matchAll(PEM_KEY_RE)) maskedSecrets.push(maskSecret(m[0]));
    for (const re of API_KEY_RES) {
      for (const m of trimmed.matchAll(re)) maskedSecrets.push(maskSecret(m[0]));
    }
  }
  if (maskedSecrets.length) {
    checks.push({
      id: 'secrets',
      severity: 'error',
      title: '检测到疑似私钥或 API 密钥明文',
      detail: `请勿将凭据随公章对外发送（已脱敏）：${maskedSecrets.slice(0, 3).join('、')}`,
    });
  } else {
    const idHits: string[] = [];
    if (trimmed) {
      for (const m of trimmed.matchAll(CN_ID_RE)) {
        if (isValidCnId18(m[2])) idHits.push(maskSecret(m[2]));
      }
    }
    if (idHits.length) {
      checks.push({
        id: 'secrets',
        severity: 'warn',
        title: '检测到未脱敏身份证号',
        detail: `文内出现 ${idHits.length} 处有效身份证号（${idHits.slice(0, 3).join('、')}），对外用印前请确认授权或做打码处理。`,
      });
    } else {
      checks.push({
        id: 'secrets',
        severity: 'ok',
        title: '未发现密钥/身份证等高敏泄露风险',
        detail: '文档正文中未扫描出私钥、API Key 或身份证号明文。',
      });
    }
  }

  // 3. Trade order & counterparty consistency check
  if (opts.orderId) {
    let order: TradeOrder | null = null;
    try {
      order = readOrder(store, opts.orderId);
    } catch {
      order = null;
    }
    if (!order) {
      checks.push({
        id: 'order',
        severity: 'warn',
        title: '关联订单不存在',
        detail: `未在台账中找到订单 ${opts.orderId}。`,
      });
    } else if (trimmed) {
      const issues: string[] = [];
      const orderCents = cents(order.amount, true);
      const variants = amountVariants(orderCents);
      if (orderCents > 0 && !variants.some((v) => trimmed.includes(v))) {
        issues.push(`未匹配到订单总额（${order.currency} ${money(orderCents)}）`);
      }
      if (order.currency && !trimmed.toUpperCase().includes(order.currency.toUpperCase()) && !(order.currency === 'CNY' && /[¥￥人民币]/.test(trimmed))) {
        issues.push(`未见订单币种标识（${order.currency}）`);
      }
      if (order.party && !trimmed.includes(order.party)) {
        issues.push(`未见往来方「${order.party}」`);
      }
      const hasOrderNo = !order.number || trimmed.includes(order.number);
      if (issues.length) {
        checks.push({
          id: 'order',
          severity: 'error',
          title: `与订单 ${order.number || order.id} 台账不一致`,
          detail: issues.join('；'),
        });
      } else if (!hasOrderNo) {
        checks.push({
          id: 'order',
          severity: 'warn',
          title: `金额与对方一致，但正文中未写订单号 ${order.number}`,
          detail: `对方「${order.party}」与总额 ${order.currency} ${money(orderCents)} 已核对一致。`,
        });
      } else {
        checks.push({
          id: 'order',
          severity: 'ok',
          title: `已核对订单 ${order.number}（金额/币种/对方一致）`,
          detail: `往来方「${order.party}」，金额 ${order.currency} ${money(orderCents)}。`,
        });
      }
    }
  } else if (opts.counterparty?.trim() && trimmed) {
    const cp = opts.counterparty.trim();
    checks.push(
      trimmed.includes(cp)
        ? { id: 'counterparty', severity: 'ok', title: `对方单位「${cp}」核对一致`, detail: '正文包含已填的对方单位名称。' }
        : { id: 'counterparty', severity: 'warn', title: `正文中未找到对方单位「${cp}」`, detail: '请确认未填错对方单位或盖错文档版本。' },
    );
  }

  // 4. Essential contract clause check
  const looksContract =
    Boolean(opts.contractKind) || /(合同|协议|contract|agreement)/i.test(path.basename(file.name));
  if (looksContract && trimmed) {
    const requiredGroups: { label: string; re: RegExp }[] = [
      { label: '金额/价款条款', re: /(金额|总价|单价|货款|price|amount|total)/i },
      { label: '交货/交付期限', re: /(交货|交付|发货|交期|delivery|shipment|ship)/i },
      { label: '付款/结算方式', re: /(付款|结算|预付|尾款|payment|t\/t|l\/c)/i },
      { label: '违约/争议解决', re: /(违约|赔偿|争议|仲裁|管辖|breach|dispute|arbitration|liability)/i },
    ];
    const missing = requiredGroups.filter((g) => !g.re.test(trimmed)).map((g) => g.label);
    if (missing.length) {
      checks.push({
        id: 'clauses',
        severity: 'warn',
        title: '合同必备要素提醒',
        detail: `正文中未检索到以下常见条款：${missing.join('、')}。`,
      });
    } else {
      checks.push({
        id: 'clauses',
        severity: 'ok',
        title: '合同关键条款完整',
        detail: '已包含金额、交付、付款及违约/争议处理要素。',
      });
    }
  }

  const errors = checks.filter((c) => c.severity === 'error').length;
  const warnings = checks.filter((c) => c.severity === 'warn').length;
  return {
    fileId: file.id,
    fileName: file.name,
    ok: errors === 0 && warnings === 0,
    errors,
    warnings,
    checks,
  };
}
