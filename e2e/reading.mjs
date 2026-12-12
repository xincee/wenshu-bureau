// Render real reading components without a database or model service.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { Answer } from './src/renderer/Knowledge';
    import { FileLabel } from './src/renderer/FileLabel';
    const names = ['v12.pdf','v13.pdf','第12版.xlsx','V2.5.docx','v12345678901234567890.xlsx'].map(end => '华东区域采购合同补充协议' + 'ABC'.repeat(20) + end);
    createRoot(document.querySelector('main')).render(<>
      {names.map(name => <div key={name} className="pb-fname"><FileLabel name={name}/></div>)}
      <div className="kb-detail">
        <Answer text={'核对付款凭证 [1]。' + 'A'.repeat(170)} max={1} onCite={n => document.title=String(n)} />
        <blockquote className="kb-quote">{'原文' + '123456'.repeat(35)}</blockquote>
      </div>
    </>);
  ` },
  bundle: true, write: false, platform: 'browser',
  define: { 'process.env.SUKU_DEFAULT_THEME': '"standard"' },
});
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 420, height: 860 } });
  await page.setContent('<main style="width:300px;margin:12px"></main>');
  for (const sheet of ['styles','knowledge','v5','clue','theme/hazard'])
    await page.addStyleTag({ path: 'src/renderer/' + sheet + '.css' });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.locator('.kb-answer').waitFor({ timeout: 5000 });
  for (const theme of ['standard','hazard-dark','hazard-light']) {
    for (const zoom of [1,1.25]) {
      const results = await page.evaluate(({ theme, zoom }) => {
        document.documentElement.dataset.theme = theme;
        document.querySelector('main').style.zoom = zoom;
        const answer = document.querySelector('.kb-answer');
        const labels = [...document.querySelectorAll('.file-label')];
        labels.forEach(label => { label.parentElement.style.width = '160px'; });
        return {
          size: getComputedStyle(answer).fontSize,
          suffixes: labels.map(label => label.lastElementChild.textContent),
          preserved: labels.every(label => label.textContent === label.title),
          fits: [...labels, ...labels.map(el => el.lastElementChild), answer, document.querySelector('.kb-quote'),
            document.querySelector('.kb-detail')].every(el => el.scrollWidth <= el.clientWidth + 1),
        };
      }, { theme, zoom });
      assert.deepEqual(results, {size:'15px',suffixes:['v12.pdf','v13.pdf','第12版.xlsx','V2.5.docx','v12345678901234567890.xlsx'],preserved:true,fits:true});
    }
    if (process.env.READING_CAPTURE) await page.screenshot({path: process.env.READING_CAPTURE + theme + '.png'});
  }
  await page.getByRole('button', { name: '查看出处 1' }).press('Enter');
  assert.equal(await page.title(), '1');
  console.log('PASS: reading, citations, filename suffixes, three themes, 100% and 125% CSS zoom');
} finally {
  await browser.close();
}
