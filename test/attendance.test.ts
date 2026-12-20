import fs from 'node:fs';
import path from 'node:path';
import {it,expect} from 'vitest';
import ExcelJS from 'exceljs';
import {newMonth,carryFixedPay,calendar,attendanceRows,blankPunch,validateMonth} from '../src/core/attendance';
import {blankPayroll,exportPayrollCsv,formatEmployeePayslip,payroll,type PayrollExportRow} from '../src/core/payroll';
import {applyAttendance,previewAttendance,suggestColumns} from '../src/core/attendance-import';
import {listOfficeSheets,officeSheets,readTables} from '../src/core/office-sheets';
import {applyCarryFixedPay,attendanceMonth,loadAttendanceMonth} from '../src/core/attendance-store';
import {Store} from '../src/core/store';
import {tmpDir,WASM} from './helpers';
import {addFilesToProject,createProject,deleteProject} from '../src/core/projects';
import {projectShare} from '../src/core/project-share';

it('按基准周连续轮换，包括反向、跨年、闰月与节假日例外',()=>{
  const jan=newMonth('2026-01');
  jan.anchor='2026-01-10';
  expect(calendar(jan).filter(d=>d.weekday===6).map(d=>d.work)).toEqual([false,true,false,true,false]);
  const dec=newMonth('2025-12',jan);
  expect(calendar(dec).at(-5)?.work).toBe(true);
  jan.single=false;
  expect(calendar(jan)[2].work).toBe(true);
  jan.overrides['2026-01-03']='休息';
  jan.overrides['2026-01-04']='上班';
  expect(calendar(jan).slice(2,4).map(d=>d.work)).toEqual([false,true]);
  expect(calendar(newMonth('2024-02')).length).toBe(29);
});
it('自然天数计薪，只扣确认无薪工作日，个人缴费和单位成本分开',()=>{
  const month=newMonth('2025-02');
  const pay={...blankPayroll(),salary:'8400',tax:'100',bonus:'150.25',other:'10'};
  pay.personal=['100','50','10','0','0','40'];pay.company[0]='600';
  month.people.push({code:'A01',pay,days:{}});
  const person=month.people[0];
  for(const d of ['02','03','04','05','06','07','10'])person.days['2025-02-'+d]={...blankPunch(),mark:'无薪缺勤'};
  person.days['2025-02-04'].mark='带薪假';
  person.days['2025-02-05'].mark='请假';
  person.days['2025-02-06'].start='09:00';
  person.days['2025-02-07'].mark='缺卡待核实';
  const today='2025-02-08';
  const rows=attendanceRows(month,person,today);
  expect(payroll(pay,rows,today)).toMatchObject({daily:'300.00',deduction:'300.00',gross:'8250.25',personal:'200.00',net:'7940.25',cost:'8850.25'});
  expect(payroll({...pay,basis:'自定义计薪天数',custom:'21.75'},rows,today).deduction).toBe('386.21');
  expect(payroll({...pay,basis:'当月应出勤天数'},rows,today).divisor).toBe(String(rows.filter(d=>d.expected).length));
  expect(payroll({...pay,salary:'1.234'},rows,today).error).toBeTruthy();
  expect(payroll({...pay,salary:'100'},rows.map(d=>({...d,expected:true,status:'无薪缺勤',pending:false})),today).deduction).toBe('28.57');
});
it('工资考勤本地保存、并发保护、次月仅沿用排班和代号，个人数据不进入对外分享',async()=>{
  const db=await Store.open(null,WASM);
  const id=createProject(db,'A').id;
  const draft=attendanceMonth(db,id,'2026-12');
  draft.data.people.push({code:'PRIVATE01',pay:{...blankPayroll(),salary:'12345.67'},days:{'2026-12-12':blankPunch()}});
  const result=attendanceMonth(db,id,'2026-12',draft);
  expect(attendanceMonth(db,id,'2026-12')).toEqual(result);
  expect(()=>attendanceMonth(db,id,'2026-12',draft)).toThrow(/更新/);
  expect(attendanceMonth(db,id,'2027-01').data.people).toEqual([{code:'PRIVATE01',days:{}}]);
  expect(JSON.stringify(projectShare(db,id))).not.toMatch(/PRIVATE01|12345/);
  deleteProject(db,id);
  expect(db.getKv('attendance.'+id+'.2026-12')).toBeUndefined();
});
it('实际 Excel 行号、重复工号日期、公式和无薪状态隔离，导入不覆盖工资',async()=>{
  const wb=new ExcelJS.Workbook();
  const sheet=wb.addWorksheet('一月');
  sheet.addRow(['工号','日期','签到','签退','状态']);
  sheet.addRow([1,new Date('2026-01-01T00:00:00Z'),'09:00','18:00','']);
  sheet.getCell('A2').numFmt='000';
  sheet.getRow(3).hidden=true;
  for(const date of ['02','02','03','04'])sheet.addRow(['001','2026-01-'+date,'','','请假']);
  sheet.getCell('C6').value={formula:'NOW()',result:1};
  sheet.getCell('E7').value='无薪缺勤';
  const [table]=await readTables(new Uint8Array(await wb.xlsx.writeBuffer()),'xlsx');
  const data=newMonth('2026-01');
  data.people.push({code:'001',pay:{...blankPayroll(),salary:'1234'},days:{}});
  const preview=previewAttendance(data,table,0,suggestColumns(table.rows[0]));
  expect(preview.rows.map(r=>r.line)).toEqual([2,4,5,6,7]);
  expect(preview.rows.map(r=>r.issue)).toEqual(['','同人同日重复','同人同日重复','公式、隐藏列或合并单元格','无薪缺勤须逐日人工确认']);
  const applied=applyAttendance(data,preview);
  validateMonth(applied);
  expect(applied.people[0].pay?.salary).toBe('1234');
  expect(Object.keys(applied.people[0].days)).toEqual(['2026-01-01']);
  expect(previewAttendance(applied,table,0,suggestColumns(table.rows[0])).rows[0].issue).toMatch(/已有/);
});

