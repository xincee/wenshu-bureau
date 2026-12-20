import React from 'react';
import {Modal} from '../../src/renderer/ui';
export function ReviewPrint({groups,close}:any){
 function print(){
  document.getElementById('ws-print-only')?.remove();
  const copy=document.querySelector('.ws-print-preview')!.cloneNode(true) as HTMLElement;
  copy.id='ws-print-only';document.body.append(copy);
  window.addEventListener('afterprint',()=>copy.remove(),{once:true});
  window.print();
 }
 return <Modal title="单据核对单 · 打印预览" width={860} onClose={close} footer={<><button className="btn" onClick={close}>取消</button><button className="btn btn-primary" onClick={print}>打印核对单</button></>}>
 <div className="ws-print-preview"><h2>单据核对单</h2><p>{new Date().toLocaleDateString()}　共 {groups.length} 组 · 按当前筛选生成，识别结果仅供核对</p>
 <table><thead><tr><th>单号</th><th>资料类型</th><th>核对事项</th><th>处理记录</th></tr></thead>
 <tbody>{groups.map((g:any,i:number)=><tr key={i}><td>{g.number||'未识别'}</td><td>{g.items.map((d:any)=>d.type).join('、')}</td><td>{g.tags.join('、')||'常规核对'}</td><td>□ 已核对</td></tr>)}</tbody></table>
 <p>核对人 ______________　　　 日期 ______________</p></div></Modal>
}
