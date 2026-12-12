import {expect,it} from 'vitest';
import type {Material} from '../src/core/lattice';
import {budgetLedger,categoryFor,sumYuan,templates} from '../src/core/budget-ledger';

const file=(id:number,body:string,code='P-1'):Material=>({
  id:'S'+id,layer:'选中',fileScope:'indexed',fileVersion:{id,revision:1},sensitive:true,
  text:'[文件卡] 报价.txt\n正文摘要：项目编号：'+code+'，'+body
});
const categories=templates['跨境电商'];
it('同编号同值自动去重，汇总行不参与计算，不同编号分别保留',()=>{
  const a=file(1,'采购单号A1预算6万元。采购单号A2预算4万元。采购合计预算10万元。');
  const b=file(2,'采购单号A1预算60000元。物流预算500.01元。');
  const [ledger]=budgetLedger([a,a,b],categories);
  expect(ledger.lines).toHaveLength(3);
  expect(ledger.lines[0].rows).toHaveLength(2);
  expect(ledger.breakdown).toEqual([{category:'采购',amount:'100000'},{category:'物流',amount:'500.01'}]);
  expect(ledger.total).toBe('100500.01');
});
it('同名同价无编号或不同版本等候确认，分类调整不改变总额',()=>{
  const sources=[file(1,'物流预算20元。采购预算10万元。'),file(2,'物流预算20元。采购预算12万元。')];
  const [ledger]=budgetLedger(sources,categories);
  expect(ledger.pending).toBe(2);
  expect(ledger.total).toBe('0');
  const [first,second]=ledger.lines;
  const choices={[first.key]:'all',[second.key]:'S2'};
  const [review]=budgetLedger(sources,categories,choices,{[second.key]:'包装'});
  expect(review.pending).toBe(0);
  expect(review.total).toBe('120040');
  expect(review.breakdown[1]).toEqual({category:'包装',amount:'120000'});
});
it('按项目隔离，跳过节选，跨类与不明事项待分类',()=>{
  const a=file(1,'采购物流预算16元。');
  const b=file(2,'甲预算10元。','P-2');
  expect(budgetLedger([a,b,{...a,truncated:true}],categories).map(l=>l.total)).toEqual(['16','10']);
  expect(categoryFor('采购物流',categories)).toBe('待分类');
  expect(categoryFor('甲',categories)).toBe('待分类');
  expect(sumYuan(['9007199254740992.31','0.69'])).toBe('9007199254740993');
});
it('允许与内置属性同名的自定义分类',()=>{expect(categoryFor('物流',['constructor'])).toBe('待分类');});