import {payrollSummary,suggestPayroll,comparePayroll} from '../src/core/payroll-review';
it('工资表按员工代号与期间核对，排除同月重复、其他币种及未录入项',()=>{
  const data=newMonth('2026-03');
  data.people=['001','002','003','004'].map((code,i)=>({code,days:{},pay:i===3?undefined:{...blankPayroll(),salary:'6200'}}));
  const summary=payrollSummary(data,'2026-03-01');
  expect(summary.net).toBe('18600.00');
  expect(summary.count).toBe(3);
  const table={name:'实发',rows:[
    ['工号','工资月份','实发','币种'],['001','2026-03','6150.80','CNY'],['002','2026-03','120','元'],
    ['002','2026年3月','100','人民币'],['003','2026-02','6200','CNY'],['003','2026-03','6200','USD'],
    ['005','2026-03','6210','CNY']
  ].map((values,i)=>({line:i+1,values}))};
  const map=suggestPayroll(table.rows[0]);
  const checks=comparePayroll(data.month,summary,table,0,map,false);
  expect(checks.rows[0].difference).toBe('-49.20');
  expect(checks.rows.map(r=>r.issue)).toEqual(['金额不符','同月重复','同月重复','月份不符','币种待核实','未登记员工','缺少当月实发记录']);
  expect(comparePayroll(data.month,summary,table,0,[0,1,2,-1],false).rows).toHaveLength(0);
});

import {lineAmount,type Payroll} from '../src/core/payroll';
it('计件、绩效与分档提成混合计薪，扣假仅按底薪，单位缴费不影响实发',()=>{
  const pay:Payroll={...blankPayroll(),salary:'6200',lines:[
    {kind:'计件',label:'包装',base:'125',rate:'1.2345'},
    {kind:'绩效',label:'考核',base:'1000',rate:'110'},
    {kind:'提成',label:'首档',base:'10000',rate:'2'},
    {kind:'提成',label:'超额',base:'2000',rate:'3.5'}
  ]};
  pay.personal[0]='100';pay.company[0]='500';
  const month=newMonth('2026-03');
  const days=attendanceRows(month,{code:'A01',days:{'2026-03-02':{...blankPunch(),mark:'无薪缺勤'}}},'2026-03-03');
  expect(payroll(pay,days,'2026-03-03')).toMatchObject({piece:'154.31',performance:'1100.00',commission:'270.00',deduction:'200.00',gross:'7524.31',net:'7424.31',cost:'8024.31'});
  expect(payroll({...pay,salary:'0'},days,'2026-03-03').net).toBe('1424.31');
  expect(lineAmount({kind:'计件',label:'',base:'1',rate:'0.005'})).toBe(1n);
  expect(lineAmount({kind:'提成',label:'',base:'100',rate:'101'})).toBeUndefined();
  expect(payroll({...pay,lines:[{kind:'计件',label:'',base:'',rate:'3'}]},days,'2026-03-03').net).toBeUndefined();
});

