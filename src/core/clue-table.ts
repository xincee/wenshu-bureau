import { scopeOf, termValues } from './clause-comparison';
import { quoteAt, type ClueText } from './clue-reading';
import { cleanClueQuote, object, text, type ClueQuote } from './clue-types';

export const fields = {
  price: [
    '单价',
    'Unit price',
    /单价|每(?:只|件|套).{0,5}(?:元|美元)|unit price/i,
    '请确认单价、币种、计价单位及含税口径。',
  ],
  freight: [
    '运费',
    'Freight',
    /运费|运输费|包邮|freight|shipping cost/i,
    '请确认到约定收货地的运费总额及承担方。',
  ],
  delivery: [
    '交付',
    'Delivery',
    /交期|交货|到货|出厂|发货|交付|送达|lead time|delivery/i,
    '请确认起算条件和最晚到货时间。',
  ],
  payment: ['付款', 'Payment', /付款|订金|定金|预付|尾款|余款|payment|deposit/i, '请确认订金比例和余款支付节点。'],
  warranty: ['质保', 'Warranty', /质保|保修|warranty/i, '请确认质保期限、起算日及适用条件。'],
} as const;
export type Field = keyof typeof fields;
export const columns = Object.keys(fields) as Field[];
export interface Entry {
  supplier: string;
  model: string;
  tier: string;
  order: string;
  field: Field;
  quote: ClueQuote;
}
export function cleanEntries(value: unknown, fileId: number): Entry[] {
  return (Array.isArray(value) ? value.slice(0, 500) : []).flatMap((raw) => {
    const r = object(raw);
    const quote = cleanClueQuote(r?.quote);
    if (!quote || quote.fileId !== fileId || !columns.includes(r?.field as Field)) return [];
    return [
      {
        supplier: text(r?.supplier, 80),
        model: text(r?.model, 80),
        tier: text(r?.tier, 80),
        order: text(r?.order, 80),
        field: r!.field as Field,
        quote,
      },
    ];
  });
}

const quantity =
  /(?:数量(?:档位)?|订货量|起订量|档位|MOQ)\s*[:：]?\s*(\d[\d,]*(?:\s*[-~至–]\s*\d[\d,]*)?\s*(?:件|只|套|pcs|pieces))|(\d+(?:\s*[-~至–]\s*\d+)?\s*(?:只|件|套|pcs))\s*(?:档|起订|起报|及以上|以上)?(?=\s*[,，、;；:：|]|$)/i;
