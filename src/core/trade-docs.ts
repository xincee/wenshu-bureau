import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { ymd } from './calendar';
import type { Company } from './company-form';
import { cents, lineGoods, money, saleAmounts, saleLines, type TradeOrder } from './trade-types';

export type TradeDocType = 'quote' | 'pi' | 'ci' | 'pl';

export interface TradeDocOptions {
  type: TradeDocType;
  paymentTerms?: string;
  tradeTerms?: string;
  destination?: string;
  validUntil?: string;
  bankInfo?: string;
  totalCartons?: string;
  grossWeightKg?: string;
  netWeightKg?: string;
  cbm?: string;
  hsCode?: string;
  note?: string;
}

export interface TradeDocResult {
  file: string;
  name: string;
  type: TradeDocType;
  created: boolean;
}

const DOC_TITLES: Record<TradeDocType, { en: string; zh: string; prefix: string }> = {
  quote: { en: 'QUOTATION', zh: '外贸报价单', prefix: 'QT' },
  pi: { en: 'PROFORMA INVOICE', zh: '形式发票 (PI)', prefix: 'PI' },
  ci: { en: 'COMMERCIAL INVOICE', zh: '商业发票 (CI)', prefix: 'CI' },
  pl: { en: 'PACKING LIST', zh: '装箱单 (PL)', prefix: 'PL' },
};

const CELL_MARGIN = { top: 80, bottom: 80, left: 110, right: 110 };
const BORDER = { style: BorderStyle.SINGLE, size: 4, color: 'C8D1DC' };
const BORDERS = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };

function makeCell(text: string, widthPct: number, opts: { bold?: boolean; header?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType] } = {}): TableCell {
  return new TableCell({
    width: { size: widthPct, type: WidthType.PERCENTAGE },
    margins: CELL_MARGIN,
    borders: BORDERS,
    ...(opts.header ? { shading: { type: ShadingType.CLEAR, fill: 'EEF2F6', color: 'auto' } } : {}),
    children: [
      new Paragraph({
        alignment: opts.align ?? AlignmentType.LEFT,
        children: [new TextRun({ text: text || '—', bold: !!opts.bold || !!opts.header, size: opts.header ? 19 : 18 })],
      }),
    ],
  });
}

function buildRowsFromOrder(order: TradeOrder) {
  const cur = order.currency || 'USD';
  if (order.sale && (order.sale.model || order.sale.additional?.length)) {
    const lines = saleLines(order.sale);
    const amounts = saleAmounts(order.sale);
    return {
      items: lines.map((line, idx) => ({
        no: String(idx + 1),
        model: line.model || order.products || 'Item',
        spec: [line.spec, order.sale?.process].filter(Boolean).join(' / '),
        qty: `${line.quantity}${line.unit ? ` ${line.unit}` : ''}`,
        unitPrice: `${cur} ${money(cents(line.price, true))}`,
        amount: `${cur} ${money(lineGoods(line))}`,
      })),
      goodsCents: amounts.goods,
      freightCents: cents(order.sale.freight || '0', true),
      totalCents: amounts.total,
      depositCents: amounts.deposit,
      tailCents: amounts.tail,
      totalQty: String(amounts.quantity),
    };
  }
  const totalCents = cents(order.amount, true);
  return {
    items: [
      {
        no: '1',
        model: order.products || 'Goods',
        spec: order.sale?.spec || order.delivery || '',
        qty: order.sale?.quantity || '1',
        unitPrice: `${cur} ${money(totalCents)}`,
        amount: `${cur} ${money(totalCents)}`,
      },
    ],
    goodsCents: totalCents,
    freightCents: 0,
    totalCents,
    depositCents: 0,
    tailCents: totalCents,
    totalQty: order.sale?.quantity || '1',
  };
}

