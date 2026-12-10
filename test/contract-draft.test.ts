import {expect,it} from 'vitest';
import {contractDraft,contractTypes} from '../src/core/contract-draft';
import {enrichContract} from '../src/core/contract-extract';
import {contractWord} from '../src/core/contract-word';
import {unzipSync,strFromU8} from 'fflate';
it.each(contractTypes)('renders an editable unsigned %s with type-specific fields',async type=>{
  const d=contractDraft('甲方：甲公司，乙方：乙公司',type);
  const xml=strFromU8(unzipSync(await contractWord(d))['word/document.xml']);
  expect(xml).toContain(type);expect(xml).toContain(d.groups[0][1]);expect(xml).toContain('甲公司');expect(xml).toContain('签署栏');
});
it('leaves conflicting terms open and only accepts model supplements quoted from the source',async()=>{
  const source='采购合同，买方：甲公司，卖方：乙公司，合同总额：2,500 元\n总价：3,000 元\n交期30天。货物须逐件检验';
  const d=contractDraft(source);expect(d.conflicts['合同总额']).toEqual(['2,500 元','3,000 元']);
  expect(d.fields['合同总额']).toBeUndefined();expect(d.fields['交付期限']).toBe('30天');expect(d.fields['甲方']).toBe('甲公司');
  await enrichContract(d,source,async()=>JSON.stringify({'合同总额':'3,000 元','质量要求':'货物须逐件检验','付款方式':'七日内转账'}));
  expect(d.fields['质量要求']).toBe('货物须逐件检验');expect(d.fields['付款方式']).toBeUndefined();expect(d.fields['合同总额']).toBeUndefined();
});
