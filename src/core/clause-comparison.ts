import { foldForSearch } from './ocrtext';

type TermKey = 'freight' | 'price' | 'delivery' | 'deposit' | 'balance' | 'quality' | 'quantity' | 'warranty' | 'validity' | 'returns' | 'cancel' | 'policy';
interface Term {
  key: TermKey;
  value: string | number;
  unit: string;
  basis?: string;
  bound?: 'min' | 'max' | 'approx';
}

export interface ClauseDocument {
  name: string;
  text: string;
}

const LABELS: Record<TermKey, string> = {
  freight: '运费承担', price: '单价', delivery: '交期', deposit: '订金比例', balance: '尾款时点',
  quality: '合格率', quantity: '订货数量', warranty: '保修期限', validity: '报价有效期', returns: '退货条款', cancel: '取消条款', policy: '约定',
};
const traditional = '運費價稅單訂貨驗質檢應稱賣買別號標報廠過時內僅爲為項預餘結須簽發關條還廢樣銷擔許約總額繳';
const simplified  = '运费价税单订货验质检应称卖买别号标报厂过时内仅为为项预余结须签发关条还废样销担许约总额缴';
const spelling = new Map([...traditional].map((char, i) => [char, simplified[i]]));
const normalize = (s: string) => foldForSearch(s).normalize('NFKC').toLowerCase().replace(/[\u4e00-\u9fff]/g, (c) => spelling.get(c) ?? c);
const orderIds = (s: string) => unique((s.match(/(?:订单号|合同号|订单编号|合同编号|purchase order|contract no\.?)\s*[:#]?\s*[a-z0-9-]{3,30}|\bpo[-_]\d[\w-]*/gi) ?? [])
  .map((match) => match.replace(/^(?:订单号|合同号|订单编号|合同编号|purchase order|contract no\.?)\s*[:#]?\s*/i, '')));
const inspectionIds = (s: string) => unique([...s.matchAll(/(?:报告编号|检测编号|质检编号|检验编号|inspection (?:id|no\.?))\s*[:#]?\s*([a-z0-9-]{3,30})/gi)]
  .map((match) => match[1]));
const unique = (values: string[]) => [...new Set(values.filter(Boolean))];
function skuIds(s: string) {
  const references = new Set([...orderIds(s), ...inspectionIds(s)]);
  return unique((s.match(/\b[a-z]{1,8}-?\d[\da-z]*(?:[-_][\da-z]+)*\b/g) ?? [])
    .filter((id) => !references.has(id) && !/^po(?:[-_]|\d)|^v\d+$/.test(id)));
}
const partyName = (name: string) => name.trim().replace(/[,(（].*$/, '')
  .replace(/(?:有限责任公司|股份有限公司|有限公司|供货商|供应商|采购|公司的|公司|\s+co\.?\s*ltd\.?)$/i, '').trim();
const nonParty = /^(?:本次|本项目|本公司|首次|第一批|公司|国内|供应商|项目|采购|车轮|轮毂|销售|产品|设备|订单|报价|售后|最新|旧版|正式|最终|测试|同一事[项件]|r?\d+)(?:\s|$)/;
const sections = (value: string) => value.split(/[\r\n。！？；;]+/).filter(Boolean);

export function scopeOf(document: ClauseDocument) {
  const lines = document.text.trim().split(/\r?\n/).slice(0, 12).map(normalize);
  const header = lines.join('\n');
  const sellers = lines.flatMap((line) => {
    const declared = /(?:^|[;，,])\s*(?:供应商(?:名称)?|供方|供货方|卖方|乙方|supplier|vendor|seller)\s*:\s*([^;，,|\t]{2,70})/.exec(line);
    return declared ? [partyName(declared[1])] : [];
  });
  if (!sellers.length) {
    const headings = [...lines.slice(0, 3), normalize(document.name).replace(/^\s*\d+[-_. ]+/g, '').replace(/\.[a-z0-9]+$/i, '')];
    for (const line of headings) {
      const title = line.replace(/^subject:\s*/i, '').replace(/\b[a-z]{1,8}-?\d[\da-z]*(?:[-_][\da-z]+)*\b/g, ' ').trim();
      const match = /^([\p{L}\p{N}· .&()]{2,50}?)\s*(?:供应商|采购)?\s*(?:报价单|报价|合同草稿|合同|质检报告|检验报告|质检|售后承诺|售后|交期复核|交期确认|采购邮件|采购单|quotation|quote|contract)\s*(?:草稿|确认|单|文件)?$/u.exec(title);
      const name = match && partyName(match[1]);
      if (name && !nonParty.test(name) && !/^from:|^date:/.test(line)) { sellers.push(name); break; }
    }
  }
  const declared = unique(sellers.filter((seller) => seller && !nonParty.test(seller)));
  return {
    sellers: declared, orders: orderIds(header), skus: skuIds(header),
    revision: /(?:替代|取代|覆盖|撤销|作废)(?:先前|上一版|原有|原|此前|旧)(?:的)?(?:报价|合同|协议|条款)|以(?:本|此|最新)(?:版|报价|合同|修订)(?:为准)|supersedes (?:the )?(?:previous|prior|original)/.test(header),
    requirement: /(?:到货需求|采购需求|采购要求|request for quotation|\brfq\b)/.test(lines[0] ?? ''),
    inspectionDate: /质检|检验报告|复检|抽检|检验合格率|inspection report/.test(header)
      ? header.match(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}/)?.[0] : undefined,
    reinspection: /复检|复查|复测|re-?inspection|retest/.test(header),
    inspectionIds: inspectionIds(header),
    incoterms: tradeTerms(header),
  };
}

type Scope = ReturnType<typeof scopeOf>;
type Match = { shared: boolean; sameInspection?: boolean; separate?: 'subject' | 'order' | 'product' | 'condition' | 'revision' };
const overlaps = (a: string[], b: string[]) => a.some((value) => b.includes(value));
function localValues(local: string[], fromHeading: string[]) { return local.length ? local : fromHeading; }
const conditionIds = (s: string) => unique(s.match(/第[一二三四五六七八九十\d]+批|(?<!\d)(?:[1-9]|1[0-2])月(?:份|内|订单|交付|生产)|(?:批次号|批次编号|批号)\s*[:#]?\s*[a-z0-9-]{2,12}|(?:batch|lot)\s+[a-z0-9-]{1,12}/g) ?? []);
const tradeTerms = (s: string) => unique(s.match(/\b(?:exw|fca|cpt|cip|dap|dpu|ddp|fas|fob|cfr|cif)\b/g) ?? []);

function compareScope(a: Scope, b: Scope, s: string, t: string): Match {
  const orderA = localValues(orderIds(s), a.orders), orderB = localValues(orderIds(t), b.orders);
  if (orderA.length && orderB.length && !overlaps(orderA, orderB)) return { shared: false, separate: 'order' };
  const productA = localValues(skuIds(s), a.skus), productB = localValues(skuIds(t), b.skus);
  if (productA.length && productB.length && !overlaps(productA, productB)) return { shared: false, separate: 'product' };
  const partyPool = unique([...a.sellers, ...b.sellers]);
  const names = (scope: Scope, quote: string) => {
    const mentioned = partyPool.filter((value) => quote.includes(value));
    return mentioned.length ? mentioned : scope.sellers;
  };
  const partiesA = names(a, s), partiesB = names(b, t);
  const sharedOrder = orderA.length === 1 && orderB.length === 1 && orderA[0] === orderB[0];
  if (partiesA.length && partiesB.length && !overlaps(partiesA, partiesB)) return { shared: false, separate: 'subject' };
  const batchA = conditionIds(s), batchB = conditionIds(t);
  if (batchA.length && batchB.length && !overlaps(batchA, batchB)) return { shared: false, separate: 'condition' };
  const modeA = localValues(tradeTerms(s), a.incoterms), modeB = localValues(tradeTerms(t), b.incoterms);
  if (modeA.length && modeB.length && !overlaps(modeA, modeB)) return { shared: false, separate: 'condition' };
  if (a.requirement !== b.requirement) {
    return { shared: false, separate: 'condition' };
  }
  const sameSeller = partiesA.length === 1 && partiesB.length === 1 && partiesA[0] === partiesB[0];
  const shared = sharedOrder || sameSeller && productA.length === 1 && productB.length === 1 && productA[0] === productB[0];
  if (a.revision !== b.revision && shared) return { shared, separate: 'revision' };
  const sameInspection = a.reinspection === b.reinspection &&
    (overlaps(a.inspectionIds, b.inspectionIds) || !!a.inspectionDate && a.inspectionDate === b.inspectionDate && overlaps(batchA, batchB));
  return { shared, sameInspection };
}

const numeric = '(\\d+(?:,\\d{3})*(?:\\.\\d+)?)';
const money = '(美元|人民币|欧元|元|cny|rmb|usd|eur)';
const duration = '(工作日|自然日|个月|月|天|日|周|年|business days?|calendar days?|days?|weeks?|months?|years?)';
const freight = '运费|运输费用|freight(?: charges?)?|shipping (?:fee|cost)s?';
const payers = '买方|买家|采购方|甲方|客户|buyer|customer';
const vendors = '卖方|供方|供应商|卖家|乙方|seller|supplier';
const affirmative = '(?:(?!不|无须|无需|免于|not\\b|never\\b)[^,，])';
const payer = (party: string) => new RegExp(
  `(?:${freight})[^,，]{0,10}(?:${party})${affirmative}{0,9}(?:支付|承担|另付|paid|borne)|` +
  `(?:${party})${affirmative}{0,9}(?:支付|承担|另付|pay|bear)[^,，]{0,6}(?:${freight})`,
);
const buyerPays = payer(payers), sellerPays = payer(vendors);
const excluded = new RegExp(`(?:不含|未含|未包含|不包含)(?:${freight})|(?:${freight})[^,，]{0,5}(?:另计|另收|另付|自理|单独收取)|(?:${freight}).{0,14}(?:not included|excluded)|(?:excludes?|excluding)[^,]{0,8}(?:${freight})`);
const included = new RegExp(`(?:含|包含|包括)(?:${freight})|(?:${freight})(?:已|均|已全部)?(?:含在|包含在|计入|包含|计入到)|(?:${freight}).{0,14}included|includ(?:es|ing)[^,]{0,8}(?:${freight})`);

function timingBasis(s: string) {
  return /(?:收到|收取|付|支付)?(?:订金|定金|预付款)\s*(?:后|到账)|after (?:receiving (?:the )?)?(?:the )?deposit/.test(s) ? 'deposit'
    : /(?:合同)?(?:签订|签署|签约|生效)\s*后|after (?:contract signing|signing)/.test(s) ? 'contract'
      : /下单后|订单确认后|after (?:order|po) confirmation/.test(s) ? 'order'
        : /发货后|after shipment/.test(s) ? 'shipment' : undefined;
}

function boundOf(s: string): Term['bound'] {
  if (/预计|大约|约为|暂估|大概|目标|estimated|approximately/.test(s)) return 'approx';
  if (/至少|最低|不少于|不低于|不小于|at least|minimum/.test(s)) return 'min';
  if (/至多|最多|最高|以内|之内|(?:天|日|周|个月)内|内$|不超过|不晚于|\bup to\b|within|at most|maximum/.test(s)) return 'max';
}

function unitOf(unit: string) {
  return unit.replace(/^(人民币|元|rmb)$/i, 'cny').replace(/^美元$/i, 'usd').replace(/^欧元$/i, 'eur')
    .replace(/^(天|日|自然日|calendar days?|days?)$/i, 'day').replace(/^(工作日|business days?)$/i, 'business-day')
    .replace(/^(月|个月|months?)$/i, 'month').replace(/^(周|weeks?)$/i, 'week').replace(/^(年|years?)$/i, 'year')
    .replace(/^(件|只|pcs|pieces)$/i, 'piece');
}

const POLICY = [
  { type: 'permission', yes: ['允许', '可以'], no: ['不允许', '不得', '禁止', '不可以'] },
  { type: 'obligation', yes: ['必须', '须要', '要求'], no: ['无须', '无需', '不必', '不要求'] },
];
const MODAL = new RegExp(POLICY.flatMap(({ yes, no }) => [...yes, ...no]).sort((a, b) => b.length - a.length).join('|'), 'g');

function explicitPolicy(sentence: string): Term | undefined {
  const matches = [...sentence.matchAll(MODAL)];
  if (matches.length !== 1 || /如需|若|除非|前提|或|但是|但|例外/.test(sentence)) return;
  const match = matches[0];
  const [word] = match;
  const rule = POLICY.find(({ yes, no }) => yes.includes(word) || no.includes(word))!;
  const predicate = sentence.replace(word, '').replace(/[\s,.!?，。！？：:]/g, '');
  if (predicate.length < 6) return;
  return { key: 'policy', unit: '', value: rule.yes.includes(word) ? 'yes' : 'no', basis: `${rule.type}:${predicate}` };
}

export function termValues(value: string): Term[] {
  const results: Term[] = [];
  for (const phrase of sections(normalize(value))) {
    const s = phrase.trim();
    const numericTerm = (key: TermKey, match: RegExpExecArray | null, unit?: string, basis?: string) => {
      if (match) results.push({ key, value: Number(match[1].replaceAll(',', '')), unit: unit ?? unitOf(match[2]), basis,
        bound: boundOf(match[0]) ?? (key === 'delivery' ? boundOf(s) : undefined) });
    };
    const buyer = buyerPays.test(s), seller = sellerPays.test(s);
    const freightValue = buyer && seller ? '' : buyer ? 'buyer' : seller ? 'seller' : excluded.test(s) ? 'separate' : included.test(s) ? 'included' : '';
    if (freightValue) {
      results.push({ key: 'freight', value: freightValue, unit: '' });
    }
    const priceBasis = /不含税|未税|税前|excluding (?:vat|tax)/.test(s) ? 'ex-tax'
      : /含税|含增值税|including (?:vat|tax)/.test(s) ? 'with-tax' : undefined;
    const price = new RegExp(`(?:单价|每(?:件|套|只)价格|unit price)[^\\d\\r\\n，,]{0,22}${numeric}\\s*${money}(?:\\s*(?:[/／每]|per )\\s*(件|只|套|pcs|pieces))?`).exec(s);
    if (price) numericTerm('price', price, `${unitOf(price[2])}/${unitOf(price[3] ?? '件')}`,
      `${priceBasis ?? ''}/${freightValue === 'buyer' || freightValue === 'separate' ? 'ex-freight' : freightValue === 'included' ? 'with-freight' : ''}`);
    if (/交货|交期|到货|交付|lead time|deliver(?:y|ed)/.test(s)) {
      const times = [...s.matchAll(new RegExp(`${numeric}\\s*${duration}`, 'g'))];
      if (times.length === 1 && !/\d\s*(?:-|~|–|—|至|到)\s*\d+\s*(?:天|日|周|个月|days?)/i.test(s)) {
        numericTerm('delivery', times[0], undefined, timingBasis(s));
      }
    }
    numericTerm('deposit', new RegExp(`(?:订金|定金|预付款|预付|deposit)[^\\d，,]{0,15}${numeric}\\s*%`).exec(s), '%');
    numericTerm('quality', new RegExp(`(?:(?:最低|至少|不少于|目标)?\\s*(?:检验)?合格率|pass rate|acceptance rate)[^\\d，,]{0,15}${numeric}\\s*%`).exec(s), '%');
    numericTerm('quantity', new RegExp(`(?:订货数量|订单数量|采购数量|需求数量|第[一二三四五六七八九十\\d]+批数量|order quantity)[^\\d，,]{0,18}${numeric}\\s*(件|只|套|pcs|pieces)`).exec(s));
    numericTerm('warranty', new RegExp(`(?:保修|质保|warranty)[^\\d，,]{0,20}${numeric}\\s*${duration}`).exec(s));
    const validity = /(?:报价|quotation)[^。；]{0,20}(?:有效期|有效至|valid (?:through|until))[^\d]{0,10}(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(s);
    if (validity) results.push({ key: 'validity', value: `${validity[1]}-${validity[2].padStart(2, '0')}-${validity[3].padStart(2, '0')}`, unit: '' });
    const balance = /余款|尾款|结清|final payment|balance/.test(s);
    if (balance && /发货前|装运前|before shipment/.test(s)) results.push({ key: 'balance', unit: '', value: 'before-shipment' });
    if (balance && /验收后|收货后|到货后|after (?:delivery|acceptance|receipt)/.test(s)) results.push({ key: 'balance', unit: '', value: 'after-delivery' });
    for (const [key, words] of [['returns', '退货|returns?'], ['cancel', '取消|撤销|cancel(?:lation)?']] as const) {
      const negative = new RegExp(`(?:不(?:可|能|得|允许)|禁止|拒绝)\\s*(?:${words})|(?:no|prohibit(?:ed)?)\\s+(?:${words})`);
      const positive = new RegExp(`(?:可(?:以)?|允许|接受)\\s*(?:${words})|(?:${words})\\s+(?:allowed|accepted)`);
      if (negative.test(s) || positive.test(s)) results.push({ key, unit: '', value: negative.test(s) ? 'prohibited' : 'allowed' });
    }
    const policy = explicitPolicy(s);
    if (policy) results.push(policy);
  }
  return results;
}

type DifferenceReason = NonNullable<Match['separate']> | 'basis' | 'bound' | 'scope';
export type ClauseComparison =
  | { kind: 'conflict'; key: TermKey; label: string; summary: string }
  | { kind: 'difference'; key: TermKey; label: string; summary: string; reason: DifferenceReason }
  | { kind: 'compatible' }
  | { kind: 'unrelated' };

const REASONS: Record<DifferenceReason, string> = {
  subject: '供应商不同', order: '订单或合同不同', product: '型号不同', condition: '适用批次或条件不同',
  revision: '原文说明新版替代旧版', basis: '计价、计时或单位口径不同', bound: '其中一条为限制或估算，适用范围尚需核对',
  scope: '原文尚未证明是同一订单或同一供应商的相同型号',
};

function compatibleTerms(a: Term, b: Term) {
  if (a.value === b.value && a.unit === b.unit) return true;
  if (a.key !== 'freight') return false;
  return [a.value, b.value].every((value) => value === 'buyer' || value === 'separate') ||
    [a.value, b.value].every((value) => value === 'seller' || value === 'included');
}

function overlappingBounds(a: Term, b: Term) {
  if (!a.bound && !b.bound) return false;
  if (a.bound === 'approx' || b.bound === 'approx') return true;
  if (typeof a.value !== 'number' || typeof b.value !== 'number') return true;
  const low = (term: Term) => term.bound === 'max' ? -Infinity : Number(term.value);
  const high = (term: Term) => term.bound === 'min' ? Infinity : Number(term.value);
  return Math.max(low(a), low(b)) <= Math.min(high(a), high(b));
}

function compareTerms(scope: Match, a: Term[], b: Term[]): ClauseComparison {
  let difference: ClauseComparison | undefined;
  let comparable = false;
  for (const left of a) {
    if (a.filter((term) => term.key === left.key).length !== 1 || b.filter((term) => term.key === left.key).length !== 1) continue;
    const right = b.find((term) => term.key === left.key)!;
    if (left.key === 'policy' && left.basis !== right.basis) continue;
    comparable = true;
    if (compatibleTerms(left, right) && (left.basis === right.basis || left.key === 'delivery' && (!left.basis || !right.basis))) continue;
    const title = LABELS[left.key];
    const reason = scope.separate ?? (left.key === 'quality' && !scope.sameInspection ? 'condition'
      : left.basis !== right.basis || left.unit !== right.unit ? 'basis'
      : overlappingBounds(left, right) ? 'bound' : !scope.shared ? 'scope'
        : left.key === 'freight' && [left.value, right.value].includes('seller') && [left.value, right.value].includes('separate') ? 'basis' : undefined);
    if (!reason) return { kind: 'conflict', key: left.key, label: `${title}冲突`, summary: `两份原文指向同一事项，${title}表述不相容。请核对适用条款和正式版本。` };
    difference ??= { kind: 'difference', key: left.key, label: `${title}差异`, reason, summary: `${REASONS[reason]}，可对照${title}条款。` };
  }
  return difference ?? { kind: comparable ? 'compatible' : 'unrelated' };
}

export function compareClauses(a: ClauseDocument, b: ClauseDocument, from: string, to: string): ClauseComparison {
  return compareTerms(compareScope(scopeOf(a), scopeOf(b), normalize(from), normalize(to)), termValues(from), termValues(to));
}

export interface ClauseLink {
  from: string;
  to: string;
  comparison: Extract<ClauseComparison, { kind: 'conflict' | 'difference' }>;
}

/** Recover a comparable pair from the source if the model picked unrelated excerpts. */
export function findClauseLink(a: ClauseDocument, b: ClauseDocument): ClauseLink | undefined {
  const left = scopeOf(a), right = scopeOf(b);
  const options = (doc: ClauseDocument) => [...new Set(doc.text.slice(0, 60_000).split(/\r?\n/)
    .flatMap((line) => line.match(/[^。！？；;]+[。！？；;]?/g) ?? []).map((line) => line.trim()).filter((line) => line.length <= 300))]
    .map((quote) => ({ quote, normalized: normalize(quote), terms: termValues(quote) })).filter(({ terms }) => terms.length).slice(0, 32);
  let difference: ClauseLink | undefined;
  const other = options(b);
  for (const from of options(a)) {
    for (const to of other) {
      const comparison = compareTerms(compareScope(left, right, from.normalized, to.normalized), from.terms, to.terms);
      if (comparison.kind === 'conflict') return { from: from.quote, to: to.quote, comparison };
      if (comparison.kind === 'difference' && comparison.reason !== 'scope') difference ??= { from: from.quote, to: to.quote, comparison };
    }
  }
  return difference;
}
