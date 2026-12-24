import type {
  AdminAdvance,
  AdminExpense,
  AdvanceFilter,
  AdvanceInput,
  AdvanceKind,
  AdvanceStatus,
  ExpenseCategory,
  ExpenseFilter,
  ExpenseInput,
  ExpenseStatus,
  ExpenseStatusOpts,
  ExpenseSummary,
} from '../../../core/expenses';
import type { ArchiveEntry } from '../../../core/company-form';
import { api } from '../../api';

export type ExpenseApi = {
  advList: (filter?: AdvanceFilter) => Promise<AdminAdvance[]>;
  advSave: (input: AdvanceInput) => Promise<AdminAdvance>;
  advSettle: (id: number, amountCents: number, note?: string) => Promise<AdminAdvance>;
  advDelete: (id: number) => Promise<void>;
  expList: (filter?: ExpenseFilter) => Promise<AdminExpense[]>;
  expSave: (input: ExpenseInput) => Promise<AdminExpense>;
  expSetStatus: (id: number, status: ExpenseStatus, opts?: ExpenseStatusOpts) => Promise<AdminExpense>;
  expDelete: (id: number) => Promise<void>;
  expSummary: (month?: string) => Promise<ExpenseSummary>;
  expSaveCsv: (filter?: ExpenseFilter) => Promise<{ file: string; rows: number } | null>;
  expCreateForm: (id: number) => Promise<ArchiveEntry>;
};

export const expApi = api as typeof api & ExpenseApi;

export const ADVANCE_KINDS: readonly AdvanceKind[] = ['travel', 'petty_cash', 'loan'];
export const ADVANCE_STATUSES: readonly AdvanceStatus[] = ['draft', 'open', 'partial', 'settled'];
export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = ['travel', 'entertainment', 'office', 'logistics', 'vehicle', 'exhibition', 'other'];
export const EXPENSE_STATUSES: readonly ExpenseStatus[] = ['draft', 'submitted', 'approved', 'paid', 'rejected'];
export const normalizeInvoiceNo = (raw: string) => String(raw ?? '').trim().replace(/\s+/g, '').toUpperCase().slice(0, 80);

export const EMPTY_SUMMARY = (month: string): ExpenseSummary => ({
  month,
  monthTotalCents: 0,
  monthPaidCents: 0,
  monthNetPayCents: 0,
  yearPaidCents: 0,
  pendingApprovalCount: 0,
  approvedUnpaidCount: 0,
  openAdvanceCount: 0,
  openAdvanceBalanceCents: 0,
  byCurrency: {},
  monthTotalByCurrency: {},
  monthPaidByCurrency: {},
  monthNetPayByCurrency: {},
  yearPaidByCurrency: {},
  openAdvanceBalanceByCurrency: {},
  byCategory: [],
  byDepartment: [],
});

export interface DraftItemRow {
  uid: string;
  itemDate: string;
  feeType: string;
  description: string;
  amountYuan: string;
  invoiceId: string;
  invoiceNo: string;
  fileId: number | null;
  fileName: string;
  note: string;
}

export interface ExpenseDraftState {
  id?: number;
  code: string;
  applicant: string;
  empCode: string;
  department: string;
  category: ExpenseCategory;
  title: string;
  offsetAdvanceId: number | null;
  offsetYuan: string;
  currency: string;
  status: ExpenseStatus;
  claimDate: string;
  paidDate: string;
  approver: string;
  note: string;
  items: DraftItemRow[];
}

export interface AdvanceDraftState {
  id?: number;
  code: string;
  applicant: string;
  empCode: string;
  department: string;
  kind: AdvanceKind;
  purpose: string;
  amountYuan: string;
  currency: string;
  issuedDate: string;
  expectedSettleDate: string;
  status: AdvanceStatus;
  note: string;
}

let uidSeq = 1;
export const nextUid = () => `exp-row-${uidSeq++}`;

export function emptyItemRow(defaultDate: string): DraftItemRow {
  return {
    uid: nextUid(),
    itemDate: defaultDate,
    feeType: '',
    description: '',
    amountYuan: '',
    invoiceId: '',
    invoiceNo: '',
    fileId: null,
    fileName: '',
    note: '',
  };
}

export function expenseStatusPillClass(status: ExpenseStatus): string {
  if (status === 'paid') return 'v5-status-pill st-active';
  if (status === 'approved') return 'v5-status-pill st-warming';
  if (status === 'submitted') return 'v5-status-pill is-warn';
  if (status === 'rejected') return 'v5-status-pill st-canceled';
  return 'v5-status-pill';
}

export function advanceStatusPillClass(status: AdvanceStatus): string {
  if (status === 'settled') return 'v5-status-pill st-active';
  if (status === 'partial') return 'v5-status-pill st-warming';
  if (status === 'open') return 'v5-status-pill is-warn';
  return 'v5-status-pill';
}

