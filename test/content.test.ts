import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { Store, loadSql } from '../src/core/store';
import { scanRoot } from '../src/core/indexer';
import {
  ContentIndex, fileTextInfo, cleanOcrText, contentJobKind, decodeText, looksScanned, extractDocText, makeSnippet, normalizeText, officeText, ooxmlText, MAX_TEXT_CHARS,
} from '../src/core/content';
import { makeTree, tmpDir, WASM } from './helpers';

const docx = (paras: string[]) =>
  zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8(`<?xml version="1.0"?><w:document><w:body>${paras.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`),
    'word/header1.xml': strToU8('<w:hdr><w:p><w:r><w:t>页眉 Rayone</w:t></w:r></w:p></w:hdr>'),
  });
const xlsx = () =>
  zipSync({
    'xl/sharedStrings.xml': strToU8('<sst><si><t>型号</t></si><si><r><t>18</t></r><r><t>寸 轮毂</t></r></si><si><t>沙特 &amp; 阿联酋</t></si></sst>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="inlineStr"><is><t>FOB 价格</t></is></c><c><v>123</v></c></row></sheetData></worksheet>'),
  });
const pptx = () =>
  zipSync({
    'ppt/slides/slide2.xml': strToU8('<p:sld><a:p><a:r><a:t>第二页 装车流程</a:t></a:r></a:p></p:sld>'),
    'ppt/slides/slide1.xml': strToU8('<p:sld><a:p><a:r><a:t>中东展会</a:t></a:r></a:p></p:sld>'),
  });

describe('text extraction', () => {
  it('docx / xlsx / pptx text in reading order with entities decoded', () => {
    expect(normalizeText(officeText(docx(['销售合同', '买方：沙特ABC公司 &lt;KSA&gt;']), 'docx'))).toBe('销售合同\n买方：沙特ABC公司 <KSA>\n页眉 Rayone');
    expect(normalizeText(officeText(xlsx(), 'xlsx'))).toBe('型号\n18寸 轮毂\n沙特 & 阿联酋\nFOB 价格');
    expect(normalizeText(officeText(pptx(), 'pptx'))).toBe('中东展会\n第二页 装车流程');
    expect(ooxmlText('<w:p><w:r><w:t>a</w:t></w:r><w:tab/><w:r><w:t>b</w:t></w:r></w:p>')).toBe('ab\n');
  });

  it('plain text in UTF-8, UTF-8 BOM, UTF-16 and GB18030', () => {
    expect(decodeText(new Uint8Array(Buffer.from('沙特装车', 'utf8')))).toBe('沙特装车');
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from('数据', 'utf8')]))).toBe('数据');
    expect(decodeText(new Uint8Array([0xff, 0xfe, ...Buffer.from('数据', 'utf16le')]))).toBe('数据');
    // "沙特" in GBK / GB18030
    expect(decodeText(new Uint8Array([0xc9, 0xb3, 0xcc, 0xd8]))).toBe('沙特');
  });

  it('normalises whitespace, strips control characters and caps the length', () => {
    expect(normalizeText('  a \t b\u0000c\n\n\n d  ')).toBe('a b c\nd');
    expect(normalizeText('x'.repeat(MAX_TEXT_CHARS + 10))).toHaveLength(MAX_TEXT_CHARS);
  });

  it('job kinds depend on the folder mode', () => {
    expect(contentJobKind('pdf', 'off')).toBeNull();
    expect(contentJobKind('PDF', 'text')).toBe('pdf');
    expect(contentJobKind('docx', 'text')).toBe('doc');
    expect(contentJobKind('jpg', 'text')).toBeNull();
    expect(contentJobKind('jpg', 'ocr')).toBe('image');
    expect(contentJobKind('heic', 'ocr')).toBeNull();
  });

  it('snippets show the first hit with context', () => {
    expect(makeSnippet('甲方：某某贸易有限公司。乙方：沙特ABC公司，轮毂规格 18 寸，FOB 宁波。', ['abc'], 6)).toBe('…。乙方：沙特ABC公司，轮毂规…');
    expect(makeSnippet('nothing here', ['沙特'])).toBeNull();
  });
});