export async function buildTradeDocx(order: TradeOrder, opts: TradeDocOptions, profile?: Company): Promise<Buffer> {
  const meta = DOC_TITLES[opts.type] ?? DOC_TITLES.pi;
  const cur = order.currency || 'USD';
  const rowsData = buildRowsFromOrder(order);
  const issueDate = ymd();
  const docNo = `${meta.prefix}-${order.number || order.id}`;
  const tradeTerms = opts.tradeTerms?.trim() || order.sale?.tradeTerms || 'FOB';
  const destination = opts.destination?.trim() || order.sale?.destination || order.delivery || '—';
  const paymentTerms = opts.paymentTerms?.trim() || order.sale?.terms || 'T/T 30% deposit, 70% before shipment';
  const bankInfo = opts.bankInfo?.trim() || [order.bank, order.account].filter(Boolean).join(' / ');
  const companyName = profile?.name || order.company || 'Exporter / Seller';

  const children: (Paragraph | Table)[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [new TextRun({ text: companyName, bold: true, size: 30 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 180 },
      children: [new TextRun({ text: `${meta.en}  ·  ${meta.zh}`, bold: true, size: 26, color: '1F3A5F' })],
    }),
  ];

  const metaPairs: [string, string, string, string][] = [
    ['Doc No. / 单号', docNo, 'Date / 日期', issueDate],
    ['Ref Order / 订单号', order.number || '—', 'Currency / 币种', cur],
    ['Buyer / 买方', order.party || '—', 'Seller / 卖方', companyName],
    ['Trade Terms / 贸易条款', tradeTerms, 'Destination / 目的地', destination],
    ['Payment Terms / 付款方式', paymentTerms, opts.type === 'quote' ? 'Valid Until / 有效期' : 'Ship By / 交期', opts.type === 'quote' ? (opts.validUntil || order.due || '30 days') : (order.sale?.shipBy || order.due || '—')],
  ];
  if (opts.hsCode || opts.type === 'ci' || opts.type === 'pl') {
    metaPairs.push(['HS Code / 海关编码', opts.hsCode || '—', 'Owner / 跟单员', order.owner || '—']);
  }

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: metaPairs.map(
        ([k1, v1, k2, v2]) =>
          new TableRow({
            children: [makeCell(k1, 20, { header: true }), makeCell(v1, 30), makeCell(k2, 20, { header: true }), makeCell(v2, 30)],
          }),
      ),
    }),
    new Paragraph({ spacing: { before: 160, after: 80 }, children: [new TextRun({ text: 'Item Details / 商品与明细', bold: true, size: 21 })] }),
  );

  if (opts.type === 'pl') {
    const plHeaders = ['#', 'Description / 型号', 'Spec / 规格', 'Qty / 数量', 'CTNS / 箱数', 'N.W./G.W. (kg)'];
    const plWidths = [7, 25, 22, 16, 14, 16];
    const plRows = [
      new TableRow({ tableHeader: true, children: plHeaders.map((h, i) => makeCell(h, plWidths[i], { header: true })) }),
      ...rowsData.items.map((it, idx) =>
        new TableRow({
          children: [
            makeCell(it.no, plWidths[0], { align: AlignmentType.CENTER }),
            makeCell(it.model, plWidths[1]),
            makeCell(it.spec, plWidths[2]),
            makeCell(it.qty, plWidths[3], { align: AlignmentType.RIGHT }),
            makeCell(idx === 0 ? (opts.totalCartons || '1') : '—', plWidths[4], { align: AlignmentType.RIGHT }),
            makeCell(idx === 0 ? [opts.netWeightKg, opts.grossWeightKg].filter(Boolean).join(' / ') || '—' : '—', plWidths[5], { align: AlignmentType.RIGHT }),
          ],
        }),
      ),
    ];
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: plRows }));
    children.push(
      new Paragraph({
        spacing: { before: 140 },
        children: [
          new TextRun({
            text: `Total Qty: ${rowsData.totalQty}   |   Cartons: ${opts.totalCartons || 'TBD'}   |   Net Weight: ${opts.netWeightKg || 'TBD'} kg   |   Gross Weight: ${opts.grossWeightKg || 'TBD'} kg   |   Volume: ${opts.cbm || 'TBD'} CBM`,
            bold: true,
            size: 19,
          }),
        ],
      }),
    );
  } else {
    const headers = ['#', 'Model / 产品型号', 'Specification / 规格', 'Qty / 数量', 'Unit Price / 单价', 'Amount / 金额'];
    const widths = [7, 24, 23, 14, 16, 16];
    const itemRows = [
      new TableRow({ tableHeader: true, children: headers.map((h, i) => makeCell(h, widths[i], { header: true })) }),
      ...rowsData.items.map(
        (it) =>
          new TableRow({
            children: [
              makeCell(it.no, widths[0], { align: AlignmentType.CENTER }),
              makeCell(it.model, widths[1]),
              makeCell(it.spec, widths[2]),
              makeCell(it.qty, widths[3], { align: AlignmentType.RIGHT }),
              makeCell(it.unitPrice, widths[4], { align: AlignmentType.RIGHT }),
              makeCell(it.amount, widths[5], { align: AlignmentType.RIGHT }),
            ],
          }),
      ),
    ];
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: itemRows }));
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { before: 120 },
        children: [
          new TextRun({
            text: `Goods Subtotal: ${cur} ${money(rowsData.goodsCents)}   |   Freight: ${cur} ${money(rowsData.freightCents)}   |   TOTAL: ${cur} ${money(rowsData.totalCents)}`,
            bold: true,
            size: 20,
          }),
        ],
      }),
    );
    if (opts.type === 'pi' && rowsData.depositCents > 0) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.RIGHT,
          spacing: { before: 40 },
          children: [new TextRun({ text: `Deposit / 预付款: ${cur} ${money(rowsData.depositCents)}   |   Balance / 尾款: ${cur} ${money(rowsData.tailCents)}`, size: 18 })],
        }),
      );
    }
  }

  if (bankInfo) {
    children.push(
      new Paragraph({ spacing: { before: 140 }, children: [new TextRun({ text: `Bank Details / 收款银行信息: ${bankInfo}`, size: 18 })] }),
    );
  }
  if (opts.note?.trim() || order.note?.trim()) {
    children.push(
      new Paragraph({ spacing: { before: 80 }, children: [new TextRun({ text: `Remarks / 备注: ${(opts.note?.trim() || order.note).trim()}`, size: 18, color: '4A5568' })] }),
    );
  }
  children.push(
    new Paragraph({ spacing: { before: 260 }, children: [new TextRun({ text: `For and on behalf of ${companyName} (Authorized Signature & Stamp / 授权签章)：_______________________`, size: 18 })] }),
  );

  const doc = new Document({
    creator: '文枢 · Bureau',
    title: `${meta.en} - ${order.number || order.id}`,
    styles: { default: { document: { run: { font: { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: '微软雅黑' }, size: 19 } } } },
    sections: [{ properties: { page: { margin: { top: 960, bottom: 960, left: 960, right: 960 } } }, children }],
  });
  return Packer.toBuffer(doc);
}

