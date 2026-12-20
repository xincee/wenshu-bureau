import {desktopTest} from './desktop-fixture.mjs';
import assert from 'node:assert/strict';
await desktopTest('admin-tools',async({page,call,button})=>{
 await call('hrSave',{empCode:'WS-001',name:'演练人员',status:'active'});
 assert.equal((await call('hrList',{}))[0].empCode,'WS-001');
 for(const [id,test,method] of [['hr','hr-roster-view','hrSummary'],['commitments','commitments-desk','commitSummary'],['expenses','expense-desk','expSummary'],['procurement','procurement-desk','reqSummary']]){
  await page.getByTestId('wb-card-'+id).click();
  await page.getByTestId(test).waitFor();
  assert.ok(await call(method));
  await page.keyboard.press('Escape');
  await page.getByTestId(test).waitFor({state:'detached'});
  console.log('PASS',id);
 }
 await page.getByTestId('wb-card-attendance').click();
 await button('同步花名册与工资条').click();
 await button('从花名册同步在职员工').click();await page.locator('.att-modal').getByText(/已从花名册同步 1 名/).first().waitFor();
 console.log('PASS payroll tools');
});
