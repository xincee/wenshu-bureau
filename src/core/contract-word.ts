import {AlignmentType,Document,Footer,ImageRun,Packer,PageNumber,Paragraph,TextRun} from 'docx';
import type {Company} from './company-form';
import type {ContractType,ContractDraft} from './contract-draft';
const templateClauses:Record<ContractType,string[]> = {
  销售合同:['卖方交付下列商品，买方按约定价款支付货款。','双方按下列安排办理交货和结算。交接记录载明实收品名及数量。','买方按约定标准核验商品；发现数量或质量问题时，记录对应批次及差异。'],
  采购合同:['采购方订购下列物品，供货方按约定规格和数量供货。','供货方按约定时间、地点交货，采购方按约定条件办理结算。','双方依据约定标准办理验收，验收记录列明实收数量及待处理事项。'],
  委托加工合同:['委托方委托加工方完成下列加工任务，加工方按约定的技术要求制作成果。','双方按下列分工提供材料，确认样品及技术资料，并约定成果权属。','加工方交付加工成果，委托方按约定验收并支付加工报酬。'],
  服务合同:['服务方按下列范围提供服务，交付双方约定的工作成果。','双方以约定期限、地点及验收方式确认服务完成情况。','委托方依约支付服务报酬；成果的使用及权属按下列约定执行。'],
  保密协议:['披露方为下列目的向接收方提供信息；受保护的信息及例外范围由双方列明。','接收方仅在约定范围内使用保密信息，并按约定控制接触人员、保管载体。','接收方在约定保密期限内履行义务，并依下列要求返还或销毁资料。'],
  租赁合同:['出租方将下列租赁物交由承租方使用，承租方按约定用途使用。','双方办理交付时核对租赁物的状态、数量及随附物品。','承租方按约定支付租金。双方按下列分工维护租赁物，并在租赁结束时办理返还。'],
  运输合同:['托运方交运下列货物，承运方按约定路线运输。','承运方按约定将货物交付收货人，交接时核对货物数量和外观状况。','双方按下列标准结算运费。'],
  合作协议:['双方就下列项目开展合作，合作范围和期限以本条记载为准。','各方按约定分工履行职责，并交付各自负责的成果。','双方按下列约定分担费用、处理成果权属并办理合作退出事项。'],
};
export function contractWord(d:ContractDraft,company?:Company) {
  const text=(s:string,bold=false)=>new TextRun({text:s,bold,font:'宋体',color:'202020',size:22});
  const paragraph=(s:string)=>new Paragraph({spacing:{after:90,line:330},children:[text(s)]});
  const field=(name:string)=>d.fields[name]||'________________';
  const party=(name:string)=>name+(d.fields[name+'角色']?'（'+d.fields[name+'角色']+'）':'')+'：'+field(name);
  const children:Paragraph[]=[];
  if(company?.logo?.startsWith('data:image/png;base64,'))children.push(new Paragraph({alignment:AlignmentType.CENTER,children:[new ImageRun({type:'png',data:Buffer.from(company.logo.split(',')[1],'base64'),transformation:{width:108,height:36}})]}));
  if(company?.name)children.push(new Paragraph({alignment:AlignmentType.CENTER,children:[text(company.name)]}));
  children.push(new Paragraph({alignment:AlignmentType.CENTER,spacing:{before:120,after:220},children:[new TextRun({text:d.type,font:'宋体',size:36,bold:true})]}),
    paragraph('合同编号：'+field('合同编号')+'　　签订日期：'+field('签订日期')),
    paragraph(party('甲方')+'　　住所：'+field('甲方地址')),paragraph(party('乙方')+'　　住所：'+field('乙方地址')),
    paragraph('双方就下列事项约定如下。'));
  const numbers=['一','二','三','四','五','六','七','八'];
  for(const [index,[title,...labels]] of d.groups.entries()){
    children.push(new Paragraph({keepNext:true,spacing:{before:180,after:90},children:[text('第'+numbers[index]+'条　'+title,true)]}));
    const sentence=templateClauses[d.type][index];
    if(sentence)children.push(paragraph(sentence));
    for(const [i,label] of labels.entries())children.push(paragraph((index+1)+'.'+(i+1)+'　'+label+'：'+field(label)));
  }
  children.push(new Paragraph({keepNext:true,spacing:{before:260,after:160},children:[text('签署栏',true)]}),
    paragraph('甲方（签字或盖章）：________________　　乙方（签字或盖章）：________________'),
    paragraph('签署日期：________________　　　　　签署日期：________________'));
  return Packer.toBuffer(new Document({creator:'Vektor',title:d.type,sections:[{properties:{page:{size:{width:11906,height:16838},margin:{top:1200,bottom:1200,left:1350,right:1350}}},
    footers:{default:new Footer({children:[new Paragraph({alignment:AlignmentType.CENTER,children:[text('合同草稿　·　'),new TextRun({children:[PageNumber.CURRENT]})]})]})},children}]}));
}
