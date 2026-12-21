import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkoutAdminItem,
  saveAdminItem,
  saveAdminPhone,
  saveAdminSocialAccount,
} from '../src/core/admin';
import {
  addHrChecklistItem,
  collectHrReminders,
  deleteHrChecklistItem,
  deleteHrEmployee,
  ensureHrSchema,
  exportHrRosterCsv,
  getHrOffboardingPack,
  hrSummary,
  listHrChecklists,
  listHrEmployees,
  saveHrEmployee,
  toggleHrChecklist,
  unlinkHrFiles,
} from '../src/core/hr';
import { Store } from '../src/core/store';
import { tmpDir, WASM } from './helpers';

async function makeStoreWithFiles() {
  const dir = tmpDir('bureau-hr-');
  const idDoc = path.join(dir, '林青-身份证与入职登记.pdf');
  const contractDoc = path.join(dir, '林青-劳动合同2026.pdf');
  fs.writeFileSync(idDoc, 'id-doc');
  fs.writeFileSync(contractDoc, 'contract-doc');
  const s = await Store.open(path.join(dir, 'suku.db'), WASM);
  const root = s.addRoot(dir, 'readonly', 'off');
  s.run(
    "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, status, added_at) VALUES (?,?,?,?,?,?,?,?, 'active', ?)",
    [root.id, idDoc, '林青-身份证与入职登记.pdf', '林青-身份证与入职登记.pdf', 'pdf', 'doc', 6, 1000, 1000],
  );
  const idFileId = s.lastId();
  s.run(
    "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, status, added_at) VALUES (?,?,?,?,?,?,?,?, 'active', ?)",
    [root.id, contractDoc, '林青-劳动合同2026.pdf', '林青-劳动合同2026.pdf', 'pdf', 'doc', 12, 1000, 1000],
  );
  const contractFileId = s.lastId();
  return { s, idFileId, contractFileId };
}

