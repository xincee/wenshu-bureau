import {it,expect} from 'vitest';
import {anchors,auditFinding,candidatePairs} from '../src/core/finding-audit';
import {sanitizeItemMeta,sha256Hex} from '../src/core/projects';
import type {Material,Finding} from '../src/core/lattice';

const a:Material={id:'S1',layer:'选中',text:'采购预算150万元。合同付款期限30天。',sensitive:true};
const b:Material={...a,id:'S2',text:'采购预算120万元。合同付款期限20天。'};
it('候选仅跨来源，金额和单位不能凭子串通过',()=>{
  expect(candidatePairs([a])).toEqual([]);
  expect(candidatePairs([a,b]).map(p=>p.topic)).toEqual(['预算','付款']);
  expect(anchors('同一句。再来。同一句。','同一句')).toEqual([0,7]);
  const r:Finding={model:'m',judgment:'采购预算50万元，货款150元',counter:'',check:'',evidence:'原文匹配',citations:[{ref:'S1',quote:'采购预算150万元'}]};
  expect(auditFinding(r,[a]).join()).toContain('50万元、150元');
  expect(auditFinding(r,[a],'采购预算150万元')).toEqual([]);
  expect(auditFinding(r,[{...a,truncated:true}])).toContain('仅有部分资料');
});
it('审核记录绑定快照，原稿与人工修订分开，拒绝损坏或重复记录',()=>{
  const meta={derivedKind:'synthesis',latticeSnapshot:'原稿',findingReviews:{digest:sha256Hex('原稿'),entries:[
    {index:0,action:'修改',text:'人工稿'},{index:0,action:'驳回',text:''},{index:-1,action:'采纳',text:''}]}};
  expect(sanitizeItemMeta(meta)?.findingReviews?.entries).toEqual([meta.findingReviews.entries[0]]);
  expect(sanitizeItemMeta({...meta,latticeSnapshot:'另一个原稿'})?.findingReviews).toBeUndefined();
});

import {Store} from '../src/core/store';
import {WASM} from './helpers';
import {projectTemplates} from '../src/core/document-templates';
import {createProject,deleteProject} from '../src/core/projects';
it('文档模板按项目保存，内置模板不可覆盖，归档后不可修改',async()=>{
  const db=await Store.open(null,WASM);
  const id=createProject(db,'甲').id, b=createProject(db,'乙').id;
  const draft={name:'采购清单',roles:['单价','批次']};
  expect(projectTemplates(db,id,draft)).toEqual([draft]);
  expect(projectTemplates(db,b)).toEqual([]);
  expect(()=>projectTemplates(db,id,{...draft,name:'合同'})).toThrow();
  db.run("UPDATE projects SET status='archived' WHERE id=?",[id]);
  expect(()=>projectTemplates(db,id,{...draft,roles:null})).toThrow();
  deleteProject(db,id);
  expect(db.getKv('document.templates.'+id)).toBeUndefined();
});
