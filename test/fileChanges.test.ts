import { expect, it } from 'vitest';
import { localFileLabels, previewScope } from '../src/renderer/fileChanges';
import type { Material } from '../src/core/lattice';

const file = (card:string):Material => ({id:'S'+card,card,layer:'选中',text:'测试',sensitive:true,fileScope:'indexed'});

it('distinguishes same names across Windows and macOS without adding paths to materials', () => {
  const paths = ['C:\\private\\报价\\同名.txt','/private/复核/同名.txt','/private/报价/同名.txt'];
  const materials = paths.map((_,i)=>file(String(i)));
  const original = JSON.stringify(materials);
  const labels = localFileLabels(materials,id=>({fileId:Number(id),fileName:'同名.txt',filePath:paths[Number(id)]}));
  expect([...labels.values()]).toEqual(['同名.txt · 报价 · 文件 #0','同名.txt · 复核','同名.txt · 报价 · 文件 #2']);
  expect(JSON.stringify(materials)).toBe(original);
  expect(localFileLabels([file('1')],()=>({fileId:1,fileName:'同名.txt',filePath:paths[1]})).get('1')).toBe('同名.txt');
});

it('distinguishes unavailable, partial and paired previews', () => {
  expect(previewScope({...file('1'),fileScope:'unavailable'})).toBe('无可用正文');
  expect(previewScope({...file('1'),fileScope:'excerpt'})).toBe('仅正文开头');
  expect(previewScope({...file('1'),focusAt:100,compareAt:500})).toBe('双段对照');
});
