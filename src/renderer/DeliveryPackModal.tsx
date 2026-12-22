import React, { useEffect, useMemo, useState } from 'react';
import { api, fmtDate, fmtSize, type DeliveryPackPreview, type DeliveryPackRecord, type FileRow } from './api';
import { useLocale } from './i18n';
import { attempt, Icon, Modal, toast } from './ui';

export function DeliveryPackModal({
  initialFileIds,
  defaultTitle,
  onClose,
}: {
  initialFileIds?: number[];
  defaultTitle?: string;
  onClose: () => void;
}) {
  const { bi } = useLocale();
  const [tab, setTab] = useState<'create' | 'history'>('create');
  const [fileIds, setFileIds] = useState<number[]>(() => [...new Set((initialFileIds ?? []).filter((x) => x > 0))]);
  const [checkedIds, setCheckedIds] = useState<Set<number>>(() => new Set(initialFileIds ?? []));
  const [preview, setPreview] = useState<DeliveryPackPreview | null>(null);
  const [busyPreview, setBusyPreview] = useState(false);

  const [searchQ, setSearchQ] = useState('');
  const [searchHits, setSearchHits] = useState<FileRow[]>([]);

  const [title, setTitle] = useState(() => defaultTitle?.trim() || '');
  const [recipient, setRecipient] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [allowSensitive, setAllowSensitive] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastResult, setLastResult] = useState<{ file: string; record: DeliveryPackRecord } | null>(null);

  const [history, setHistory] = useState<DeliveryPackRecord[]>([]);

  const loadHistory = async () => {
    const list = await api.deliveryPackList();
    setHistory(list);
  };

  useEffect(() => {
    void loadHistory();
  }, []);

  useEffect(() => {
    let alive = true;
    if (!fileIds.length) {
      setPreview({ items: [], totalBytes: 0, includedCount: 0, blockedCount: 0, sensitiveCount: 0, missingCount: 0 });
      return;
    }
    setBusyPreview(true);
    void api.deliveryPackPreview({ fileIds }).then((p) => {
      if (!alive) return;
      setPreview(p);
      setCheckedIds((prev) => {
        const next = new Set<number>();
        for (const it of p.items) {
          if (it.included && (prev.size === 0 || prev.has(it.fileId))) {
            next.add(it.fileId);
          }
        }
        return next;
      });
      setTitle((cur) => cur || (p.items[0] ? `${p.items[0].name.replace(/\.[^.]+$/, '')} 交付包` : ''));
    }).finally(() => {
      if (alive) setBusyPreview(false);
    });
    return () => { alive = false; };
  }, [fileIds]);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      const q = searchQ.trim();
      if (!q && fileIds.length > 0) {
        setSearchHits([]);
        return;
      }
      void api.query({ q, limit: 15 }).then((rows) => {
        if (alive) setSearchHits(rows);
      }).catch(() => undefined);
    }, 180);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [searchQ, fileIds.length]);

  const activeItems = useMemo(
    () => (preview?.items ?? []).filter((it) => it.included && checkedIds.has(it.fileId)),
    [preview, checkedIds],
  );
  const activeBytes = useMemo(
    () => activeItems.reduce((sum, it) => sum + it.size, 0),
    [activeItems],
  );
  const activeSensitiveCount = useMemo(
    () => activeItems.filter((it) => it.sensitiveHits.length > 0).length,
    [activeItems],
  );

  const addFile = (id: number) => {
    if (fileIds.includes(id)) return;
    setFileIds((prev) => [...prev, id]);
    setCheckedIds((prev) => new Set([...prev, id]));
  };

  const toggleChecked = (id: number) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExport = async () => {
    const ids = activeItems.map((it) => it.fileId);
    if (!ids.length) {
      toast(bi('请至少勾选 1 个可安全导出的文件', 'Select at least 1 exportable file'), 'info');
      return;
    }
    setExporting(true);
    try {
      const res = await attempt(
        () =>
          api.deliveryPackExport({
            title: title.trim() || 'Vektor 安全交付包',
            recipient: recipient.trim(),
            reference: reference.trim(),
            note: note.trim(),
            fileIds: ids,
            allowSensitive,
          }),
      );
      if (res) {
        setLastResult(res);
        toast(bi(`已生成验证交付包（${res.record.fileCount} 份文件）`, `Delivery pack exported (${res.record.fileCount} files)`), 'ok');
        await loadHistory();
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <Modal
      title={<><Icon name="archive" /> {bi('零云端安全交付包工坊', 'Zero-Cloud Verifiable Delivery Pack')}</>}
      onClose={onClose}
      width={780}
      footer={
        tab === 'create' ? (
          <>
            <span className="muted small" style={{ marginRight: 'auto' }}>
              {bi('自动剥离本机路径 · 附带 MANIFEST.html 与 SHA-256 VERIFY.txt', 'Strips local paths · Bundles MANIFEST.html & SHA-256 VERIFY.txt')}
            </span>
            <button type="button" className="btn" onClick={onClose}>{bi('关闭', 'Close')}</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={exporting || !activeItems.length || (activeSensitiveCount > 0 && !allowSensitive)}
              onClick={() => void handleExport()}
              data-testid="delivery-export-btn"
            >
              <Icon name="archive" size={14} /> {exporting ? bi('正在打包…', 'Building ZIP…') : bi(`导出安全 ZIP (${activeItems.length})`, `Export Verified ZIP (${activeItems.length})`)}
            </button>
          </>
        ) : (
          <button type="button" className="btn" onClick={onClose}>{bi('关闭', 'Close')}</button>
        )
      }
    >
      <div className="v5-delivery-tabs">
        <button
          type="button"
          className={`btn btn-sm ${tab === 'create' ? 'btn-primary' : ''}`}
          onClick={() => setTab('create')}
          data-testid="delivery-tab-create"
        >
          {bi('新建外发包', 'New Pack')}
        </button>
        <button
          type="button"
          className={`btn btn-sm ${tab === 'history' ? 'btn-primary' : ''}`}
          onClick={() => setTab('history')}
          data-testid="delivery-tab-history"
        >
          {bi(`外发台账 (${history.length})`, `Export History (${history.length})`)}
        </button>
      </div>

      {tab === 'create' ? (
        <div>
          <div className="v5-delivery-summary">
            <div className="v5-delivery-stat">
              <span>{bi('拟外发文件', 'Files Selected')}</span>
              <b>{activeItems.length}</b>
            </div>
            <div className="v5-delivery-stat">
              <span>{bi('总计大小', 'Total Size')}</span>
              <b>{fmtSize(activeBytes)}</b>
            </div>
            <div className={`v5-delivery-stat ${(preview?.blockedCount ?? 0) > 0 ? 'has-warn' : ''}`}>
              <span>{bi('已拦截高危凭据', 'Blocked Secrets')}</span>
              <b>{preview?.blockedCount ?? 0}</b>
            </div>
            <div className={`v5-delivery-stat ${activeSensitiveCount > 0 ? 'has-warn' : ''}`}>
              <span>{bi('敏感正文预警', 'Sensitive Hits')}</span>
              <b>{activeSensitiveCount}</b>
            </div>
          </div>

          <div className="row gap wrap" style={{ marginBottom: 10 }}>
            <label className="form-row grow">
              <span>{bi('交付包标题 *', 'Package Title *')}</span>
              <input
                className="input input-sm"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={bi('例：HZ-2026-088 正式合同与箱单交付包', 'e.g. Order HZ-2026-088 Contract & Docs')}
                data-testid="delivery-title"
              />
            </label>
            <label className="form-row grow">
              <span>{bi('接收方（客户 / 报关行 / 同事）', 'Recipient')}</span>
              <input
                className="input input-sm"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder={bi('如 KS Rock Trade LLC', 'e.g. Client / Customs / Auditor')}
                data-testid="delivery-recipient"
              />
            </label>
            <label className="form-row grow">
              <span>{bi('关联单号 / 依据', 'Reference / Order No.')}</span>
              <input
                className="input input-sm"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder={bi('如 SO-2026-088', 'e.g. SO-2026-088')}
                data-testid="delivery-ref"
              />
            </label>
          </div>

          <label className="form-row" style={{ marginBottom: 10 }}>
            <span>{bi('外发说明 / 备注（可选，写入 MANIFEST 清单）', 'Delivery Note (optional, included in MANIFEST)')}</span>
            <input
              className="input input-sm"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={bi('如 已核对骑缝章与商业发票金额，仅供本次交付查验', 'Optional handover note')}
            />
          </label>

          <div className="row gap center" style={{ marginBottom: 8 }}>
            <Icon name="search" size={14} />
            <input
              className="input input-sm grow"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder={bi('从库中搜索并追加文件到交付包…', 'Search library to add files to pack…')}
              data-testid="delivery-add-search"
            />
            {busyPreview && <span className="muted small">{bi('正在扫描校验…', 'Scanning…')}</span>}
          </div>

          {searchHits.length > 0 && (
            <div className="v5-delivery-list" style={{ maxHeight: 130, marginBottom: 10 }}>
              {searchHits.slice(0, 8).map((f) => {
                const already = fileIds.includes(f.id);
                return (
                  <div key={f.id} className="v5-delivery-row">
                    <Icon name="file" size={13} />
                    <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                    <span className="muted small mono">{fmtSize(f.size)}</span>
                    <button type="button" className="btn btn-xs" disabled={already} onClick={() => addFile(f.id)}>
                      {already ? bi('已加入', 'Added') : <><Icon name="plus" size={11} /> {bi('加入', 'Add')}</>}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="v5-delivery-list" data-testid="delivery-preview-list">
            {!preview || preview.items.length === 0 ? (
              <div className="muted small pad">{bi('暂未选择文件，请在上方搜索加入或从文件库多选/思维导图分支发起。', 'No files selected yet. Search above or select files from the library.')}</div>
            ) : (
              preview.items.map((it) => (
                <div key={it.fileId} className={`v5-delivery-row ${it.blockedReason ? 'is-blocked' : ''}`} data-testid="delivery-preview-row">
                  <input
                    type="checkbox"
                    disabled={!it.included}
                    checked={it.included && checkedIds.has(it.fileId)}
                    onChange={() => toggleChecked(it.fileId)}
                  />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 500, wordBreak: 'break-all' }}>{it.safeName}</div>
                    {it.sha256 && <div className="v5-delivery-hash">SHA-256: {it.sha256.slice(0, 20)}…</div>}
                  </div>
                  <span className="muted small mono">{it.exists ? fmtSize(it.size) : bi('文件缺失', 'Missing')}</span>
                  {it.blockedReason && <span className="kb-pill danger">{it.blockedReason}</span>}
                  {!it.blockedReason && it.sealVerified && (
                    <span className="kb-pill owner-company" title={`${it.sealVerified.sealName} · ${it.sealVerified.stampedAt}`}>
                      {bi('用印已核验', 'Seal Verified')}
                    </span>
                  )}
                  {!it.blockedReason && it.sensitiveHits.length > 0 && (
                    <span className="kb-pill warn" title={it.sensitiveHits.map((h) => `${h.label}: ${h.masked}`).join('; ')}>
                      {bi(`含敏感提示 (${it.sensitiveHits.length})`, `Sensitive (${it.sensitiveHits.length})`)}
                    </span>
                  )}
                </div>
              ))
            )}
          </div>

          {activeSensitiveCount > 0 && (
            <label className="notice warn checkbox" style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
              <input
                type="checkbox"
                checked={allowSensitive}
                onChange={(e) => setAllowSensitive(e.target.checked)}
                data-testid="delivery-allow-sensitive"
              />
              <span>
                {bi(
                  `已检测到 ${activeSensitiveCount} 份已勾选项含疑似证件号/银行卡/密钥。确认已核实可外发并允许写入此包（.env / .kdbx / 私钥文件始终硬拦截）。`,
                  `${activeSensitiveCount} checked file(s) flagged for sensitive text. Confirm explicit clearance before export (secret files remain hard-blocked).`,
                )}
              </span>
            </label>
          )}

          {lastResult && (
            <div className="result" data-testid="delivery-export-result">
              <div className="row between center gap wrap">
                <div>
                  <b>{bi('已导出可验真交付包', 'Verified Pack Exported')}</b>
                  <div className="small path">{lastResult.file}</div>
                  <div className="v5-delivery-hash">ZIP SHA-256: {lastResult.record.zipSha256}</div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void attempt(() => api.copyText(lastResult.record.zipSha256), bi('已复制 ZIP 指纹', 'Copied ZIP SHA-256'))}
                >
                  <Icon name="copy" size={13} /> {bi('复制 SHA-256', 'Copy SHA-256')}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="v5-delivery-list" style={{ maxHeight: 400 }} data-testid="delivery-history-list">
          {history.length === 0 ? (
            <div className="muted small pad">{bi('暂无历史外发交付包记录。', 'No delivery packs exported yet.')}</div>
          ) : (
            history.map((rec) => (
              <div key={rec.id} className="v5-delivery-row">
                <div className="grow" style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>
                    {rec.title}
                    {rec.reference ? <span className="mini-badge">{rec.reference}</span> : null}
                  </div>
                  <div className="muted small">
                    {fmtDate(rec.createdAt, true)} · {rec.recipient || bi('未填接收方', 'No recipient')} · {rec.fileCount} {bi('份', 'file(s)')} ({fmtSize(rec.totalBytes)})
                  </div>
                  <div className="v5-delivery-hash">ZIP SHA-256: {rec.zipSha256.slice(0, 24)}…</div>
                </div>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => void attempt(() => api.copyText(rec.zipSha256), bi('已复制 ZIP SHA-256', 'Copied ZIP SHA-256'))}
                >
                  <Icon name="copy" size={11} />
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => void attempt(async () => { await api.deliveryPackDelete(rec.id); await loadHistory(); })}
                  title={bi('删除记录', 'Delete record')}
                >
                  <Icon name="x" size={11} />
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </Modal>
  );
}
