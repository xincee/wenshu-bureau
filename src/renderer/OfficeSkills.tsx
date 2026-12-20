import React, { useEffect, useState } from 'react';
import { api } from './api';
import { finishOcr, tradeOcr } from './trade-ocr';
import { contractTypes, type ContractType } from '../core/contract-draft';
import { officeSkillNames, type SkillInput, type SkillOutput } from '../core/office-skills';
import type { InvoiceDirection } from '../core/invoices';
import { useLocale } from './i18n';

type ContractHandoffApi = typeof api & { revealPath?: (filePath: string) => Promise<void> };
const handoffApi = api as ContractHandoffApi;

export function OfficeSkills({
  ai,
  openForm,
  openInvoice,
}: {
  ai: boolean;
  openForm: (key: string) => void;
  openInvoice: (id: string) => void;
}) {
  const { bi } = useLocale();
  const [skill, setSkill] = useState<SkillInput['skill']>('auto');
  const [instruction, setInstruction] = useState('');
  const [source, setSource] = useState('');
  const [company, setCompany] = useState('');
  const [companies, setCompanies] = useState<string[]>([]);
  const [direction, setDirection] = useState<InvoiceDirection>('收票');
  const [kind, setKind] = useState<ContractType | ''>('');
  const [contracts, setContracts] = useState<{ name: string; file: string }[]>([]);
  const [projects, setProjects] = useState<{ id: number; name: string }[]>([]);
  const [project, setProject] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState<SkillOutput | null>(null);

  useEffect(() => {
    void Promise.all([api.formCompanies(), api.officeDecisionProjects(), api.officeContracts()])
      .then(([cs, ps, docs]) => {
        setCompanies(cs.map((c) => c.name));
        if (cs.length === 1) setCompany(cs[0].name);
        setProjects(ps);
        setContracts(docs);
      })
      .catch((e) => setNotice(String(e)));
  }, []);

  const invoice = skill === 'auto' || skill === 'archive_invoices';
  const decision = skill === 'auto' || skill === 'analyze_decision';

  async function openContract(file: string) {
    try {
      await api.officeOpenContract(file);
    } catch (e) {
      setNotice(String(e instanceof Error ? e.message : e));
    }
  }

  async function revealContract(file: string) {
    try {
      if (handoffApi.revealPath) {
        await handoffApi.revealPath(file);
      } else {
        await api.officeOpenContract(file);
      }
    } catch (e) {
      setNotice(String(e instanceof Error ? e.message : e));
    }
  }

  async function saveContractToLibrary(file: string) {
    try {
      const res = await api.inboxFromPath(file);
      setNotice(
        res.added
          ? bi(`已收进文件库：${res.file.name}`, `Saved to library: ${res.file.name}`)
          : bi(`文件库已有此合同：${res.file.name}`, `Already in library: ${res.file.name}`),
      );
    } catch (e) {
      setNotice(String(e instanceof Error ? e.message : e));
    }
  }

  async function run(model: boolean) {
    setBusy(true);
    setResult(null);
    setNotice(bi('正在处理…', 'Processing…'));
    try {
      const selected: SkillInput['files'] = [];
      for (const f of invoice ? files : []) {
        if (f.size > 40 * 1024 * 1024) throw Error(`${f.name} ${bi('超过 40 MB', 'exceeds 40 MB')}`);
        setNotice(`${bi('读取 ', 'Reading ')}${f.name}`);
        let ocr = '';
        try {
          ocr = await tradeOcr(f, setNotice);
        } catch {
          /* Originals with no readable text enter invoice review. */
        }
        selected.push({ path: window.suku.pathForFile(f), ocr });
      }
      setNotice(model ? bi('正在调用办公工具…', 'Calling AI office tools…') : bi('正在本地执行…', 'Running locally…'));
      const output = await api.runOfficeSkill(
        {
          skill,
          contractType: ((skill === 'auto' || skill === 'create_contract') && kind) || undefined,
          instruction,
          source: skill === 'archive_invoices' ? '' : source,
          company,
          direction,
          projectId: decision ? project : 0,
          files: selected,
        },
        model,
      );
      setResult(output);
      setNotice('');
      if (output.contractFile) setContracts(await api.officeContracts());
    } catch (e) {
      setNotice(String(e instanceof Error ? e.message : e));
    } finally {
      if (invoice && files.length) await finishOcr().catch(() => undefined);
      setBusy(false);
    }
  }

  return (
    <section className="office-agenda skill-desk">
      <header className="agenda-head">
        <div>
          <h3>{bi('办公技能', 'Office Skills')}</h3>
          <p>{bi('选择资料，在本机执行，或交给已配置的 AI 调用。', 'Select source materials to run locally or with your configured AI.')}</p>
        </div>
      </header>
      <fieldset disabled={busy}>
        <label>
          {bi('要做什么', 'Skill')}
          <select value={skill} onChange={(e) => setSkill(e.target.value as SkillInput['skill'])}>
            <option value="auto">{bi('按指令选择', 'Auto-detect from instruction')}</option>
            {Object.entries(officeSkillNames).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </label>
        <label>
          {bi('任务指令', 'Instruction')}
          <input
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={bi('例如：用下面的明细做一张采购请购单', 'e.g., Create a purchase requisition from the items below')}
          />
        </label>
        {skill !== 'analyze_decision' && (
          <label>
            {bi('本方公司', 'Company')}
            <input list="skill-companies" value={company} placeholder={bi('可选', 'Optional')} onChange={(e) => setCompany(e.target.value)} />
            <datalist id="skill-companies">
              {companies.map((n) => <option key={n}>{n}</option>)}
            </datalist>
          </label>
        )}
        {(skill === 'auto' || skill === 'create_contract') && (
          <label>
            {bi('合同类型', 'Contract Type')}
            <select value={kind} onChange={(e) => setKind(e.target.value as ContractType | '')}>
              <option value="">{bi('根据资料识别', 'Auto-detect')}</option>
              {contractTypes.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
        )}
        {decision && (
          <label>
            {bi('决策画布', 'Decision Board')}
            <select value={project} onChange={(e) => setProject(Number(e.target.value))}>
              <option value={0}>{bi('仅使用输入资料', 'Use input text only')}</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        {skill !== 'archive_invoices' && (
          <div className="skill-wide">
            <label>
              {bi('原始资料', 'Source Text')}
              <textarea
                rows={5}
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder={
                  skill === 'create_contract'
                    ? bi('例如：采购合同，甲方：远航公司，乙方：新辰公司，产品：轮毂，数量：40 套，总价：12 万元，交期：30 天。', 'e.g., Purchase contract, Buyer: ..., Seller: ..., Qty: 40, Total: 120,000, Lead: 30 days.')
                    : bi('粘贴表格明细、合同条件或决策资料。假设可注明影响和风险等级。', 'Paste table details, contract terms, or decision notes.')
                }
              />
            </label>
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await api.formImportText();
                  if (r) setSource((s) => [s, r.text].filter(Boolean).join('\n'));
                } catch (e) {
                  setNotice(String(e instanceof Error ? e.message : e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {bi('从 Word、Excel 或文本读取', 'Import from Word, Excel, or Text')}
            </button>
          </div>
        )}
        {invoice && (
          <>
            <label>
              {bi('发票原件', 'Invoice Files')}
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.xml,.ofd,.docx,.xlsx,.txt,.csv,.tsv,.md"
                onChange={(e) => setFiles(Array.from(e.target.files || []))}
              />
            </label>
            <label>
              {bi('发票方向', 'Direction')}
              <select value={direction} onChange={(e) => setDirection(e.target.value as InvoiceDirection)}>
                <option value="收票">{bi('收票', 'Received')}</option>
                <option value="开票">{bi('开票', 'Issued')}</option>
              </select>
            </label>
          </>
        )}
        {ai && (skill === 'auto' || skill === 'create_contract') && (
          <small className="skill-wide">
            {bi('用 AI 制作合同时，模型会读取本次输入的资料，补充原文明示的条款。', 'When generating contracts with AI, the model reads your input and completes the specified clauses.')}
          </small>
        )}
        <div className="skill-actions">
          <button type="button" className="btn btn-primary" onClick={() => void run(false)}>
            {bi('本地执行', 'Run Locally')}
          </button>
          {ai && (
            <button type="button" className="btn" onClick={() => void run(true)}>
              {bi('让 AI 调用', 'Run with AI')}
            </button>
          )}
        </div>
      </fieldset>
      {notice && <p role="status">{notice}</p>}
      {result && (
        <article className="skill-result" aria-label={bi('执行结果', 'Execution Result')}>
          <h4>{result.title}</h4>
          <pre>{result.summary}</pre>
          <div className="row gap wrap">
            {result.contractFile && (
              <>
                <button type="button" className="btn" onClick={() => void openContract(result.contractFile!)}>
                  {bi('打开 Word 合同', 'Open Word Contract')}
                </button>
                <button type="button" className="btn" onClick={() => void revealContract(result.contractFile!)}>
                  {bi('打开所在目录', 'Reveal in Folder')}
                </button>
                <button type="button" className="btn" onClick={() => void saveContractToLibrary(result.contractFile!)}>
                  {bi('收进文件库', 'Save to Library')}
                </button>
              </>
            )}
            {result.formKey && (
              <button type="button" className="btn" onClick={() => openForm(result.formKey!)}>
                {bi('打开表单草稿', 'Open Form Draft')}
              </button>
            )}
            {result.invoiceIds?.map((id, i) => (
              <button key={id} type="button" className="btn" onClick={() => openInvoice(id)}>
                {bi(`查看发票 ${i + 1}`, `View Invoice ${i + 1}`)}
              </button>
            ))}
          </div>
          {result.reportPath && (
            <p>
              {bi('报告位置　', 'Report Path: ')}{result.reportPath}{' '}
              <button type="button" className="btn" onClick={() => void api.officeRevealReport(result.reportPath!).catch((e) => setNotice(String(e)))}>
                {bi('定位报告', 'Reveal Report')}
              </button>
            </p>
          )}
          {result.modelNote && (
            <p>
              <strong>{bi('AI 回执', 'AI Note')}</strong>　{result.modelNote}
            </p>
          )}
        </article>
      )}
      {(skill === 'create_contract' || result?.contractFile) && contracts.length > 0 && (
        <details className="skill-result">
          <summary>{bi(`已生成的合同（${contracts.length}）`, `Generated Contracts (${contracts.length})`)}</summary>
          {contracts.map((c) => (
            <p key={c.file} className="row gap wrap center">
              <button type="button" className="btn" onClick={() => void openContract(c.file)}>{c.name}</button>
              <button type="button" className="btn btn-sm" onClick={() => void revealContract(c.file)}>
                {bi('打开所在目录', 'Reveal in Folder')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void saveContractToLibrary(c.file)}>
                {bi('收进文件库', 'Save to Library')}
              </button>
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