const cleanPart = (s: string, max = 40) => String(s || '').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim().slice(0, max);

export async function archiveTradeDoc(dataDir: string, order: TradeOrder, opts: TradeDocOptions, profile?: Company): Promise<TradeDocResult> {
  const meta = DOC_TITLES[opts.type] ?? DOC_TITLES.pi;
  const payloadHash = createHash('sha256')
    .update(JSON.stringify({ order, opts, company: profile?.name ?? order.company }))
    .digest('hex')
    .slice(0, 16);
  const rootDir = path.join(dataDir, '合同草稿');
  const monthDir = path.join(rootDir, ymd().slice(0, 7));

  try {
    const dirs = await fsp.readdir(rootDir, { withFileTypes: true });
    const marker = `_${meta.prefix}-${payloadHash}.docx`;
    for (const d of dirs) {
      if (!d.isDirectory() || !/^\d{4}-\d{2}$/.test(d.name)) continue;
      const files = await fsp.readdir(path.join(rootDir, d.name));
      const existing = files.find((f) => f.endsWith(marker));
      if (existing) {
        return { file: path.join(rootDir, d.name, existing), name: existing, type: opts.type, created: false };
      }
    }
  } catch (e: any) {
    if (e?.code !== 'ENOENT') throw e;
  }

  const now = new Date();
  const stampStr = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, '0')).join('');
  const safeNum = cleanPart(order.number || order.id, 32);
  const safeParty = cleanPart(order.party || 'Buyer', 32);
  const name = `${ymd(now)}_${stampStr}_${meta.zh}_${safeNum}_${safeParty}_${meta.prefix}-${payloadHash}.docx`;
  const file = path.join(monthDir, name);
  const bytes = await buildTradeDocx(order, opts, profile);
  await fsp.mkdir(monthDir, { recursive: true });
  await fsp.writeFile(file, bytes);
  return { file, name, type: opts.type, created: true };
}