describe('OCR clean-up', () => {
  it('joins spaced Chinese characters, keeps English words apart, drops noise lines', () => {
    expect(cleanOcrText('销 售 合 同\n买 方 ： 沙 特 ABC 公 司\n| ~ .\n规格 18 寸 Forged Wheel\n')).toBe('销售合同\n买方：沙特 ABC 公司\n规格 18 寸 Forged Wheel');
    expect(cleanOcrText(' ; , \n\n')).toBe('');
    expect(cleanOcrText('检验结论 : 合格')).toBe('检验结论：合格');
  });
  it('NFKC: radicals and full-width forms from PDF text layers become searchable', () => {
    expect(normalizeText('买⽅：沙特ＡＢＣ公司 １８⼨，')).toBe('买方：沙特ABC公司 18寸，');
  });
  it('detects scanned PDFs from a thin text layer', () => {
    expect(looksScanned('', 3)).toBe(true);
    expect(looksScanned('  1  ', 1)).toBe(true);
    expect(looksScanned('销售合同 买方：沙特ABC公司 规格：18寸 锻造轮毂', 1)).toBe(false);
    expect(looksScanned('x', 0)).toBe(false);
  });
});

describe('content index + search', () => {
  it('extracts files, searches document text through store.query and returns highlighted snippets; removal follows the index', async () => {
    const root = path.join(tmpDir(), 'lib');
    fs.mkdirSync(root);
    makeTree(root, { 'a.txt': '这是一份关于 Saudi 客户 18寸 轮毂 的报价说明', 'b.txt': '无关内容' });
    fs.writeFileSync(path.join(root, '合同.docx'), docx(['销售合同', '买方：沙特ABC公司', '规格：18寸 锻造轮毂']));
    fs.writeFileSync(path.join(root, '报价.xlsx'), xlsx());
    const store = await Store.open(null, WASM);
    const content = await ContentIndex.open(null, WASM);
    store.content = content;
    const r = store.addRoot(root, 'readonly', undefined, 'text');
    await scanRoot(store, r);
    for (const f of store.query({ allVersions: true })) {
      content.set(f.id, await extractDocText(f.path, f.ext), 'text');
    }
    const hits = store.query({ q: '18寸' });
    expect(hits.map((h) => h.name).sort()).toEqual(['a.txt', '合同.docx', '报价.xlsx']);
    expect(hits.find((h) => h.name === '合同.docx')!.snippet).toContain('18寸 锻造轮毂');
    // Two terms: each must match somewhere (name, tag, field or content).
    expect(store.query({ q: '沙特 锻造' }).map((h) => h.name)).toEqual(['合同.docx']);
    expect(store.query({ q: 'saudi' }).map((h) => h.name)).toEqual(['a.txt']);
    // Name matches still carry no snippet; content search can be turned off.
    expect(store.query({ q: 'xlsx' })[0].snippet).toBeUndefined();
    expect(store.query({ q: '锻造', content: false })).toHaveLength(0);
    // LIKE wildcards in the query are literal.
    expect(store.query({ q: '%' })).toHaveLength(0);

    const docId = hits.find((h) => h.name === '合同.docx')!.id;
    fs.unlinkSync(path.join(root, '合同.docx'));
    await scanRoot(store, store.getRoot(r.id)!);
    expect(content.get(docId)).toBeUndefined();
  });

  it('persists to its own file and survives a damaged file', async () => {
    const dir = tmpDir();
    const p = path.join(dir, 'content.db');
    const c = await ContentIndex.open(p, WASM);
    c.set(1, '你好 world', 'text');
    c.close();
    const again = await ContentIndex.open(p, WASM);
    expect(again.search('WORLD')).toEqual([1]);
    expect(again.count()).toBe(1);
    fs.writeFileSync(p, 'garbage');
    const fresh = await ContentIndex.open(p, WASM);
    expect(fresh.count()).toBe(0);
  });
});

