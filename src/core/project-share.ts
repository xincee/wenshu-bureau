import {shareStats} from './share-stats';
import {budgetRows} from './budget-conflicts';
import {evidenceDependencies} from './evidence-dependencies';
import {auditFinding} from './finding-audit';
import {knowledgeWarnings} from './lattice-service';
import { createHash } from 'node:crypto';
import { Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun } from 'docx';
import { protect,readSnapshot,checkTasks,findingFollowup } from './lattice';
import { isDerivedCardStale,getBoard, getProject, getNote, noteFiles } from './projects';
import type { Store } from './store';

export interface SharePart {
  pending?:boolean;
  budget?:{key?:string;project?:string;yuan?:string};
  id: number;
  label: string;
  text: string;
  sensitive: boolean;
  endpoints?: number[];
  arrow?: string;
  link?: string;
}
export interface SharePreview {
  // Local guidance only. Never attach review notes to the document or diagram.
  reviewNotes?:Record<number,string>;
  hash: string;
  title: string;
  parts: SharePart[];
}
export interface ShareChoice {
  showBudget?:boolean;
  pendingConfirmed?:number[];
  acceptedOnly?:boolean;
  hash: string;
  include: number[];
  confirmed: number[];
  diagramToken?: string;
}

export function selectedParts(preview: SharePreview, choice: ShareChoice) {
  if (preview.hash !== choice.hash) throw Error('项目资料已变化，请重新预览');
  const selected = new Set(choice.include);
  const confirmed = new Set(choice.confirmed);
  const parts = preview.parts.filter(part => selected.has(part.id) &&
    (!part.endpoints || part.endpoints.every(id => selected.has(id))));
  if (!parts.length) throw Error('请至少选择一项内容');
  if (parts.some(part => part.sensitive && !confirmed.has(part.id))) throw Error('请逐项确认敏感内容');
  if(parts.some(p=>p.pending && !choice.pendingConfirmed?.includes(p.id))) throw Error('请逐项确认待复查内容');
  return parts;
}

