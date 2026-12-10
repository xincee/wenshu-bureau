import type {ContractType} from './contract-draft';
import {decisionOptions, flipThreshold, scoreEvidence, weightedTotals, type Decision} from './decision';
import type {Board} from './projects';
import type {InvoiceDirection} from './invoices';

export const officeSkillNames = {create_contract:'合同制作',create_form:'制表', archive_invoices:'发票归档', analyze_decision:'决策分析'} as const;
export type OfficeSkill = keyof typeof officeSkillNames;
export interface SkillInput {
  contractType?:ContractType; skill:OfficeSkill|'auto'; instruction:string; source:string; company:string; direction:InvoiceDirection;
  projectId:number; files:{path:string;ocr:string}[];
}
export interface SkillOutput {
  title:string; summary:string; contractFile?:string; formKey?:string; invoiceIds?:string[]; reportPath?:string; modelNote?:string;
}

export function localSkill(input:SkillInput):OfficeSkill {
  if(input.skill!=='auto') {
    if(!Object.hasOwn(officeSkillNames,input.skill)) throw Error('未知办公技能');
    return input.skill;
  }
  const text=input.instruction.trim()||input.source;
  if(/(?:分析|比较|评估|决策|假设验证)/.test(text)) return 'analyze_decision';
  if(/制表|填表|表格|报销单|申请单|请购单|审批单|登记表|做.*表/.test(text)) return 'create_form';
  if(input.contractType || /合同|保密协议|合作协议/.test(text)) return 'create_contract';
  if(input.files.length || /归档.*发票|发票.*归档/.test(text)) return 'archive_invoices';
  if(input.projectId) return 'analyze_decision';
  throw Error('请选择技能，或说明要制作哪张表、归档哪些发票或分析什么决策');
}

type Assumption = {text:string;impact:string;risk:string};
function parseAssumption(line:string):Assumption {
  const level=(label:string)=>line.match(new RegExp(label+'\\s*[：:=]?\\s*([高中低])'))?.[1]||'待评估';
  return {text:line, impact:level('影响'), risk:level('风险')};
}
function rank(a:Assumption) {
  const scale:Record<string,number>={高:3,中:2,低:1};
  return (scale[a.impact]||0)*(scale[a.risk]||0);
}
function verifyStep(text:string) {
  if(/成本|价格|报价|预算|费用/.test(text)) return '取同口径书面报价，核对费用范围和预算上限。';
  if(/交期|交货|产能|交付/.test(text)) return '取得排产承诺，并用最近同类订单的实际交期核对。';
  if(/销量|转化|客户|需求/.test(text)) return '用小批量试单或历史成交数据检验，再与预期比较。';
  return '列出可观察指标、通过阈值及证据来源，再做一次小规模验证。';
}
export function decisionReport(source:string, context?:{decision:Decision;board:Board;name:string}) {
  const lines=source.split(/[\n；;。]+/).map(s=>s.trim()).filter(Boolean);
  const h=lines.find(l=>/^(?:决策问题|问题|目标)[：:]/.test(l));
  const subject=context?.decision.question||h?.replace(/^[^：:]+[：:]/,'')||context?.name||lines[0];
  if(!subject) throw Error('请选择决策画布或输入决策资料');
  const out=['# '+subject,''];
  const assumptions=lines.filter(s=>/假设|预计|前提|预期|可能/.test(s));
  if(context) {
    const {decision:d,board}=context;
    const options=decisionOptions(board.items), ids=options.map(x=>x.id);
    out.push('## 画布方案');
    if(!options.length) out.push('尚未登记方案。');
    const totals=weightedTotals(d,ids);
    for(const [i,o] of options.entries()) {
      const row=totals[i], name=o.text||o.fileName||o.id;
      const label=(id:string)=>d.criteria.find(c=>c.id===id)?.name||id;
      const evidence=new Set(scoreEvidence(board,o.id).map(e=>e.id));
      const scores=Object.values(d.scores[o.id]||{});
      const backed=scores.filter(s=>s.evidenceEdgeIds.some(id=>evidence.has(id))).length;
      out.push('- '+name+'　'+(row.total===null?'评分待补':row.total.toFixed(2)+' / 10')+'；有引用依据 '+backed+'/'+scores.length+' 项评分'+
        (row.missing.length?'；缺少 '+row.missing.map(label).join('、'):'')+(row.vetoes.length?'；未达底线 '+row.vetoes.map(label).join('、'):''));
    }
    const flip=flipThreshold(d,ids);
    if(flip) out.push('敏感性：将「'+(d.criteria.find(c=>c.id===flip.criterionId)?.name||flip.criterionId)+'」权重从 '+flip.from.toFixed(1)+'% 调至 '+flip.to.toFixed(1)+'% 可使领先方案与另一方案持平。');
    assumptions.push(...board.items.filter(i=>i.meta?.role==='hypothesis'||i.meta?.role==='premise').map(i=>i.text||i.fileName||i.id));
    if(d.preMortem.length)out.push('事前风险：'+d.preMortem.join('；'));
    if(d.stopLoss.length)out.push('止损条件：'+d.stopLoss.join('；'));
  }
  if(!context) {
    const options=lines.filter(l=>/^(?:方案|选项|备选|供应商)[A-Z甲乙丙丁一二三四五0-9]([：:\s、]|$)/i.test(l));
    if(options.length) {
      out.push('','## 方案对照');
      const dimensions=[
        {name:'成本',keys:/成本|报价|单价|费用|预算/},
        {name:'交付',keys:/交期|交货|交付|工期/},
        {name:'质量',keys:/合格率|质保|良率|验收/},
      ];
      for(const option of options) {
        const [name,...rest]=option.split(/[：:]/);
        const clauses=rest.join('：').split(/[，,、]/).map(s=>s.trim());
        out.push('- '+name+'：'+dimensions.map(dim=>dim.name+' '+(clauses.filter(c=>dim.keys.test(c)).join('，')||'待补')).join('；'));
      }
      out.push('建议按相同采购数量、币种和交付条件核实缺项，再比较方案。');
    }
  }
  const facts=lines.filter(l=>l!==h&&!assumptions.includes(l));
  if(facts.length) out.push('','## 输入资料',...facts.map(l=>'- '+l));
  out.push('','## 假设验证顺序');
  const rows=[...new Set(assumptions)].map(parseAssumption).sort((a,b)=>rank(b)-rank(a));
  if(!rows.length)out.push('尚未标明假设。可写「假设：供应商可在 15 天内交付，影响高，风险中」。');
  for(const a of rows) out.push('- '+a.text+'（影响：'+a.impact+'，风险：'+a.risk+'）','  验证：'+verifyStep(a.text));
  return out.join('\n');
}
