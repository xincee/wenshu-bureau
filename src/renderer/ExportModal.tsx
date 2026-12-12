import React, { useEffect, useState } from 'react';
import type { SharePreview } from '../core/project-share';
import { api, type ProjectRec } from './api';
import { Icon, Modal, toast } from './ui';

export function ExportModal({ project, onClose, snapshot }: {
  project: ProjectRec; onClose: () => void; snapshot: () => Promise<string | null>;
}) {
  const [withDiagram, setWithDiagram] = useState(false);
  const [diagram, setDiagram] = useState<{ token: string; pages: string[] }>();
  useEffect(() => () => {
    if (diagram) void api.discardShareDiagram(diagram.token);
  }, [diagram]);
  const [acceptedOnly,setAcceptedOnly]=useState(false);
  const [archive, setArchive] = useState(false);
  const [thumbs, setThumbs] = useState(true);
  const [snap, setSnap] = useState(true);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<SharePreview>();
  const [include, setInclude] = useState<number[]>([]);
  const [final, setFinal] = useState(false);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    if (archive) return;
    let live = true;
    setPreview(undefined);
    setFinal(false);
    setError('');
    api.previewProjectShare(project.id,acceptedOnly).then(data => {
      if (!live) return;
      setInclude(data.parts.filter(p => !p.sensitive).map(p => p.id));
      setPreview(data);
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [project.id, archive, reload,acceptedOnly]);
  const chosen = new Set(include);
  const allowed = (p: SharePreview['parts'][number]) => !p.endpoints || p.endpoints.every(id => chosen.has(id));
  const selected = preview?.parts.filter(p => chosen.has(p.id) && allowed(p)) ?? [];
  const go = async () => {
    const choice = {
      acceptedOnly,hash: preview?.hash ?? '', include: selected.map(p => p.id),
      confirmed: selected.filter(p => p.sensitive).map(p => p.id),
    };
    setBusy(true);
    try {
      if (!archive && !final) {
        setDiagram(withDiagram ? await api.previewShareDiagram(project.id, choice) : undefined);
        setError('');
        setFinal(true);
        return;
      }
      if (!archive && withDiagram && !diagram) throw Error('请重新预览关系图');
      const file = archive
        ? await api.exportProject(project.id, { thumbnails: thumbs, snapshot: snap ? await snapshot() : null })
        : await api.saveProjectShare(project.id, { ...choice, diagramToken: diagram?.token });
      if (file) { toast('已导出：' + file, 'ok'); onClose(); }
    } catch (e) {
      setError(String(e));
      if (!archive) {
        if (final || String(e).includes('资料已变化')) setPreview(undefined);
        setFinal(false);
        setDiagram(undefined);
        setWithDiagram(false);
      }
    } finally { setBusy(false); }
  };
  return <Modal title={<><Icon name="word" /> 导出项目为 Word</>} width={660} className="project-export"
    onClose={() => { if (!busy) onClose(); }}
    footer={<>
      {!archive && final && <button className="btn" disabled={busy} onClick={() => { setFinal(false); setDiagram(undefined); }}>返回调整</button>}
      <button className="btn" disabled={busy} onClick={onClose}>取消</button>
      <button className="btn btn-primary" disabled={busy || (!archive && !selected.length)} onClick={go} data-testid="export-go">
        {busy ? '正在生成…' : archive ? '保存个人归档' : final ? '保存分享副本' : '预览分享副本'}
      </button>
    </>}>
    <fieldset disabled={busy} className="export-options">
      <div className="export-modes">
        <img src="./share-document.png" alt="" width="76" height="76" />
        <div role="radiogroup" aria-label="导出用途">
          {[false, true].map(personal => <label key={String(personal)}>
            <input type="radio" name="export-mode" checked={archive === personal}
              data-testid={personal ? 'export-archive' : 'export-share'}
              onChange={() => { setDiagram(undefined); setWithDiagram(false); setArchive(personal); setError(''); setFinal(false); setPreview(undefined); }} />
            {personal ? '个人归档' : '对外分享'}
          </label>)}
          <p>{archive ? '保留原始文字、路径、字段和标签，仅供个人保存。' : '本地生成文字副本，原项目保持不变。'}</p>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {archive ? <>
        <label className="form-row checkbox"><input type="checkbox" checked={thumbs} onChange={e => setThumbs(e.target.checked)} data-testid="export-thumbs" /> 文件清单带缩略图</label>
        <label className="form-row checkbox"><input type="checkbox" checked={snap} onChange={e => setSnap(e.target.checked)} data-testid="export-snapshot" /> 附上画布截图</label>
        <div className="notice">关闭截图仍会保留便签和引文。Word 不含原始附件，完整迁移请使用项目备份。</div>
      </> : <>
        <p className="notice">文件使用代号，移除文件清单中的路径、标签和字段，不含原图与附件。自动识别可能遗漏姓名或商业信息，请逐项核对。</p>
        {!final && <label className="form-row checkbox">
          <input type="checkbox" checked={acceptedOnly} onChange={e=>{
            setPreview(undefined);setInclude([]);setWithDiagram(false);setDiagram(undefined);
            setAcceptedOnly(e.target.checked);
          }}/>只导出已采纳判断（跳过来源已变化的分析卡，不含原报告、便签和连线）
        </label>}
        {!final && !acceptedOnly && <label className="form-row checkbox">
          <input type="checkbox" data-testid="share-diagram" checked={withDiagram} onChange={e => setWithDiagram(e.target.checked)} />
          附上关系图，仅使用已选的脱敏内容重新绘制
        </label>}
        {!final && <button type="button" className="btn btn-sm" onClick={() => { setWithDiagram(false); setReload(v => v + 1); }}>重新预览并重置选择</button>}
        {!preview && !error && <p role="status">正在检查资料…</p>}
        {preview && <section key={String(final)} data-testid={final ? 'share-final' : 'share-selection'}>
          <h3>{final ? preview.title : '选择分享内容'} · {selected.length} 项</h3>
          {diagram?.pages.map((src, i) => <img key={i} className="share-diagram" src={src}
            alt={`分享关系图，第 ${i + 1} 页，共 ${diagram.pages.length} 页`} />)}
          {acceptedOnly && !!preview.parts.length && <p className="notice">核查提示仅供本地确认，不写入分享文档。</p>}
          {!preview.parts.length && <p>{acceptedOnly?'没有可分享的已采纳判断，请先审核并检查来源是否已变化。':'项目暂无可分享的文字。'}</p>}
          {(final ? selected : preview.parts).map(p => <article key={p.id}>
            {final ? <strong>{p.label}</strong> : <label>
              <input type="checkbox" disabled={!allowed(p)} checked={allowed(p) && chosen.has(p.id)}
                onChange={e => setInclude(e.target.checked ? [...include, p.id] : include.filter(id => id !== p.id))} />
              {p.label}{p.sensitive && <b>　敏感内容 · 单独确认</b>}{!allowed(p) && ' · 已排除关联卡片'}
            </label>}
            <p>{p.text}</p>
            {preview.reviewNotes?.[p.id] && <small className="warn-text">{preview.reviewNotes[p.id]}</small>}
          </article>)}
        </section>}
      </>}
    </fieldset>
  </Modal>;
}