// Construct a separate text-only input for both the document and its diagram. Do not pass source objects, paths,
// original metadata, image buffers or note links to the Word serializer.
export function projectShare(store: Store, id:number,acceptedOnly=false,
    content?:Pick<import('./content').ContentIndex,'textRevisions'>|null,showBudget=false): SharePreview {
  const project = getProject(store, id);
  if (!project) throw Error('项目不存在');
  const board=getBoard(store,id);
  const {items,edges,files}=board;
  const note = getNote(store, id).body;
  const references = noteFiles(store, id);
  const hash = createHash('sha256').update(JSON.stringify([project,items,edges,files,note,references,acceptedOnly])).digest('hex');
  const parts: SharePart[] = [];
  const aliases = new Map<string, string>();
  const identities = new Map<string, string>();
  const alias = (key: string, name: string) => {
    const code = identities.get(key) ?? '文件 ' + (identities.size + 1);
    identities.set(key, code);
    const normalized = name.normalize('NFKC');
    if (normalized) {
      const existing = aliases.get(normalized);
      aliases.set(normalized, existing && existing !== code ? '同名文件' : code);
    }
    return code;
  };
  for (const f of [...files, ...references]) alias('id:' + f.id, f.name);
  const fileCodes = new Map<string, string>();
  for (const card of items) {
    if (card.type !== 'file') continue;
    const key = card.fileId !== null ? 'id:' + card.fileId : 'path:' + (card.filePath || card.id);
    fileCodes.set(card.id, alias(key, card.fileName));
  }
  const names = [...aliases.keys()].sort((a, b) => b.length - a.length);
  const add = (label: string, raw: string, endpoints?: number[]) => {
    const original = raw.normalize('NFKC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/gu, '');
    let value = original.replace(/@\[[^\n]*?\]\(file:\d+\)/gu, '[引用文件]')
      .replace(/(?:https?:\/\/|file:\/\/|[A-Za-z]:[\\/]|\\\\|~?\/[a-zA-Z\p{Script=Han}_.-])[^\n，。；]*/giu, '[位置]')
      .replace(/(?:密码|密钥|password|token|secret|api.key)\s*[:=][^\n，。；]*/giu, '[凭据]')
      .replace(/(?:[¥$€]|人民币|USD|CNY)\s*[\d,.]+|[\d,.]+\s*(?:亿元|万元|元|美元|欧元)/giu, '[金额]');
    if (project.name) value = value.replaceAll(project.name.normalize('NFKC'), '[项目]');
    for (const name of names) value = value.replaceAll(name, '[' + aliases.get(name) + ']');
    const masked = protect(value, false);
    const part = {
      id: parts.length, label, text: masked.text, endpoints,
      sensitive: masked.sensitive || value !== original,
    };
    parts.push(part);
    return part.id;
  };
  const kbWarnings=knowledgeWarnings(store,items);
  const revisions=content?.textRevisions(files.filter(f=>f.textStatus==='ok').map(f=>f.id));
  const stale=new Set<string>();
  for(const item of items){
    const raw=item.meta?.latticeSnapshot;
    const report=raw && readSnapshot(raw);
    if(kbWarnings[item.id] || isDerivedCardStale(board,item) || (raw && (!report || report.sources.some(s=>
      s.fileVersion && (!s.fileVersion.revision || revisions?.get(s.fileVersion.id)!==s.fileVersion.revision))))) stale.add(item.id);
  }
  const pending=(id:number)=>{
    parts[id].pending=true;
    parts[id].label+=' · 待复查';
  };
  if (acceptedOnly) {
    const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
    const reviewNotes:Record<number,string>={};
    for (const item of items) {
      const review=item.meta?.findingReviews;
      if (!review) continue;
      const report=readSnapshot(item.meta?.latticeSnapshot??'');
      if (!report) continue;
      const tasks=checkTasks(board,item.id,report);
      const deps=evidenceDependencies(report);
      for (const entry of [...review.entries].sort((a,b)=>a.index-b.index)) {
        const row=report.rows[entry.index];
        if (!row || entry.action==='驳回') continue;
        const value=entry.action==='修改'?entry.text:row.judgment;
        if(!value.trim()) continue;
        const partId=add('已采纳判断 '+(parts.length+1)+(entry.action==='修改'?' · 人工修订':''),value);
        const task=tasks.find(t=>t.findings.includes(row));
        const followup=findingFollowup(task,row,value,stale.has(item.id));
        if(stale.has(item.id)||followup.label.includes('需复核')||followup.label.includes('重新核查')||
          followup.label==='人工核查 · 反驳'||followup.label==='人工核查 · 仍无法判断') pending(partId);
        if(showBudget && /预算/.test(value)){
          // Only an unchanged, unambiguous literal line may disclose an amount.
          const matches=row.citations.flatMap(c=>{
            const source=report.sources.find(s=>s.id===c.ref);
            if(!source || source.position?.incomplete || /薪酬|工资|薪资|奖金|工号|员工|身份证/.test(value)) return [];
            return budgetRows(source).filter(b=>! /合计|小计|总计|汇总|总额|总$|累计|总共|^项目$/.test(b.subject)
              && c.quote.includes(b.text) && source.text.includes(c.quote) && value.trim().replace(/[。.]$/,'')===b.text);
          });
          const b=matches[0];
          parts[partId].budget=matches.length===1?
            {key:digest(b.project+'|'+b.subject),project:digest(b.project),yuan:b.yuan}:{};
          parts[partId].sensitive=true;
        }
        const warnings=auditFinding(row,report.sources,value);
        const notes=[followup.label];
        if(followup.basis!==undefined && !followup.basis.trim() && !followup.pins?.length) notes.push('未填写核查依据');
        if(warnings.some(w=>w.startsWith('数值未核实'))) notes.push('有数值未在支持引文中找到');
        if(warnings.some(w=>!w.startsWith('数值未核实'))) notes.push('引文或资料范围需复核');
        if(deps.rows[entry.index].notes.length) notes.push('原稿有共用资料、重复引文或共同前提，请核对独立依据');
        reviewNotes[partId]=notes.join(' · ');
      }
    }
    return {title:'已采纳判断',reviewNotes,hash:createHash('sha256').update(JSON.stringify([hash,parts,showBudget])).digest('hex'),parts};
  }
  if (project.description?.trim()) add('项目说明', project.description);
  if (note.trim()) add('项目笔记', note);
  const ids = new Map<string, number>();
  for (const card of items) {
    if(card.meta?.orderDecision||card.meta?.comparison)continue;
    const kind = card.type === 'file' ? '文件' : card.type === 'frame' ? '分组' :
      card.type === 'knowledge' ? '知识' : card.meta?.latticeSnapshot ? '思维格栅' : '便签';
    const text = fileCodes.get(card.id) ?? card.text;
    if (text.trim()) {
      const n=add(kind+' · '+(ids.size+1),text);
      ids.set(card.id,n);
      if(card.meta?.revisionOf || stale.has(card.id) || (card.meta?.taskSource && stale.has(card.meta.taskSource))) pending(n);
    }
  }
  for (const edge of edges) {
    const from = ids.get(edge.from), to = ids.get(edge.to);
    if (from === undefined || to === undefined) continue;
    const arrow = edge.arrow === 'both' ? ' ↔ ' : edge.arrow === 'none' ? ' — ' : ' → ';
    const index = add('连线', edge.label || '', [from, to]);
    const part = parts[index];
    part.arrow = arrow.trim();
    part.link = part.text;
    part.text = parts[from].label + arrow + parts[to].label + (part.link ? '　' + part.link : '');
  }
  return { title: '项目分享', hash:createHash('sha256').update(JSON.stringify([hash,parts])).digest('hex'), parts };
}

export interface DiagramImage { png: Buffer; height: number }

export async function shareDocx(preview: SharePreview, choice: ShareChoice, images: DiagramImage[] = []) {
  const parts = selectedParts(preview, choice);
  const children = [new Paragraph({ heading: HeadingLevel.TITLE, text: preview.title })];
  if (!!choice.diagramToken !== !!images.length) throw Error('请重新预览关系图');
  const stats=choice.showBudget && choice.acceptedOnly?shareStats(parts):undefined;
  if(stats?.heading) for(const text of [stats.heading,...stats.bars]) children.push(new Paragraph({text}));
  for (const image of images) {
    children.push(new Paragraph({ children: [new ImageRun({
      type: 'png', data: image.png, transformation: { width: 580, height: Math.round(580 * image.height / 1800) },
    })] }));
  }
  for (const part of parts) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, text: part.label }));
    for (const line of part.text.split(/\r?\n/u)) {
      children.push(new Paragraph({ spacing: { line: 360, after: 100 }, children: [new TextRun({ text: line, size: 22 })] }));
    }
  }
  return Packer.toBuffer(new Document({ creator: 'Vektor', title: preview.title, sections: [{ children }] }));
}