it('treats damaged clue metadata as a cache miss and preserves other content', async () => {
  const p = path.join(tmpDir(), 'content.db');
  const index = await ContentIndex.open(p, WASM);
  index.set(1, 'fallback', 'text');
  for (const id of [1, 2, 3]) index.setClueText(id, 'v1', { text: 'source', pageStarts: [0] });
  index.close();
  const SQL = await loadSql(WASM);
  const db = new SQL.Database(fs.readFileSync(p));
  db.run('UPDATE clue_texts SET pages = ? WHERE file_id = 1', ['{']);
  db.run('UPDATE clue_texts SET pages = ? WHERE file_id = 2', ['{"pageStarts":"bad"}']);
  fs.writeFileSync(p, db.export());
  db.close();
  const reopened = await ContentIndex.open(p, WASM);
  try {
    expect(reopened.getClueText(1, 'v1')).toBeUndefined();
    expect(reopened.getClueText(2, 'v1')).toBeUndefined();
    expect(reopened.get(1)?.text).toBe('fallback');
    expect(reopened.getClueText(3, 'v1')).toEqual({ text: 'source', pageStarts: [0] });
  } finally { reopened.close(); }
});

it('skips empty cleanups but persists deletions from either index across batches', async () => {
  const p = path.join(tmpDir(), 'content.db');
  const index = await ContentIndex.open(p, WASM);
  index.remove([99]);
  index.clear();
  index.save();
  expect(fs.existsSync(p)).toBe(false);
  index.set(1, 'body', 'text');
  index.setClueText(701, 'v1', { text: 'source' });
  index.save();
  index.remove(Array.from({ length: 600 }, (_, i) => i + 1));
  index.save();
  const snapshot = await ContentIndex.open(p, WASM);
  expect(snapshot.ids()).toEqual([]);
  expect(snapshot.clueIds()).toEqual([701]);
  snapshot.close();
  index.remove([701]);
  index.close();
  const reopened = await ContentIndex.open(p, WASM);
  expect(reopened.clueIds()).toEqual([]);
  reopened.close();
});

it('checks indexed bodies in batches without counting missing or whitespace-only documents', async () => {
  const index = await ContentIndex.open(null,WASM);
  try {
    index.set(1,'有效内容','text');
    index.set(2,'  \n  ','text');
    index.set(601,'另一批正文','ocr');
    expect(index.withText([])).toEqual(new Set());
    expect(index.withText(Array.from({length:601},(_,i)=>i+1))).toEqual(new Set([1,601]));
    expect(index.withText([2,4,4])).toEqual(new Set());
  } finally { index.close(); }
});

it('separates cached text, disabled indexing, unsupported formats and extraction results', () => {
  expect(fileTextInfo('txt','ok','text',true,'offline',false)).toMatchObject({indexed:true,label:'仅有缓存正文'});
  expect(fileTextInfo('txt','ok','text',false,'ok',false).indexed).toBe(false);
  expect(fileTextInfo('txt',null,'text',true,'ok',false).label).toBe('等待提取');
  expect(fileTextInfo('txt',null,'text',false,'ok',true).label).toBe('索引已暂停');
  expect(fileTextInfo('jpg',null,'text',false,'ok',false).label).toBe('需文字识别');
  expect(fileTextInfo('jpg',null,'off',false,'ok',false).label).toBe('未开启正文索引');
  expect(fileTextInfo('foo',null,'ocr',false,'ok',false).label).toBe('格式暂不支持');
  expect(fileTextInfo('txt',null,'text',false,'missing',false).label).toBe('找不到原件');
  for (const status of ['empty','error','skipped','unsupported']) {
    expect(fileTextInfo('txt',status,'text',true,'ok',false).indexed).toBe(false);
  }
});

it('offers local retries only for reachable, eligible files outside the active queue', () => {
  for (const status of ['empty','error','ok']) {
    expect(fileTextInfo('txt',status,'text',false,'ok',false).canRetry).toBe(true);
    expect(fileTextInfo('txt',status,'text',false,'ok',true).canRetry).toBeFalsy();
    expect(fileTextInfo('txt',status,'text',false,'offline',false).canRetry).toBeFalsy();
    expect(fileTextInfo('txt',status,'off',false,'ok',false).canRetry).toBeFalsy();
  }
  expect(fileTextInfo('txt','ok','text',true,'ok',false).canRetry).toBeFalsy();
  expect(fileTextInfo('txt',null,'text',false,'ok',false).canRetry).toBeFalsy();
});