const modelPattern = /(?:型号|SKU|model)\s*[:：]\s*([a-z0-9][a-z0-9_-]{1,40})/i;
const supplierPattern =
  /(?:^|[,，;；|])\s*(?:供应商(?:名称)?|供方|卖方|supplier|vendor)\s*[:：]\s*([^,，;；|。]{1,70})/i;
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
export function extractEntries(input: ClueText, name: string, item: string, file: number) {
  const header = scopeOf({ name, text: input.text });
  let supplier = header.sellers.length === 1 ? header.sellers[0] : '';
  let model = header.skus.length === 1 ? header.skus[0].toUpperCase() : '';
  let tier = '',
    order = header.orders.length === 1 ? header.orders[0] : '';
  const entries: Entry[] = [];
  let sheet = '',
    headers: string[] = [],
    headerStart = 0;
  const seen = new Set<string>();
  let truncated = false;
  for (const [index, raw] of input.text.split('\n').entries()) {
    const location = input.tables?.[index] ?? '';
    const address = /^(.*)!([A-Z]+)(\d+)(?::[A-Z]+\d+)?$/.exec(location);
    const newSheet = address?.[1] ?? '';
    const firstColumn = address ? [...address[2]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : 0;
    if (newSheet !== sheet) {
      headers = [];
      sheet = newSheet;
      tier = '';
      model = header.skus.length === 1 ? header.skus[0].toUpperCase() : '';
    }
    const cells = raw.split(/\s*\|\s*/);
    if (
      cells.length > 1 &&
      cells.filter((s) =>
        /^(?:供应商|型号|采购数量|数量|单价|含税单价|交期|运费|质保|付款)(?:[（(][^）)]+[）)])?$/.test(s)
      ).length >= 2
    ) {
      headers = cells;
      headerStart = firstColumn;
      continue;
    }
    const heading = (i: number) => headers[firstColumn + i - headerStart] ?? '';
    const labeled = headers.length
      ? cells.map((c, i) => (c && heading(i) ? heading(i) + '：' + c : c)).join('，')
      : raw;
    const seller = supplierPattern.exec(labeled)?.[1]?.trim();
    if (seller && norm(seller) !== norm(supplier)) {
      supplier = seller;
      tier = '';
      model = '';
      order = '';
    }
    const localScope = scopeOf({ name: '', text: labeled });
    const localModel = modelPattern.exec(labeled)?.[1] ?? (localScope.skus.length === 1 ? localScope.skus[0] : '');
    if (localModel && norm(localModel) !== norm(model)) {
      model = localModel.toUpperCase();
      tier = '';
    }
    if (localScope.orders.length === 1) order = localScope.orders[0];
    const qty = quantity.exec(labeled);
    if (qty) tier = (qty[1] ?? qty[2]).replace(/\s/g, '');
    else if (headers.length) tier = '';
    for (const field of columns) {
      if (!fields[field][2].test(labeled)) continue;
      if (
        field === 'payment' &&
        !fields.payment[2].test(
          labeled.replace(
            /(?:收到|收取|支付)?(?:订金|定金|预付款)(?:到账)?后|after (?:receiving )?(?:the )?deposit/gi,
            ''
          )
        )
      )
        continue;
      if (
        field === 'delivery' &&
        /(?:发货|交付|到货)(?:之)?[前后].{0,8}(?:结清|支付|付清)|(?:余款|尾款).{0,8}(?:发货|交付|到货)[前后]/.test(
          labeled
        ) &&
        !/天|日|周|交期|交货期/.test(labeled)
      )
        continue;
      // Keep only data cells when an Excel header supplies the field name.
      const col = headers.length ? cells.findIndex((v, i) => v.trim() && fields[field][2].test(heading(i))) : -1;
      if (headers.length && col < 0) continue;
      const phrases = raw
        .split(/(?<=[，。；;])|,\s+(?=[^\d])/u)
        .map((p) => p.trim())
        .filter(Boolean);
      const relevant = phrases.filter((p) => fields[field][2].test(p));
      const snippet = col >= 0 ? cells[col].trim() : relevant.length === 1 ? relevant[0] : raw.trim();
      if (!snippet || snippet.length > 600) {
        truncated = true;
        continue;
      }
      const key = JSON.stringify([supplier, model, tier, order, field, snippet, location]);
      if (seen.has(key)) continue;
      if (entries.length >= 500) {
        truncated = true;
        break;
      }
      seen.add(key);
      const q = quoteAt(input, item, file, snippet, index + 1);
      if (col >= 0 && address) {
        let n = firstColumn + col + 1,
          letters = '';
        while (n > 0) {
          letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
          n = Math.floor((n - 1) / 26);
        }
        q.table = newSheet + '!' + letters + address[3];
        q.columnLabel = heading(col);
      }
      entries.push({ supplier, model, tier, order, field, quote: q });
    }
  }
  // An unlabeled freight/payment line may inherit a tier only when the document has one possible tier for this product.
  const tiers = new Map<string, Set<string>>();
  const groupKey = (entry: Entry) => JSON.stringify([entry.supplier, entry.model, entry.order].map(norm));
  for (const e of entries)
    if (e.tier) {
      const key = groupKey(e),
        values = tiers.get(key) ?? new Set<string>();
      values.add(e.tier);
      tiers.set(key, values);
    }
  for (const e of entries) {
    const known = tiers.get(groupKey(e));
    if (!e.tier && known?.size === 1) e.tier = [...known][0];
  }
  return { entries, truncated };
}