import {applyVariable,previewVariable,suggestVariable} from '../src/core/variable-import';
it('导入提成时识别 Excel 百分号，跳过重复单号、其他月份和未登记员工，保留原工资',async()=>{
  const wb=new ExcelJS.Workbook();
  const sheet=wb.addWorksheet('提成清单');
  sheet.addRow(['工号','订单号','月份','销售额','提成比例','币种']);
  for(const [id,code,period] of [['A','001','2026-02'],['B','001','2026-02'],['B','001','2026-02'],['C','002','2026-02'],['D','001','2025-02']]){
    const row=sheet.addRow([code,id,period,10000,0.025,'CNY']);
    row.getCell(5).numFmt='0.0%';
  }
  const [table]=await readTables(new Uint8Array(await wb.xlsx.writeBuffer()),'xlsx');
  const data=newMonth('2026-02');
  data.people.push({code:'001',days:{},pay:{...blankPayroll(),salary:'6000'}});
  const map=suggestVariable(table.rows[0],'提成');
  const preview=previewVariable(data,table,0,map,false,'提成');
  expect(preview.total).toBe('250.00');
  expect(preview.rows.map(r=>r.issue)).toEqual(['','同人同月单号重复','同人同月单号重复','员工未登记','月份不符']);
  const applied=applyVariable(data,preview);
  validateMonth(applied);
  expect(payrollSummary(applied,'2026-02-01').net).toBe('6250.00');
  expect(applied.people[0].pay!.lines![0].source).toEqual({order:'A',sheet:'提成清单',line:2});
  expect(previewVariable(applied,table,0,map,false,'提成').total).toBe('0.00');
  expect(()=>applyVariable(applied,preview)).toThrow(/重新预览/);
  expect(data.people[0].pay?.lines).toBeUndefined();
});
it('计件与绩效单按列名匹配，禁止跳过币种核验',()=>{
  const data=newMonth('2026-01');
  data.people.push({code:'A1',days:{}});
  for(const kind of ['计件','绩效'] as const){
    const table={name:'明细',rows:[
      {line:1,values:['工号','工资月份','业务单号',...(kind==='计件'?['数量','单价']:['绩效基数','兑现比例'])]},
      {line:2,values:['A1','2026年1月','X','200',kind==='计件'?'0.85':'85%']}
    ]};
    const map=suggestVariable(table.rows[0],kind);
    expect(previewVariable(data,table,0,map,false,kind).rows).toHaveLength(0);
    expect(previewVariable(data,table,0,map,true,kind).total).toBe('170.00');
  }
});

it('工作台台账独立于项目，删除项目不影响工作台记录',async()=>{
  const db=await Store.open(null,WASM);
  const start=attendanceMonth(db,null,'2025-03');
  start.data.people.push({code:'WB-01',days:{}});
  attendanceMonth(db,null,'2025-03',start);
  const id=createProject(db,'临时').id;
  expect(attendanceMonth(db,id,'2025-03').data.people).toEqual([]);
  deleteProject(db,id);
  expect(attendanceMonth(db,null,'2025-03').data.people[0].code).toBe('WB-01');
  expect(attendanceMonth(db,null,'2025-04').data.people[0].days).toEqual({});
  expect(()=>attendanceMonth(db,0,'2025-03')).toThrow();
});

