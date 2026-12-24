import * as commitments from '../../core/commitments';
import * as hr from '../../core/hr';
import * as reminders from '../../core/reminders';
import { saveCsvDialog, type ControllerContext } from './context';

const EMPTY_HR_SUMMARY: hr.HrSummary = {
  totalActive: 0,
  probationCount: 0,
  activeCount: 0,
  leavingCount: 0,
  leftCount: 0,
  unsignedContractCount: 0,
  expiringContractCount: 0,
  socialPendingCount: 0,
};

/**
 * Domain controller for HR Roster & Lifecycle checklists plus
 * recurring compliance/fleet commitments.
 */
export class HrCommitmentsController {
  constructor(private readonly ctx: ControllerContext) {}

  // ------------------------------------------------------------------ HR roster & lifecycle
  hrList(filter: { q?: string; status?: string; department?: string } = {}) {
    return hr.listHrEmployees(this.ctx.getStore(), filter);
  }

  hrSave(input: hr.HrEmployeeInput) {
    const res = hr.saveHrEmployee(this.ctx.getStore(), input);
    this.ctx.events.emit('ledger.mutated', { domain: 'hr', action: 'save', refreshTray: true });
    return res;
  }

  hrDelete(id: number) {
    hr.deleteHrEmployee(this.ctx.getStore(), id);
    this.ctx.events.emit('ledger.mutated', { domain: 'hr', action: 'delete', refreshTray: true });
  }

  hrChecklists(employeeId: number, stage?: hr.HrChecklistStage) {
    return hr.listHrChecklists(this.ctx.getStore(), employeeId, stage);
  }

  hrToggleChecklist(itemId: number, done?: boolean) {
    const res = hr.toggleHrChecklist(this.ctx.getStore(), itemId, done);
    this.ctx.events.emit('ledger.mutated', { domain: 'hr', action: 'toggleChecklist', refreshTray: true });
    return res;
  }

  hrAddChecklist(input: hr.HrChecklistInput) {
    const res = hr.addHrChecklistItem(this.ctx.getStore(), input);
    this.ctx.events.emit('ledger.mutated', { domain: 'hr', action: 'addChecklist', refreshTray: true });
    return res;
  }

  hrDeleteChecklist(itemId: number) {
    hr.deleteHrChecklistItem(this.ctx.getStore(), itemId);
    this.ctx.events.emit('ledger.mutated', { domain: 'hr', action: 'deleteChecklist', refreshTray: true });
  }

  hrOffboardingPack(employeeId: number) {
    return hr.getHrOffboardingPack(this.ctx.getStore(), employeeId);
  }

  hrSummary(): hr.HrSummary {
    if (this.ctx.isPrivacyMode()) return { ...EMPTY_HR_SUMMARY };
    return hr.hrSummary(this.ctx.getStore());
  }

  async hrSaveCsv(filter: { q?: string; status?: string; department?: string } = {}): Promise<{ file: string; rows: number } | null> {
    const store = this.ctx.getStore();
    const csv = hr.exportHrRosterCsv(store, filter);
    const rows = hr.listHrEmployees(store, filter).length;
    return saveCsvDialog('导出员工花名册 CSV', `Vektor-员工花名册-${reminders.ymd().replace(/-/g, '')}.csv`, csv, rows);
  }

  // ------------------------------------------------------------------ recurring commitments, fleet & compliance
  commitList(filter: commitments.CommitmentFilter = {}) {
    return commitments.listCommitments(this.ctx.getStore(), filter);
  }

  commitSave(input: commitments.CommitmentInput) {
    const res = commitments.saveCommitment(this.ctx.getStore(), input);
    this.ctx.events.emit('ledger.mutated', { domain: 'commitments', action: 'save', refreshTray: true });
    return res;
  }

  commitDelete(id: number) {
    commitments.deleteCommitment(this.ctx.getStore(), id);
    this.ctx.events.emit('ledger.mutated', { domain: 'commitments', action: 'delete', refreshTray: true });
  }

  commitLogs(commitmentId?: number) {
    return commitments.listCommitmentLogs(this.ctx.getStore(), commitmentId);
  }

  commitComplete(input: commitments.CompleteCommitmentInput) {
    const res = commitments.completeCommitmentPeriod(this.ctx.getStore(), input);
    this.ctx.events.emit('ledger.mutated', { domain: 'commitments', action: 'complete', refreshTray: true });
    return res;
  }

  commitSummary(today?: string) {
    return commitments.commitmentsSummary(this.ctx.getStore(), today);
  }

  async commitSaveCsv(filter: commitments.CommitmentFilter = {}): Promise<{ file: string; rows: number } | null> {
    const store = this.ctx.getStore();
    const csv = commitments.exportCommitmentsCsv(store, filter);
    const rows = commitments.listCommitments(store, filter).length;
    return saveCsvDialog('导出周期与车辆台账 CSV', `Vektor-周期与车辆台账-${reminders.ymd().replace(/-/g, '')}.csv`, csv, rows);
  }
}
