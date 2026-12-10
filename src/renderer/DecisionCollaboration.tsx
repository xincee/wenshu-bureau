import React, { useEffect, useRef, useState } from 'react';
import type { SimilarDecision } from '../core/decision-project';
import type { PeerReviewSummary } from '../core/decision-review';
import { MAX_REVIEW_OPTIONS } from '../core/decision';
import { DECISION_TEMPLATES, type DecisionTemplateId } from '../core/decision-templates';
import { api } from './api';
import { biText } from './i18n';

export function DecisionTemplates({ disabled, onChoose }: {
  disabled: boolean;
  onChoose: (id: DecisionTemplateId, english: boolean) => void;
}) {
  const english = biText('zh', 'en') === 'en';
  return <div className="clue-decision-templates">
    {DECISION_TEMPLATES.map((template) => {
      const [first, second] = template.criteria;
      return <button type="button" className="clue-decision-template" key={template.id} disabled={disabled}
        data-testid={`decision-template-${template.id}`} onClick={() => onChoose(template.id, english)}>
        <strong>{biText(template.label[0], template.label[1])}</strong>
        <span>{biText(`${first[0]}、${second[0]}等 5 项`, `${first[1]}, ${second[1].toLowerCase()} and 3 more`)}</span>
      </button>;
    })}
  </div>;
}

export function SimilarCases({ projectId, question, template, onOpen }: {
  projectId: number; question?: string; template?: DecisionTemplateId; onOpen: (id: number) => void;
}) {
  const [cases, setCases] = useState<SimilarDecision[]>([]);
  useEffect(() => {
    let live = true;
    void api.decisionSimilar(projectId).then((next) => { if (live) setCases(next); })
      .catch(() => { if (live) setCases([]); });
    return () => { live = false; };
  }, [projectId, question, template]);
  if (!cases.length) return null;
  return <section className="clue-similar" aria-label={biText('相似的已结案决策', 'Similar closed decisions')} data-testid="decision-similar">
    <h3>{biText('相似的已结案决策', 'Similar closed decisions')}</h3>
    {cases.map((entry) => <article key={entry.id}>
      <div className="clue-similar-title">
        <button type="button" className="link" onClick={() => onOpen(entry.id)}>{entry.name}</button>
        <span>{entry.similarQuestion ? biText('问题相近', 'Similar question') : biText('同一模板', 'Same template')}</span>
      </div>
      {entry.question && entry.question !== entry.name && <p>{entry.question}</p>}
      {entry.option && <p>{biText('选定方案', 'Selected option')} · {entry.option}</p>}
      {entry.lessons && <p className="clue-similar-lesson">{biText('复盘记录', 'Review notes')} · {entry.lessons}</p>}
    </article>)}
  </section>;
}

export function PeerReviewPanel({ projectId, disabled, onPrepare }: {
  projectId: number;
  disabled: boolean;
  onPrepare: () => Promise<void>;
}) {
  const [summary, setSummary] = useState<PeerReviewSummary | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const prepare = useRef(onPrepare);
  prepare.current = onPrepare;
  useEffect(() => {
    let live = true;
    void prepare.current().then(() => api.decisionReviewSummary(projectId)).then((next) => {
      if (live) setSummary(next);
    }).catch(() => {
      if (live) {
        setError(true);
        setMessage(biText('暂时无法读取匿名评分，请重新打开此页。', 'Could not load reviews. Reopen this tab to retry.'));
      }
    });
    return () => { live = false; };
  }, [projectId]);

  const run = async (kind: 'export' | 'import') => {
    if (pending.current || disabled) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    setError(false);
    try {
      await prepare.current();
      if (kind === 'export') {
        if (await api.decisionReviewExport(projectId)) setMessage(biText('已导出一份评分表。', 'One review sheet exported.'));
      } else {
        const result = await api.decisionReviewImport(projectId);
        if (result) {
          setSummary(result.summary);
          setMessage(biText(
            `已导入 ${result.imported} 份${result.duplicates ? `，跳过 ${result.duplicates} 份重复表` : ''}。`,
            `Imported ${result.imported}${result.duplicates ? `, skipped ${result.duplicates} duplicates` : ''}.`,
          ));
        }
      }
    } catch (err) {
      setError(true);
      setMessage(err instanceof Error ? err.message.split('Error: ').pop()! : String(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const controlsDisabled = disabled || busy || !summary?.ready;
  return <section className="clue-peer" aria-busy={busy} aria-label={biText('匿名评分', 'Anonymous review')}>
    <div className="clue-peer-intro">
      <p>{biText('每位评审单独导出一份 CSV，填好后可一起导入。这里显示团队汇总，个人评分表无需填写姓名。', 'Export a separate CSV for each reviewer, then import the completed sheets together. Only the team summary is shown here, and the sheets do not ask for names.')}</p>
      <div className="clue-peer-actions">
        <button type="button" className="btn" disabled={controlsDisabled} onClick={() => void run('export')}>{biText('导出一份评分表', 'Export one sheet')}</button>
        <button type="button" className="btn btn-primary" disabled={controlsDisabled} onClick={() => void run('import')}>{biText('导入评分表', 'Import sheets')}</button>
      </div>
      {summary && !summary.ready && <p>{summary.optionCount > MAX_REVIEW_OPTIONS
        ? biText(`先将比较范围缩小到 ${MAX_REVIEW_OPTIONS} 个方案以内。`, `Limit the review to ${MAX_REVIEW_OPTIONS} options.`)
        : biText('先添加至少两个方案和一项有权重的评分标准。', 'Add at least two options and one weighted criterion to begin.')}</p>}
    </div>
    {message && <p className={error ? 'clue-veto' : 'muted'} role={error ? 'alert' : 'status'}>{message}</p>}
    {summary?.hasPastRounds && <p className="muted">{biText('方案或标准已调整。本页汇总当前版本的评分表。', 'The options or criteria have changed. This summary shows sheets from the current version.')}</p>}
    {summary && <h3 data-testid="decision-peer-count">{biText(`本轮已收 ${summary.received} 份`, `${summary.received} sheets in this round`)}</h3>}
    {!!summary?.rows.length && <div className="clue-decision-table">
      <table>
        <thead><tr>
          <th scope="col">{biText('方案', 'Option')}</th>
          <th scope="col">{biText('平均加权分', 'Mean weighted score')}</th>
          <th scope="col">{biText('加权分范围', 'Weighted range')}</th>
          <th scope="col">{biText('底线未通过的份数', 'Sheets below a minimum')}</th>
        </tr></thead>
        <tbody>{summary.rows.map((row) => <tr key={row.optionId}>
          <th scope="row">{row.name}</th>
          <td><strong>{row.mean.toFixed(2)}</strong></td>
          <td>{row.min.toFixed(2)}–{row.max.toFixed(2)}</td>
          <td>{row.belowMinimum}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}