import {commissionDetail} from '../src/core/commission';
it('月度超额累进按方案独立汇总，退款跨档，固定提成不重复发放',()=>{
  const pay:Payroll={...blankPayroll(),salary:'0',plans:[
    {name:'甲',tiers:[{upper:'10000',rate:'2'},{upper:'',rate:'5'}]},
    {name:'乙',tiers:[{upper:'2000',rate:'1'},{upper:'',rate:'4'}]}],
    lines:[
      {kind:'提成',label:'',order:'1',plan:'甲',base:'8000',rate:'99'},
      {kind:'提成',label:'',order:'2',plan:'甲',base:'4000',rate:'',refund:'3000'},
      {kind:'提成',label:'',order:'3',plan:'乙',base:'2000',rate:''},
      {kind:'提成',label:'',order:'4',base:'100',rate:'10',refund:'10'}]};
  const result=commissionDetail(pay);
  expect(result.groups?.[0].tiers.map(r=>r.base)).toEqual([900000n,0n]);
  expect(result.groups?.[1].amount).toBe(2000n);
  expect(result).toMatchObject({before:33000n,after:20900n,reversal:12100n});
  const data=newMonth('2026-01');
  data.people.push({code:'A',days:{},pay});
  validateMonth(data);
  expect(payrollSummary(data,'2026-01-01')).toMatchObject({net:'209.00',commission:'209.00',reversal:'121.00'});
  pay.lines![1].refund='4000.01';
  expect(()=>validateMonth(data)).toThrow(/超过原单/);
  pay.lines![1].refund='4000';
  pay.lines![3].order='1';
  expect(()=>validateMonth(data)).toThrow(/重复/);
  pay.lines![3].order='4';
  pay.plans![0].tiers.splice(1,0,{upper:'9999',rate:'10'});
  expect(()=>validateMonth(data)).toThrow(/递增/);
});

it('工资复核列表保留未计薪人员的考勤问题，假别和排班核实后重新计算',()=>{
  const month=newMonth('2026-02');
  month.mode='固定双休';
  const pay={...blankPayroll(),salary:'2800'};
  month.people=[
    {code:'正常',days:{},pay},
    {code:'未计薪',days:{'2026-02-02':{...blankPunch(),mark:'请假'}}},
    {code:'考勤',days:{
      '2026-02-01':{...blankPunch(),mark:'无薪缺勤'},
      '2026-02-02':{...blankPunch(),mark:'请假'},
      '2026-02-03':{...blankPunch(),mark:'无薪缺勤'},
    },pay},
    {code:'负数',days:{},pay:{...pay,other:'2900'}},
  ];
  const today='2026-02-02';
  const report=payrollSummary(month,today);
  expect(report.reviews.map(r=>r.code)).toEqual(['负数','未计薪','考勤']);
  expect(report.reviewDays).toBe(4);
  const record=report.reviews[2];
  expect(record.issues.map(e=>e.reason)).toEqual(['非应出勤日登记缺勤','假别未定','未来日期登记缺勤']);
  expect(record.result).toMatchObject({pending:3,deduction:'0.00',net:'2800.00'});
  month.people[2].days['2026-02-02'].mark='带薪假';
  const updated=payrollSummary(month,today);
  expect(updated.reviewDays).toBe(3);
  expect(updated.net).toBe(report.net);
  month.people[2].days['2026-02-02'].mark='无薪缺勤';
  expect(payrollSummary(month,today).entries[2].result.deduction).toBe('100.00');
});

it('表格无薪缺勤仅可选择性进入核实队列，重复、无效和已有记录保持隔离',()=>{
  const data=newMonth('2026-02');
  data.people=[{code:'A',pay:{...blankPayroll(),salary:'2800'},days:{
    '2026-02-05':{...blankPunch(),mark:'带薪假'}
  }}];
  const values=[['工号','日期','上班','状态'],...['02','03','03','04','05'].map(d=>
    ['A','2026-02-'+d,d==='04'?'99:99':'','无薪缺勤'])];
  const table={name:'考勤',rows:values.map((values,i)=>({line:i+1,values}))};
  const preview=previewAttendance(data,table,0,suggestColumns(table.rows[0]));
  expect(applyAttendance(data,preview)).toEqual(data);
  const queued=applyAttendance(data,preview,true);
  validateMonth(queued);
  expect(Object.keys(queued.people[0].days).sort()).toEqual(['2026-02-02','2026-02-05']);
  expect(queued.people[0].days['2026-02-05'].mark).toBe('带薪假');
  const absence=queued.people[0].days['2026-02-02'];
  expect(absence.mark).toBe('缺勤待核实');
  expect(payrollSummary(queued,'2026-02-02').entries[0].result).toMatchObject({pending:1,deduction:'0.00'});
  absence.mark='无薪缺勤';
  expect(payrollSummary(queued,'2026-02-02').entries[0].result).toMatchObject({pending:0,deduction:'100.00'});
});