describe('HR roster & lifecycle hub', () => {
  it('supports employee CRUD, auto-generated empCode, validation, filters & cascading delete', async () => {
    const { s } = await makeStoreWithFiles();

    const e1 = saveHrEmployee(s, {
      name: '林青',
      department: '外贸业务部',
      title: '高级跟单',
      phone: '138-0000-1111',
      status: 'probation',
      hireDate: '2026-10-01',
      probationEndDate: '2026-12-31',
    });
    expect(e1.empCode).toBe('EMP-001');
    expect(e1.unsignedContract).toBe(true);
    expect(e1.checklistTotal).toBe(9); // 6 onboarding + 3 probation
    expect(e1.checklistDone).toBe(0);

    const e2 = saveHrEmployee(s, {
      name: '周明',
      department: '综合行政',
      title: '行政主管',
      status: 'active',
      hireDate: '2024-03-01',
      contractStart: '2024-03-01',
      contractEnd: '2027-02-28',
      contractCount: 2,
      socialSecurityStatus: 'enrolled',
    });
    expect(e2.empCode).toBe('EMP-002');
    expect(e2.unsignedContract).toBe(false);
    expect(e2.checklistTotal).toBe(6); // active employee only gets 6 onboarding items

    // Duplicate empCode rejected
    expect(() => saveHrEmployee(s, { empCode: 'EMP-001', name: '重号测试' })).toThrow(/已存在/);
    // Invalid date rejected
    expect(() => saveHrEmployee(s, { name: '坏日期', hireDate: '2026/99/99' })).toThrow(/格式不正确/);

    // Filters
    expect(listHrEmployees(s, { status: 'probation' }).map((x) => x.name)).toEqual(['林青']);
    expect(listHrEmployees(s, { department: '综合行政' }).map((x) => x.name)).toEqual(['周明']);
    expect(listHrEmployees(s, { q: '跟单' }).map((x) => x.name)).toEqual(['林青']);

    // Delete cascades checklists
    deleteHrEmployee(s, e2.id);
    expect(listHrEmployees(s).length).toBe(1);
    expect(listHrChecklists(s, e2.id)).toEqual([]);

    s.close();
  });

  it('seeds offboarding checklist on status transition and supports toggling & custom items', async () => {
    const { s } = await makeStoreWithFiles();
    const emp = saveHrEmployee(s, {
      empCode: 'SZ-09',
      name: '陈晓',
      department: '内容组',
      status: 'active',
      hireDate: '2025-05-01',
      contractStart: '2025-05-01',
      contractEnd: '2028-04-30',
    });

    expect(listHrChecklists(s, emp.id, 'onboarding').length).toBe(6);
    expect(listHrChecklists(s, emp.id, 'offboarding').length).toBe(0);

    // Transition to leaving seeds 6 offboarding items once
    saveHrEmployee(s, { id: emp.id, name: emp.name, status: 'leaving', leaveDate: '2026-12-20', leaveReason: '个人发展' });
    const offList = listHrChecklists(s, emp.id, 'offboarding');
    expect(offList.length).toBe(6);
    expect(offList[0].dueDate).toBe('2026-12-20');

    // Re-saving leaving does not duplicate checklist
    saveHrEmployee(s, { id: emp.id, name: emp.name, status: 'leaving', note: '交接顺利' });
    expect(listHrChecklists(s, emp.id, 'offboarding').length).toBe(6);

    // Toggle done & undone
    const toggled = toggleHrChecklist(s, offList[0].id);
    expect(toggled.done).toBe(true);
    expect(toggled.doneAt).not.toBeNull();
    const untoggled = toggleHrChecklist(s, offList[0].id, false);
    expect(untoggled.done).toBe(false);
    expect(untoggled.doneAt).toBeNull();

    // Custom item add & delete
    const custom = addHrChecklistItem(s, {
      employeeId: emp.id,
      stage: 'offboarding',
      title: '收回阿里云子账号密钥',
      ownerRole: 'IT',
      dueDate: '2026-12-19',
    });
    expect(listHrChecklists(s, emp.id, 'offboarding').length).toBe(7);
    deleteHrChecklistItem(s, custom.id);
    expect(listHrChecklists(s, emp.id, 'offboarding').length).toBe(6);

    s.close();
  });

  it('emits all 4 reminder types including 30-day contract redline & 2nd-renewal open-ended warning', async () => {
    const { s, contractFileId } = await makeStoreWithFiles();

    // Unsigned probation employee -> triggers hr-unsigned, hr-probation, and hr-checklist
    const newcomer = saveHrEmployee(s, {
      empCode: 'EMP-101',
      name: '王新',
      department: '采购部',
      status: 'probation',
      hireDate: '2026-12-01',
      probationEndDate: '2027-02-28',
    });

    // Veteran employee on 2nd contract -> triggers hr-contract with open-ended warning (no hr-unsigned)
    const veteran = saveHrEmployee(s, {
      empCode: 'EMP-102',
      name: '赵老',
      department: '外贸部',
      status: 'active',
      hireDate: '2021-01-10',
      contractStart: '2024-01-10',
      contractEnd: '2026-12-31',
      contractCount: 2,
      contractFileId,
      socialSecurityStatus: 'enrolled',
    });

    const rems = collectHrReminders(s, '2026-12-10');

    const unsignedRem = rems.find((r) => r.key === `hr-unsigned:${newcomer.id}:2026-12-26`);
    expect(unsignedRem).toBeDefined();
    expect(unsignedRem!.remindDays).toEqual([10, 5, 1, 0]);
    expect(unsignedRem!.title).toContain('30日红线');

    const probRem = rems.find((r) => r.key === `hr-probation:${newcomer.id}:2027-02-28`);
    expect(probRem).toBeDefined();
    expect(probRem!.remindDays).toEqual([14, 3, 1]);

    const contractRem = rems.find((r) => r.key === `hr-contract:${veteran.id}:2026-12-31`);
    expect(contractRem).toBeDefined();
    expect(contractRem!.remindDays).toEqual([45, 15, 7, 1]);
    expect(contractRem!.title).toContain('无固定期限风险');
    expect(contractRem!.fileId).toBe(contractFileId);

    const checkRems = rems.filter((r) => r.key.startsWith('hr-checklist:'));
    expect(checkRems.length).toBeGreaterThan(0);

    // Signing newcomer's contract & converting to active clears both unsigned and probation alerts
    saveHrEmployee(s, {
      id: newcomer.id,
      name: newcomer.name,
      status: 'active',
      contractStart: '2026-12-12',
      contractEnd: '2029-12-11',
    });
    const remsAfter = collectHrReminders(s, '2026-12-12');
    expect(remsAfter.some((r) => r.key.startsWith(`hr-unsigned:${newcomer.id}:`))).toBe(false);
    expect(remsAfter.some((r) => r.key.startsWith(`hr-probation:${newcomer.id}:`))).toBe(false);

    // Marking veteran as left clears contract & checklist reminders
    saveHrEmployee(s, { id: veteran.id, name: veteran.name, status: 'left', leaveDate: '2026-12-15' });
    const remsLeft = collectHrReminders(s, '2026-12-15');
    expect(remsLeft.some((r) => r.key.startsWith(`hr-contract:${veteran.id}:`))).toBe(false);

    s.close();
  });

  it('aggregates offboarding handover pack across admin loans, SIMs, social accounts & optional admin_advances', async () => {
    const { s } = await makeStoreWithFiles();
    const emp = saveHrEmployee(s, {
      empCode: 'EMP-200',
      name: '张运营',
      department: '跨境电商部',
      title: '社媒运营',
      status: 'leaving',
      hireDate: '2025-01-15',
      leaveDate: '2026-12-25',
      contractStart: '2025-01-15',
      contractEnd: '2028-01-14',
    });

    // Admin equipment loan + custodian seal + work SIM + nested social account
    const cam = saveAdminItem(s, { code: 'CAM-01', name: '大疆 Osmo', category: '拍摄器材', mode: 'reusable', unit: '台', totalQty: 1 });
    checkoutAdminItem(s, { itemId: cam.id, qty: 1, person: '张运营', purpose: '外拍', dueDate: '2026-12-24' });
    saveAdminItem(s, { code: 'SEAL-9', name: '业务专用章', category: '证件印章', mode: 'reusable', unit: '枚', totalQty: 1, custodian: '张运营' });
    const phone = saveAdminPhone(s, { phoneNumber: '139-0000-8888', label: 'TikTok主卡', holder: '张运营', status: 'active' });
    saveAdminSocialAccount(s, { phoneId: phone.id, platform: 'TikTok', accountName: 'Bureau Official', operator: '张运营', status: 'active' });

    // Works cleanly BEFORE admin_advances table exists
    const pack1 = getHrOffboardingPack(s, emp.id);
    expect(pack1.handover.openLoans.length).toBe(1);
    expect(pack1.handover.phones.length).toBe(1);
    expect(pack1.handover.custodianItems.length).toBe(1);
    expect(pack1.openAdvances).toEqual([]);
    expect(pack1.pendingChecklistCount).toBe(6);
    expect(pack1.blockerCount).toBe(1 + 1 + 0 + 1 + 0 + 6);
    expect(pack1.markdown).toContain('张运营');
    expect(pack1.markdown).toContain('大疆 Osmo');
    expect(pack1.markdown).toContain('139-0000-8888');
    expect(pack1.markdown).toContain('离职员工');

    // Now create admin_advances table (matching Module 3 schema) and insert open & settled advances
    s.db.exec(`
      CREATE TABLE IF NOT EXISTS admin_advances (
        id INTEGER PRIMARY KEY, code TEXT DEFAULT '', applicant TEXT NOT NULL, emp_code TEXT DEFAULT '',
        department TEXT DEFAULT '', kind TEXT NOT NULL DEFAULT 'travel', purpose TEXT NOT NULL,
        amount_cents INTEGER NOT NULL, currency TEXT DEFAULT 'CNY', issued_date TEXT DEFAULT '',
        expected_settle_date TEXT DEFAULT '', settled_cents INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'open', form_key TEXT DEFAULT '', note TEXT DEFAULT '',
        created_at INTEGER, updated_at INTEGER
      );
    `);
    s.run(
      `INSERT INTO admin_advances (code, applicant, emp_code, kind, purpose, amount_cents, currency, expected_settle_date, settled_cents, status)
       VALUES ('ADV-202612-001', '张运营', 'EMP-200', 'travel', '广交会差旅备用金', 500000, 'CNY', '2026-12-22', 150000, 'partial')`,
    );
    s.run(
      `INSERT INTO admin_advances (code, applicant, emp_code, kind, purpose, amount_cents, currency, expected_settle_date, settled_cents, status)
       VALUES ('ADV-202611-002', '张运营', 'EMP-200', 'travel', '已结清出差', 200000, 'CNY', '2026-11-30', 200000, 'settled')`,
    );

    const pack2 = getHrOffboardingPack(s, emp.id);
    expect(pack2.openAdvances.length).toBe(1);
    expect(pack2.openAdvances[0].remainingCents).toBe(350000);
    expect(pack2.blockerCount).toBe(pack1.blockerCount + 1);
    expect(pack2.markdown).toContain('ADV-202612-001');
    expect(pack2.markdown).toContain('¥3500.00');

    s.close();
  });

  it('unlinks deleted files while preserving file names, computes KPI summary & exports UTF-8 BOM CSV', async () => {
    const { s, idFileId, contractFileId } = await makeStoreWithFiles();
    ensureHrSchema(s);

    const emp = saveHrEmployee(s, {
      empCode: 'EMP-301',
      name: '林青',
      department: '外贸部',
      title: '经理',
      status: 'active',
      hireDate: '2025-01-01',
      contractStart: '2025-01-01',
      contractEnd: '2026-12-28',
      contractCount: 1,
      socialSecurityStatus: 'pending',
      idFileId,
      contractFileId,
    });
    expect(emp.idFileId).toBe(idFileId);
    expect(emp.idFileName).toBe('林青-身份证与入职登记.pdf');
    expect(emp.contractFileId).toBe(contractFileId);
    expect(emp.contractFileName).toBe('林青-劳动合同2026.pdf');

    // Unlink both files (simulating Store.deleteFileRecords)
    unlinkHrFiles(s, [idFileId, contractFileId]);
    const afterUnlink = listHrEmployees(s).find((x) => x.id === emp.id)!;
    expect(afterUnlink.idFileId).toBeNull();
    expect(afterUnlink.idFileName).toBe('林青-身份证与入职登记.pdf');
    expect(afterUnlink.contractFileId).toBeNull();
    expect(afterUnlink.contractFileName).toBe('林青-劳动合同2026.pdf');

    // Summary KPIs
    const sum = hrSummary(s, '2026-12-10');
    expect(sum).toEqual({
      totalActive: 1,
      probationCount: 0,
      activeCount: 1,
      leavingCount: 0,
      leftCount: 0,
      unsignedContractCount: 0,
      expiringContractCount: 1,
      socialPendingCount: 1,
    });

    // CSV export with UTF-8 BOM
    const csv = exportHrRosterCsv(s);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('工号,姓名,部门,岗位,状态');
    expect(csv).toContain('EMP-301,林青,外贸部,经理,在职');

    // Theme safety: HrRoster.tsx, Attendance.tsx, PayrollPanel.tsx must contain zero hardcoded color literals
    for (const rel of ['src/renderer/HrRoster.tsx', 'src/renderer/Attendance.tsx', 'src/renderer/PayrollPanel.tsx']) {
      const tsx = fs.readFileSync(path.resolve(rel), 'utf8');
      expect(tsx.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g) ?? [], rel).toEqual([]);
    }

    // Checklist delete & offboarding jump wiring present in HrRoster.tsx
    const hrTsx = fs.readFileSync(path.resolve('src/renderer/HrRoster.tsx'), 'utf8');
    expect(hrTsx).toContain('api.hrDeleteChecklist');
    expect(hrTsx).toContain("onOpenTab('items', pack.employee.name)");
    expect(hrTsx).toContain("onOpenTab('phones', pack.employee.name)");
    expect(hrTsx).toContain("onOpenTab('expenses', pack.employee.name)");
    expect(hrTsx).toContain("onOpenTab('handover', pack.employee.name)");

    s.close();
  });
});
