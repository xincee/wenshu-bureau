import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export async function checkComparisons({ page, call, drop, runDir, check, shot, until }) {
  const dir = path.join(runDir, 'sourced-comparison');
  fs.mkdirSync(dir, { recursive: true });
  const a = '专项-青川报价.txt',
    b = '专项-玉山报价.txt',
    reply = '专项-青川运费回复.eml',
    revised = '专项-青川报价修订.txt',
    long = '专项-许可条件.txt';
  const original =
    '供应商：青川\n型号：DX832\n数量：200 只\n含税单价 480 元/只，运费另计。\n收到订金后 25 天出厂。';
  const sources = {
    [a]: original,
    [b]: '供应商：玉山\n型号：DX832\n数量：200 只\n含税单价 510 元/只，含运费。\n订单确认后 30 天到货。',
    [reply]: '供应商：青川\n型号：DX832\n数量：200只\n运费总额 5500 元。',
    [revised]: original.replace('25 天', '40 天'),
    [long]: Array.from({ length: 200 }, (_, i) =>
      i === 105 ? '仅 DX832 的转授权须事前取得书面许可。' : '第' + i + '段：' + '日常工作记录'.repeat(12)
    ).join('\n'),
  };
  for (const [name, content] of Object.entries(sources)) fs.writeFileSync(path.join(dir, name), content);
  const root = await call('addRoot', dir, 'readonly', 'off');
  const files = await until(async () => {
    const all = await call('query', { rootId: root.id, allVersions: true });
    return all.length === 5 && all;
  });
  const id = (name) => files.find((f) => f.name === name).id;
  const project = await call('createProject', '到货成本与交期');
  await call('updateProject', project.id, { boardSkin: 'clue' });
  await call('clueSaveSettings', project.id, { decisionQuestion: 'DX832 的转授权有什么条件？' });
  const openBoard = async () => {
    await page.reload();
    await page.getByTestId('nav-project').filter({ hasText: project.name }).click();
    await page.getByTestId('board-canvas').waitFor({ timeout: 15000 });
    await page.waitForFunction(
      () => !!document.querySelector('[data-testid="clue-ai-run"], [data-testid="empty-tools"]'),
      null,
      { timeout: 15000 },
    );
    const expand = page.getByTestId('empty-tools');
    if (await expand.isVisible().catch(() => false)) {
      await expand.click();
    }
    await page.getByTestId('clue-ai-run').waitFor({ timeout: 15000 });
  };
  await openBoard();
  await drop([id(a), id(b), id(long)]);
  const board = () => call('getBoard', project.id);
  const extracted = async (n) =>
    until(async () => {
      const v = await board();
      return v.items.filter((i) => i.meta?.clueExtract).length === n && v;
    }, 90000);
  const base = await extracted(3);
  const x = base.items.find((i) => i.fileId === id(long)).meta.clueExtract;
  check(
    '资料精读：长文件中段的转授权条款与完整阅读范围已保存',
    x.coverage.blocks > 1 &&
      x.coverage.read === x.coverage.blocks &&
      x.clues.some((c) => c.snippet.includes('事前取得书面许可') && c.line === 106)
  );
  const cmp = page.getByTestId('clue-compare'),
    modal = page.getByRole('dialog').last();
  const tab = (name) => modal.getByRole('button', { name, exact: true }).click();
  await cmp.click();
  const aRow = modal.getByRole('row').filter({ hasText: a });
  await aRow.getByRole('button').first().click();
  check(
    '条款对照：同一型号的报价分行，并可查看单元格的原文位置',
    (await aRow.count()) === 1 && (await modal.locator('.clue-cell-detail').innerText()).includes('第 4 行')
  );
  await shot('08-条款对照.png');
  await tab('追问清单');
  const chase = modal.locator('section').filter({ has: page.getByRole('heading', { name: '青川', exact: true }) });
  assert.match(await chase.getByRole('textbox').inputValue(), /运费总额/);
  // Keep the user's system clipboard untouched while exercising the normal copy and history flow.
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (s) => {
          window.__copiedInquiry = s;
        },
      },
    })
  );
  await chase.getByRole('button', { name: '复制追问' }).click();
  assert.match(await page.evaluate(() => window.__copiedInquiry), /运费总额/);
  await until(async () =>
    (await call('clueConfig', project.id)).settings.inquiries?.some((q) => q.field === 'freight')
  );
  await tab('成本试算');
  const pick = async (label, name) => {
    const select = modal.getByLabel(label, { exact: true });
    const opt = await select.locator('option').filter({ hasText: name }).first().getAttribute('value');
    await select.selectOption(opt);
  };
  await pick('A · 运费待估', a);
  await pick('B · 对照报价', b);
  await modal.getByLabel('采购数量', { exact: true }).fill('200');
  await modal.getByRole('checkbox').last().check();
  check(
    '成本试算：来源单价与采购数量给出 6000 元的运费临界值',
    /6,?000 CNY/.test(await modal.getByRole('status').innerText())
  );
  await shot('09-成本临界值.png');
  await page.keyboard.press('Escape');
  await drop([id(reply)]);
  await extracted(4);
  if (await page.getByRole('dialog').count()) await page.keyboard.press('Escape');
  await cmp.click();
  await tab('追问清单');
  await modal.getByText(/追问记录/).click();
  check(
    '补充邮件：正确方案回填运费，原追问保留并显示已有依据',
    (await modal
      .locator('details p')
      .filter({ hasText: '运费总额' })
      .filter({ hasText: '已找到补充依据' })
      .count()) === 1
  );
  await page.keyboard.press('Escape');
  await call('createVersionGroup', [id(a), id(revised)]);
  await drop([id(revised)]);
  await extracted(5);
  if (await page.getByRole('dialog').count()) await page.keyboard.press('Escape');
  await openBoard();
  await cmp.click();
  await tab('版本影响');
  await modal.locator('.clue-change').first().waitFor();
  const change = modal.locator('.clue-change').filter({ hasText: '25 天出厂' });
  check(
    '版本影响：已归组的两版报价自动配对，只列从 25 天到 40 天的交付变化',
    (await change.count()) === 1 &&
      (await change.innerText()).includes('40 天出厂') &&
      (await modal.locator('.clue-change').count()) === 1
  );
  await shot('10-版本影响.png');
}