import {reconciliationTotals} from '../src/core/payroll-review';
it('实发差额双向分列，不将重复、缺失、币种不明和待核实考勤计入可比总额',()=>{
  const data=newMonth('2026-02');
  data.people=['A','B','C','D','E','F'].map(code=>({code,days:{},pay:{...blankPayroll(),salary:'100'}}));
  data.people[2].days['2026-02-01']={...blankPunch(),mark:'请假'};
  const summary=payrollSummary(data,'2026-02-01');
  const values=[['工号','月份','实发','币种'],...['A','B','C','D','D','E'].map((code,i)=>[code,data.month,['100.01','99.99','120','150','150','130'][i],code==='E'?'USD':'CNY'])];
  const table={name:'清单',rows:values.map((values,i)=>({line:i+1,values}))};
  const {rows}=comparePayroll(data.month,summary,table,0,[0,1,2,3],false);
  expect(rows[3].related).toEqual([5,6]);
  expect(reconciliationTotals(rows)).toMatchObject({included:2,excluded:5,higher:'0.01',lower:'0.01',expected:'200.00',actual:'200.00'});
});
it('可选沿用上月固定薪资与五险一金基数，清空当月奖金、个税、其他扣款及计件提成明细',()=>{
  const prev=newMonth('2026-03');
  const pay:Payroll={
    ...blankPayroll(),
    salary:'9500',
    basis:'自定义计薪天数',
    custom:'21.75',
    bonus:'800',
    tax:'120',
    other:'50',
    personal:['400','120','30','0','0','500'],
    company:['800','350','40','20','30','500'],
    lines:[{kind:'提成',label:'订单1',base:'10000',rate:'2'}],
  };
  prev.people.push({code:'E01',pay,days:{'2026-03-02':{...blankPunch(),start:'09:00',end:'18:00'}}});
  const next=newMonth('2026-04',prev,{carryFixedPay:true});
  validateMonth(next);
  expect(next.people).toHaveLength(1);
  expect(next.people[0].days).toEqual({});
  expect(next.people[0].pay).toEqual({
    salary:'9500',
    basis:'自定义计薪天数',
    custom:'21.75',
    bonus:'',
    tax:'',
    other:'',
    personal:['400','120','30','0','0','500'],
    company:['800','350','40','20','30','500'],
  });
  expect(carryFixedPay(undefined)).toBeUndefined();
});

