import { expect, it } from 'vitest';
import { fileParts } from '../src/renderer/FileLabel';

it.each([
  ['客户协议v12.pdf', '客户协议', 'v12', '.pdf'],
  ['客户协议第13版.xlsx', '客户协议', '第13版', '.xlsx'],
  ['说明（V2.1）.docx', '说明（', 'V2.1）', '.docx'],
  ['甲乙👩‍💻12345.txt', '甲乙', '👩‍💻12345', '.txt'],
  ['资料', '', '资料', ''],
  ['.env', '', '', '.env'],
])('preserves the original filename and graphemes for %s', (name, prefix, end, ext) => {
  const parts = fileParts(name);
  expect(parts).toEqual([prefix, end, ext]);
  expect(parts.join('')).toEqual(name);
});
