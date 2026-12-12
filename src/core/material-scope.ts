import type {Material} from './lattice';
export const fileCoverage = {
  missing: '文件不在索引中，请重新添加',
  unavailable: '未取得正文，请检查文件并更新资料',
  metadata: '备注或标签过长，请缩短后更新资料',
  focused: '正文开头和问题相关片段，未覆盖全文',
  unmatched: '后文未匹配到问题关键词，仅分析开头',
  excerpt: '仅正文开头，末尾未纳入',
  indexed: '已提取的正文',
};
export function usableMaterial(m: Material) {
  return !m.fileScope || m.fileScope === 'focused' || m.fileScope === 'unmatched' || m.fileScope === 'excerpt' || m.fileScope === 'indexed';
}
export function coverageLabel(m: Material) {
  if (!m.fileScope) return '';
  if (m.compareAt && m.focusAt) {
    const positions = [m.focusAt, m.compareAt].sort((a, b) => a - b);
    return '双段对照 · 处理后正文第 ' + positions.join('、') + ' 位起，未覆盖全文';
  }
  return fileCoverage[m.fileScope] + (m.focusAt ? ' · 相关片段从处理后正文第 ' + m.focusAt + ' 位起' : '');
}

export function materialScope(m:Material){
  const available=m.layer!=='问题' && usableMaterial(m);
  const incomplete=!!m.position?.incomplete;
  const excerpt=!!(m.truncated || m.text.includes('【中间省略】') || (m.fileScope && m.fileScope!=='indexed'));
  const detail=coverageLabel(m);
  const labels=[detail];
  if(available && excerpt && (!m.fileScope || m.fileScope==='indexed')) labels.push('已截取片段');
  if(available && incomplete) labels.push('索引可能缺页或截断');
  return {available,partial:available && (excerpt || incomplete),incomplete,excerpt,label:labels.filter(Boolean).join(' · ')};
}

export function scopeWarnings(sources:Material[]){
  const partial:Material[]=[],missing:Material[]=[];
  for(const source of sources){
    if(source.layer==='问题'||source.layer==='自定义模型') continue;
    const scope=materialScope(source);
    if(!scope.available) missing.push(source);
    else if(scope.partial) partial.push(source);
  }
  return {partial,missing};
}

// Count saved file identities, never infer independence from path, wording or card ID.
export function fileGroups(sources:Material[]){
  const files=new Map<number,Material[]>();
  const seen=new Set<string>();
  for(const s of sources){
    const id=s.fileVersion?.id;
    if(!id || s.layer==='问题' || s.layer==='自定义模型' || seen.has(s.id)) continue;
    seen.add(s.id);
    if(!files.has(id)) files.set(id,[]);
    files.get(id)!.push(s);
  }
  return [...files.values()];
}

export function fileCountLabel(sources:Material[]){
  const groups=fileGroups(sources);
  const refs=groups.reduce((n,g)=>n+g.length,0);
  return refs?'文件 '+groups.length+' 个 · 文件片段 '+refs+' 个':'';
}