it('attendance-store 支持 carryFixedPay 选项与 applyCarryFixedPay 往返保存，且默认仍不自动带入工资',async()=>{
  const db=await Store.open(null,WASM);
  const mar=attendanceMonth(db,null,'2026-03');
  const marPay:Payroll={
    ...blankPayroll(),
    salary:'10000',
    basis:'自定义计薪天数',
    custom:'21.75',
    bonus:'500',
    tax:'180',
    other:'20',
    personal:['450','130','35','0','0','600'],
    company:['900','360','45','25','35','600'],
    lines:[{kind:'提成',label:'三月订单',base:'20000',rate:'3'}],
  };
  mar.data.people.push({code:'HR-01',pay:marPay,days:{'2026-03-02':{...blankPunch(),start:'09:00',end:'18:00'}}});
  attendanceMonth(db,null,'2026-03',mar);

  // 默认 carryFixedPay=false 保持隐私行为不变
  const aprDefault=attendanceMonth(db,null,'2026-04');
  expect(aprDefault.data.people).toEqual([{code:'HR-01',days:{}}]);

  // loadAttendanceMonth / attendanceMonth 传入 { carryFixedPay: true } 沿用固定薪资与五险一金基数
  const aprCarried=loadAttendanceMonth(db,null,'2026-04',{carryFixedPay:true});
  expect(aprCarried.data.people[0].pay).toEqual({
    salary:'10000',
    basis:'自定义计薪天数',
    custom:'21.75',
    bonus:'',
    tax:'',
    other:'',
    personal:['450','130','35','0','0','600'],
    company:['900','360','45','25','35','600'],
  });

  // 已保存当月含新计件明细时，applyCarryFixedPay 仅覆盖固定薪资与社保基数并保留当月浮动明细
  const aprSaved=attendanceMonth(db,null,'2026-04',{
    revision:0,
    data:{
      ...aprDefault.data,
      people:[{code:'HR-01',days:{},pay:{...blankPayroll(),salary:'0',bonus:'300',lines:[{kind:'计件',label:'四月装配',base:'50',rate:'4'}]}}],
    },
  });
  expect(aprSaved.revision).toBe(1);
  const applied=applyCarryFixedPay(db,null,'2026-04');
  expect(applied.previousMonth).toBe('2026-03');
  expect(applied.hasPrevious).toBe(true);
  expect(applied.carried).toBe(1);
  expect(applied.data.people[0].pay?.salary).toBe('10000');
  expect(applied.data.people[0].pay?.bonus).toBe('300');
  expect(applied.data.people[0].pay?.lines).toEqual([{kind:'计件',label:'四月装配',base:'50',rate:'4'}]);
  expect(applied.data.people[0].pay?.personal).toEqual(['450','130','35','0','0','600']);

  // 保存往返可读回
  const savedAfterCarry=attendanceMonth(db,null,'2026-04',{revision:aprSaved.revision,data:applied.data});
  expect(attendanceMonth(db,null,'2026-04').data.people[0].pay?.salary).toBe('10000');
  expect(savedAfterCarry.revision).toBe(2);
  db.close();
});

it('exportPayrollCsv 导出 UTF-8 BOM 月度薪资汇总，formatEmployeePayslip 生成中英文单人工资条',()=>{
  const month=newMonth('2026-03');
  const pay1:Payroll={
    ...blankPayroll(),
    salary:'6200',
    bonus:'300',
    tax:'80',
    other:'20',
    personal:['200','80','20','0','0','300'],
    company:['500','220','30','15','25','300'],
    lines:[
      {kind:'计件',label:'包装',base:'100',rate:'1.5'},
      {kind:'提成',label:'大客户单',base:'10000',rate:'2.5'},
    ],
  };
  const p1={code:'EMP-001',pay:pay1,days:{'2026-03-02':{...blankPunch(),mark:'无薪缺勤' as const}}};
  const p2={code:'EMP-002',days:{}};
  month.people.push(p1,p2);
  const today='2026-03-10';
  const rows:PayrollExportRow[]=[
    {code:'EMP-001',name:'林青',department:'外贸部',pay:pay1,result:payroll(pay1,attendanceRows(month,p1,today),today)},
    {code:'EMP-002',name:'周明',department:'行政部',pay:undefined,result:payroll(blankPayroll(),attendanceRows(month,p2,today),today)},
  ];

  const csv=exportPayrollCsv('2026-03',rows);
  expect(csv.startsWith('\uFEFF')).toBe(true);
  expect(csv).toContain('月份,员工代号,姓名,部门,核算状态,固定月工资');
  expect(csv).toContain('2026-03,EMP-001,林青,外贸部,已核算,6200.00,当月自然天数,31,200.00,1,200.00,150.00,0.00,250.00,300.00,6700.00,600.00,80.00,20.00,6000.00,1090.00,7790.00,5');
  expect(csv).toContain('2026-03,EMP-002,周明,行政部,请填写固定月工资');
  expect(csv).toContain('2026-03,合计,已核算 1/2 人');

  const zhSlip=formatEmployeePayslip('2026-03',rows[0]);
  expect(zhSlip).toContain('# 工资条 · 2026-03 · EMP-001（林青）');
  expect(zhSlip).toContain('部门：外贸部');
  expect(zhSlip).toContain('应发合计：¥6700.00');
  expect(zhSlip).toContain('养老保险 ¥200.00');
  expect(zhSlip).toContain('预计实发：¥6000.00');
  expect(zhSlip).toContain('单位用工成本：¥7790.00');

  const enSlip=formatEmployeePayslip('2026-03',rows[0],{locale:'en'});
  expect(enSlip).toContain('# Payslip · 2026-03 · EMP-001 (林青)');
  expect(enSlip).toContain('Estimated Net Pay: ¥6000.00');

  const errSlip=formatEmployeePayslip('2026-03',rows[1]);
  expect(errSlip).toContain('工资未完成核算');
});

