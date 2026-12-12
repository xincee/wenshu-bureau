import type { Material } from '../core/lattice';

type LocalCard = {fileId:number|null; fileName:string; filePath:string};

// Keep local disambiguation out of Material, which is also used for reports and model inputs.
export function localFileLabels(materials: Material[], lookup?: (card:string)=>LocalCard|undefined) {
  const labels = new Map<string,string>();
  const files = materials.flatMap(m => {
    const file = m.card && m.fileScope && lookup?.(m.card);
    if (!m.card || !file || !file.fileName) return [];
    const folder = file.filePath.split(/[\\/]/).at(-2) || '';
    return [{card:m.card, name:file.fileName, folder, id:file.fileId}];
  });
  for (const file of files) {
    const same = files.filter(f => f.name === file.name);
    let label = file.name;
    if (same.length > 1) {
      if (file.folder && !/^[A-Za-z]:$/.test(file.folder)) label += ' · ' + file.folder;
      if (!file.folder || /^[A-Za-z]:$/.test(file.folder) || same.some(f=>f.card !== file.card && f.folder === file.folder)) {
        if (file.id != null) label += ' · 文件 #' + file.id;
      }
    }
    labels.set(file.card,label);
  }
  return labels;
}

export function previewScope(m:Material) {
  if (m.compareAt && m.focusAt) return '双段对照';
  return m.fileScope ? {
    missing:'文件已移除', unavailable:'无可用正文', metadata:'仅文件信息',
    focused:'开头及匹配片段', unmatched:'仅开头，未匹配关键词', excerpt:'仅正文开头', indexed:'有可用正文',
  }[m.fileScope] : '未取得状态';
}
