import type { ArchiveEntry } from '../../../core/company-form';
import type {
  AdminRequisition,
  ProcurementSummary,
  ReceiveRequisitionOpts,
  ReceiveRequisitionResult,
  RequisitionFilter,
  RequisitionInput,
  RequisitionQuote,
  RequisitionQuoteInput,
  RequisitionStatus,
  RequisitionStatusOpts,
  RequisitionUrgency,
} from '../../../core/procurement';
import { api, type AdminItem } from '../../api';
import { parseUnitPriceHintCents } from '../money';

export type ProcurementApi = typeof api & {
  reqList: (filter?: RequisitionFilter) => Promise<AdminRequisition[]>;
  reqSave: (input: RequisitionInput) => Promise<AdminRequisition>;
  reqDelete: (id: number) => Promise<void>;
  reqSaveQuote: (input: RequisitionQuoteInput) => Promise<RequisitionQuote>;
  reqDeleteQuote: (id: number) => Promise<void>;
  reqSelectQuote: (reqId: number, quoteId: number) => Promise<AdminRequisition>;
  reqSetStatus: (reqId: number, status: RequisitionStatus, opts?: RequisitionStatusOpts) => Promise<AdminRequisition>;
  reqReceive: (reqId: number, opts: ReceiveRequisitionOpts) => Promise<ReceiveRequisitionResult>;
  reqSummary: () => Promise<ProcurementSummary>;
  reqSaveCsv: (filter?: RequisitionFilter) => Promise<{ file: string; rows: number } | null>;
  reqCreateForm: (id: number) => Promise<ArchiveEntry>;
};

export const procApi = api as ProcurementApi;

export const ALL_STATUSES: readonly RequisitionStatus[] = ['draft', 'quoting', 'approved', 'ordered', 'received', 'canceled'];
export const REUSABLE_CATS = new Set(['工作手机', '拍摄器材', '办公设备', '证件印章']);

export const EMPTY_SUMMARY: ProcurementSummary = {
  pendingCount: 0,
  quotingCount: 0,
  approvedCount: 0,
  orderedCount: 0,
  receivedCount: 0,
  monthTotalCents: 0,
  totalCents: 0,
  currency: 'CNY',
  byCurrency: {},
  monthTotalByCurrency: {},
  totalByCurrency: {},
  totalCount: 0,
};

export function statusPillClass(st: RequisitionStatus): string {
  if (st === 'received') return 'st-active';
  if (st === 'ordered') return 'is-warn';
  if (st === 'approved') return 'st-warming';
  if (st === 'quoting') return 'mode-reusable';
  if (st === 'canceled') return 'st-canceled';
  return '';
}


export interface DraftItemRow {
  key: string;
  adminItemId: number | null;
  name: string;
  spec: string;
  category: string;
  unit: string;
  qty: string;
  estUnitYuan: string;
}

export interface ReqDraft {
  id?: number;
  code?: string;
  title: string;
  requester: string;
  department: string;
  urgency: RequisitionUrgency;
  neededDate: string;
  currency: string;
  fileId: number | null;
  fileName: string;
  note: string;
  items: DraftItemRow[];
}

export interface QuoteDraft {
  id?: number;
  reqId: number;
  reqTitle: string;
  currency: string;
  vendor: string;
  contact: string;
  totalYuan: string;
  leadDays: string;
  taxIncluded: boolean;
  paymentTerms: string;
  fileId: number | null;
  fileName: string;
  note: string;
}

let draftRowSeq = 1;
export const nextRowKey = () => `row-${draftRowSeq++}`;

export function makeBlankRow(): DraftItemRow {
  return {
    key: nextRowKey(),
    adminItemId: null,
    name: '',
    spec: '',
    category: '办公耗材',
    unit: '件',
    qty: '1',
    estUnitYuan: '',
  };
}

export function draftFromPrefill(item: AdminItem, isEn: boolean): ReqDraft {
  const targetQty = item.minStock > 0 ? Math.max(1, item.minStock * 2 - item.availableQty) : 10;
  const estCents = parseUnitPriceHintCents(item.unitPrice);
  return {
    title: isEn ? `Restock: ${item.name}` : `补货请购：${item.name}`,
    requester: item.custodian || '',
    department: '',
    urgency: item.lowStock ? 'urgent' : 'normal',
    neededDate: '',
    currency: 'CNY',
    fileId: null,
    fileName: '',
    note: item.supplier ? (isEn ? `Previous vendor: ${item.supplier}` : `历史供应商：${item.supplier}`) : '',
    items: [
      {
        key: nextRowKey(),
        adminItemId: item.id,
        name: item.name,
        spec: item.spec,
        category: item.category || '办公耗材',
        unit: item.unit || '件',
        qty: String(targetQty),
        estUnitYuan: estCents > 0 ? (estCents / 100).toFixed(2) : '',
      },
    ],
  };
}

export function draftFromExisting(req: AdminRequisition): ReqDraft {
  return {
    id: req.id,
    code: req.code,
    title: req.title,
    requester: req.requester,
    department: req.department,
    urgency: req.urgency,
    neededDate: req.neededDate,
    currency: req.currency || 'CNY',
    fileId: req.fileId,
    fileName: req.fileName,
    note: req.note,
    items: req.items.length
      ? req.items.map((it) => ({
          key: nextRowKey(),
          adminItemId: it.adminItemId,
          name: it.name,
          spec: it.spec,
          category: it.category || '办公耗材',
          unit: it.unit || '件',
          qty: String(it.qty),
          estUnitYuan: it.estUnitCents > 0 ? (it.estUnitCents / 100).toFixed(2) : '',
        }))
      : [makeBlankRow()],
  };
}

