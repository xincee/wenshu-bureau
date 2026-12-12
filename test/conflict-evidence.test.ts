import {it,expect} from 'vitest';
import {latticeRequest} from '../src/core/lattice-service';
import type {Material,Preview,Report,Run} from '../src/core/lattice';
import {conflictCoverage} from '../src/core/conflict-evidence';

const materials:Material[]=['15万元','170000元','999万元'].map((amount,i)=>({
  id:'S'+(i+1),sensitive:true,layer:'选中',fileScope:'indexed',fileVersion:{id:i+1,revision:1},
  card:'private_card_'+i,text:'[文件卡] 合同.txt\n正文摘要：项目编号：P-43，甲预算'+amount+'。乙交付日2027-01-0'+(i+1)+'。'
}));
const pre:Preview={materials,hash:'h',models:[],drafts:[],local:false,authorized:true,ready:true,
  budget:5000,host:'cloud',model:'test',sourceHash:'s',omitted:0};
const run:Run={hash:'h',ids:[],question:'',include:['S1','S2'],confirmed:['S1','S2'],grant:false};
it('仅格栅核查已授权的跨文件分歧，保留原句编号',()=>{
  const request=latticeRequest(pre,{...run,indexed:true});
  const payload=JSON.parse(request.messages[1].content);
  expect(payload.crossChecks).toEqual([{kind:'预算',refs:['S1.1','S2.1']},{kind:'排期',refs:['S1.2','S2.2']}]);
  expect(JSON.stringify(request.messages)).not.toMatch(/999万元|private_card|S3/);
  expect(JSON.parse(latticeRequest(pre,run).messages[1].content).crossChecks[0].refs).toEqual(['S1','S2']);
  expect(()=>latticeRequest(pre,{...run,confirmed:['S1']})).toThrow(/敏感/);
  for(const input of [{...run,mode:'ordinary' as const},{...run,extract:true},{...run,include:['S1']}])
    expect(JSON.stringify(latticeRequest(pre,input).messages)).not.toContain('crossChecks');
});
it('逐条核对各方完整引文，不能以片段或错引代替',()=>{
  const report:Report={sources:materials.slice(0,2),key:'test',models:[],question:'',summary:'',disagreement:'',sourceHash:'',
    rows:[{model:'a',check:'',judgment:'待查',counter:'',evidence:'原文匹配',
      citations:[{ref:'S1',quote:'甲预算15万元'},{ref:'S2',quote:'170000元'}],
      counterCitations:[{ref:'S2',quote:'乙交付日2027-01-02'}]}]};
  expect(conflictCoverage(report).map(g=>g.missing)).toEqual([['S2'],['S1']]);
  report.rows[0].citations.push({ref:'S2',quote:'甲预算170000元'});
  expect(conflictCoverage(report)[0].missing).toEqual([]);
  expect(conflictCoverage({...report,mode:'ordinary'})).toEqual([]);
});
