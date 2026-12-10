import React, { useEffect, useMemo, useState } from 'react';
import type { ClueQuote } from '../core/clue-types';
import { clueFingerprint } from '../core/clue-types';
import type { BoardEdge, BoardItem } from '../core/projects';
import type { Decision } from '../core/decision';
import { revisionChanges, revisionImpact, type RevisionDocument } from '../core/clue-revisions';
import { biText as tr } from './i18n';
import { api, type FileRow } from './api';
import { clueLocation } from './ClueCharts';

type Version = { key: string; name: string; extract: RevisionDocument; snapshot: boolean };
export function ClueVersions({
  projectId,
  items,
  edges,
  files,
  decision,
  onFocus,
  onOpen,
}: {
  projectId: number;
  items: BoardItem[];
  edges: BoardEdge[];
  files: Map<number, FileRow>;
  decision: Decision | null;
  onFocus: (id: string) => void;
  onOpen: (id: number) => void;
}) {
  const [live, setLive] = useState<Version | null>(null),
    [busy, setBusy] = useState(false),
    [info, setInfo] = useState('');
  const stored = useMemo(
    () =>
      items.flatMap((item) => {
        const current = item.meta?.clueExtract;
        if (!current) return [];
        const name = files.get(current.fileId)?.name ?? item.fileName;
        const prev = item.meta?.previousExtract;
        const file = files.get(current.fileId);
        return [
          ...(prev ? [{ key: item.id + '/prev', name, extract: prev, snapshot: true }] : []),
          {
            key: item.id,
            name,
            extract: current,
            snapshot: !file || current.fingerprint !== clueFingerprint(file),
          },
        ];
      }),
    [items, files]
  );
  const versions = useMemo(() => (live ? [...stored, live] : stored), [stored, live]);
  const previous = versions.find((v) => v.key.endsWith('/prev'));
  const [pair, setPair] = useState({ old: previous?.key ?? '', next: previous?.key.split('/')[0] ?? '' });
  useEffect(() => {
    if (pair.old || pair.next) return;
    let active = true;
    void (async () => {
      for (const v of versions) {
        if ((files.get(v.extract.fileId)?.versionCount ?? 0) < 2) continue;
        const group = (await api.getFile(v.extract.fileId))?.group;
        const current = versions.find((x) => !x.snapshot && x.extract.fileId === group?.currentFileId);
        const members = group?.members
          .filter((m) => m.fileId !== group.currentFileId)
          .sort((a, b) => b.versionNo - a.versionNo);
        const old = members
          ?.map((m) => versions.find((x) => !x.snapshot && x.extract.fileId === m.fileId))
          .find(Boolean);
        if (current && old && active) {
          setPair({ old: old.key, next: current.key });
          break;
        }
      }
    })().catch(() => {});
    return () => {
      active = false;
    };
  }, [versions, files, pair.old, pair.next]);
  const old = versions.find((v) => v.key === pair.old),
    next = versions.find((v) => v.key === pair.next);
  async function readCurrent() {
    if (!old) return;
    setBusy(true);
    setInfo('');
    try {
      const result = await api.clueCurrentRevision(projectId, old.key);
      const key = old.key.split('/')[0] + '/live';
      if (old.extract.fileId === result.extract.fileId && old.extract.fingerprint === result.extract.fingerprint) {
        setInfo(
          tr(
            '当前版与所选摘录对应同一文件版本。',
            'The selected excerpt already matches the current file version.'
          )
        );
        setPair({ old: old.key, next: '' });
        return;
      }
      setLive({
        key,
        name: result.name + ' · ' + tr('资料库当前版', 'Current library version'),
        extract: result.extract,
        snapshot: false,
      });
      setPair({ old: old.key, next: key });
      setInfo(
        result.limited
          ? tr('当前版只能部分读取，请核对原件。', 'Only part of the current file could be read.')
          : tr(
              '已就地核对当前版的采购条款和旧引文。',
              'Checked current procurement terms and prior excerpts locally.'
            )
      );
    } catch (e) {
      setInfo(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const changes = old && next && old.key !== next.key ? revisionChanges(old.extract, next.extract) : undefined;
  const itemName = (id: string) => {
    const i = items.find((v) => v.id === id);
    return i?.text || i?.fileName || id;
  };
  const excerpts = (qs: ClueQuote[], snapshot: boolean) =>
    qs.length ? (
      qs.map((q, i) => (
        <div key={i}>
          <p>{q.snippet}</p>
          {snapshot ? (
            <small>
              {tr('历史摘录', 'Saved excerpt')} · {clueLocation(q)}
            </small>
          ) : (
            <button className="link" onClick={() => onOpen(q.fileId)}>
              {clueLocation(q)} ↗
            </button>
          )}
        </div>
      ))
    ) : (
      <p className="muted">{tr('此版提取结果中未见', 'Absent from this extraction')}</p>
    );
  return (
    <>
      <div className="clue-input-grid">
        {(['old', 'next'] as const).map((key) => (
          <label key={key}>
            {key === 'old' ? tr('旧版文件', 'Earlier version') : tr('新版文件', 'Later version')}
            <select
              className="input"
              aria-label={key === 'old' ? tr('旧版文件', 'Earlier version') : tr('新版文件', 'Later version')}
              disabled={busy}
              value={pair[key]}
              onChange={(e) => {
                setInfo('');
                setPair({ ...pair, [key]: e.target.value });
              }}
            >
              <option value="">{tr('选择对应版本', 'Choose a version')}</option>
              {(key === 'old' ? stored : versions).map((v) => (
                <option key={v.key} value={v.key}>
                  {v.name}
                  {v.snapshot && ' · ' + tr('历史摘录', 'Snapshot')}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <button className="btn" disabled={!old || busy} onClick={() => void readCurrent()}>
        {busy ? tr('正在读取…', 'Reading…') : tr('与资料库当前版核对', 'Check current library version')}
      </button>
      {info && <p role="status">{info}</p>}
      {!changes && (
        <p>
          {tr(
            '选择同一份资料的两个版本。原文件被覆盖并重新分析后，这里也会保留上次的摘录。',
            'Choose two versions of the same document. Reanalysis of an overwritten file keeps its previous excerpts.'
          )}
        </p>
      )}
      {changes?.length === 0 && (
        <p>{tr('两版已提取的条款与要点一致。', 'The extracted terms and highlights match.')}</p>
      )}
      {changes?.map((c) => {
        const impact = revisionImpact(c.before, items, edges, decision);
        return (
          <section className="clue-change" key={c.key}>
            <h4>{c.key}</h4>
            <div className="clue-revision-pair">
              <div>
                <small>{tr('旧版摘录', 'Earlier excerpt')}</small>
                {excerpts(c.before, old!.snapshot)}
              </div>
              <div>
                <small>{tr('新版摘录', 'Later excerpt')}</small>
                {excerpts(c.after, next!.snapshot)}
              </div>
            </div>
            <div className="clue-impact">
              <strong>{tr('受影响的记录', 'Affected records')}</strong>
              {impact.notes.map((i) => (
                <button key={i.id} className="link" onClick={() => onFocus(i.id)}>
                  {tr('便签', 'Note')} · {itemName(i.id)}
                </button>
              ))}
              {impact.scores.map((s, i) => (
                <button key={i} className="link" onClick={() => onFocus(s.option)}>
                  {itemName(s.option)} · {s.criterion} · {s.score}/10
                </button>
              ))}
              {impact.verdict && (
                <span>
                  {tr(
                    '结案决定引用了这条依据，请复核原决定。',
                    'The closed decision relied on this evidence. Review the verdict.'
                  )}
                </span>
              )}
              {!impact.notes.length && !impact.scores.length && !impact.verdict && (
                <span>
                  {tr(
                    '未找到直接引用旧摘录的便签、评分或结案决定。',
                    'No note, score or verdict directly cites the earlier excerpt.'
                  )}
                </span>
              )}
            </div>
          </section>
        );
      })}
    </>
  );
}