it('listOfficeSheets(store, null) 返回最近 80 个已索引表格并支持工作台直接读取 officeSheets',async()=>{
  const dir=tmpDir('bureau-sheets-');
  const db=await Store.open(path.join(dir,'suku.db'),WASM);
  const onlineRoot=db.addRoot(dir,'readonly','off');
  const offlineDir=tmpDir('bureau-sheets-off-');
  const offlineRoot=db.addRoot(offlineDir,'readonly','off');
  db.run('UPDATE roots SET online = 0 WHERE id = ?',[offlineRoot.id]);

  const csvPath=path.join(dir,'march-att.csv');
  fs.writeFileSync(csvPath,'工号,日期,签到,签退\nEMP-001,2026-03-02,09:00,18:00\n','utf8');
  const pdfPath=path.join(dir,'contract.pdf');
  fs.writeFileSync(pdfPath,'pdf-bytes');

  // 插入 85 个已索引 CSV 文件测试按 mtime 倒序最多返回 80 条
  for(let i=1;i<=85;i++){
    const p=i===85?csvPath:path.join(dir,`sheet-${i}.csv`);
    db.run(
      "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, status, added_at) VALUES (?,?,?,?,?,?,?,?, 'filed', ?)",
      [onlineRoot.id,p,path.basename(p),path.basename(p),'csv','doc',48,1000+i,1000+i],
    );
  }
  const latestCsvId=db.lastId();
  // 插入 PDF（应被过滤）与离线盘 xlsx（应被过滤）
  db.run(
    "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, status, added_at) VALUES (?,?,?,?,?,?,?,?, 'filed', ?)",
    [onlineRoot.id,pdfPath,'contract.pdf','contract.pdf','pdf','doc',9,99999,99999],
  );
  db.run(
    "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, status, added_at) VALUES (?,?,?,?,?,?,?,?, 'filed', ?)",
    [offlineRoot.id,path.join(offlineDir,'offline.xlsx'),'offline.xlsx','offline.xlsx','xlsx','doc',9,99999,99999],
  );

  const wbSheets=listOfficeSheets(db,null);
  expect(wbSheets).toHaveLength(80);
  expect(wbSheets[0].fileId).toBe(latestCsvId);
  expect(wbSheets[0].fileName).toBe('march-att.csv');
  expect(wbSheets.every(f=>['xlsx','xlsm','csv','tsv'].includes(f.ext))).toBe(true);
  expect(wbSheets.some(f=>f.fileName==='offline.xlsx'||f.fileName==='contract.pdf')).toBe(false);

  // 工作台 scope (project=null) 可直接读取已索引表格
  const tables=await officeSheets(db,null,latestCsvId);
  expect(tables).toHaveLength(1);
  expect(tables[0].rows[1].values[0]).toBe('EMP-001');

  // 项目看板模式仍只返回且只允许读取看板内的表格
  const proj=createProject(db,'看板表格测试');
  expect(listOfficeSheets(db,proj.id)).toEqual([]);
  await expect(officeSheets(db,proj.id,latestCsvId)).rejects.toThrow(/当前看板/);
  addFilesToProject(db,proj.id,[latestCsvId]);
  expect(listOfficeSheets(db,proj.id).map(f=>f.fileId)).toEqual([latestCsvId]);
  expect((await officeSheets(db,proj.id,latestCsvId))[0].rows).toHaveLength(2);
  db.close();
});