export interface TableDocument {
  id: string;
  name: string;
  entries: Entry[];
  partial: boolean;
  reply: boolean;
}
export interface TableRow {
  id: string;
  supplier: string;
  model: string;
  tier: string;
  order: string;
  name: string;
  partial: boolean;
  cells: Partial<Record<Field, ClueQuote[]>>;
}
function scopeKey(e: Entry) {
  return JSON.stringify([e.supplier, e.model, e.tier, e.order].map(norm));
}
function matchingScope(row: TableRow, e: Entry) {
  if (!e.supplier || norm(row.supplier) !== norm(e.supplier)) return false;
  if ((!e.model || !row.model) && (!e.order || !row.order)) return false;
  return (['model', 'tier', 'order'] as const).every(
    (key) => !e[key] || !row[key] || norm(e[key]) === norm(row[key])
  );
}
export function comparisonRows(documents: TableDocument[]) {
  const rows = new Map<string, TableRow>();
  const populate = (row: TableRow, e: Entry) => {
    const cell = (row.cells[e.field] ??= []);
    if (
      !cell.some(
        (q) =>
          q.fileId === e.quote.fileId &&
          q.line === e.quote.line &&
          q.page === e.quote.page &&
          q.table === e.quote.table &&
          q.snippet === e.quote.snippet
      )
    )
      cell.push(e.quote);
  };
  const offers = new Set<string>();
  for (const doc of [...documents].sort((a, b) => Number(a.reply) - Number(b.reply))) {
    for (const e of doc.entries) {
      let id = doc.id + ':' + scopeKey(e);
      if (doc.reply) {
        const candidates = [...rows.values()].filter((r) => offers.has(r.id) && matchingScope(r, e));
        if (candidates.length === 1) id = candidates[0].id;
      }
      const row = rows.get(id) ?? {
        id,
        name: doc.name,
        supplier: e.supplier,
        model: e.model,
        tier: e.tier,
        order: e.order,
        partial: doc.partial,
        cells: {},
      };
      rows.set(id, row);
      populate(row, e);
      if (!doc.reply) offers.add(id);
    }
  }
  return [...rows.values()];
}

export function inquiry(row: TableRow, field: Field) {
  const quotes = (row.cells[field] ?? []).filter(
    (q) => !/[?？]|待确认|待核实|尚未确定|请(?:问|确认|核对)|to be confirmed|\bTBD\b/i.test(q.snippet)
  );
  if (
    quotes.some((q) => /见附件|详见附件|参见附件|see attach/i.test(q.snippet)) &&
    quotes.every((q) => /附件|attach/i.test(q.snippet))
  )
    return '请补充' + fields[field][0] + '所引用的附件。';
  if (!quotes.length) return fields[field][3];
  if (
    field === 'freight' &&
    quotes.some((q) => /另计|另付|另收|不含运费|买方承担/i.test(q.snippet)) &&
    !quotes.some((q) =>
      /(?:运费|运输费)(?:总额|合计|总计|为)?\s*[:：]?\s*[\d,.]+\s*(?:元|美元|欧元|USD|CNY)/i.test(
        q.columnLabel ? q.columnLabel + ' ' + q.snippet : q.snippet
      )
    )
  )
    return fields.freight[3];
  if (
    field === 'delivery' &&
    quotes.some((q) => /出厂|发货|装运|dispatch|ships? within/i.test(q.snippet)) &&
    !quotes.some((q) => /到货|送达|抵达|arriv|delivered/i.test(q.snippet))
  )
    return '请确认出厂后的运输时长，以及最晚到货日期。';
  return '';
}

export function sourcePrices(row: TableRow) {
  return (row.cells.price ?? []).flatMap((quote) =>
    termValues(
      quote.columnLabel && /^\d+(?:\.\d+)?$/.test(quote.snippet)
        ? '单价 ' +
            quote.snippet +
            ' ' +
            (quote.columnLabel.match(/(?:美元|欧元|人民币|元|USD|CNY|EUR)(?:\s*\/\s*(?:件|只|套|pcs))?/i)?.[0] ??
              '')
        : quote.columnLabel
          ? quote.columnLabel + ' ' + quote.snippet
          : quote.snippet
    ).flatMap((term) =>
      term.key === 'price' && typeof term.value === 'number' && !term.bound
        ? [{ value: term.value, unit: term.unit, quote }]
        : []
    )
  );
}

export function freightThreshold(a: number, b: number, count: number, otherA = 0, otherB = 0) {
  if (
    ![a, b, count, otherA, otherB].every((x) => Number.isFinite(x) && x >= 0) ||
    !Number.isSafeInteger(count) ||
    !count
  )
    return;
  const cents = [a, b, otherA, otherB].map((x) => Math.round(x * 100));
  const total = (cents[1] - cents[0]) * count + cents[3] - cents[2];
  if (Number.isSafeInteger(total)) return total / 100;
}
