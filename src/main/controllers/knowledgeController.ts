import fs from 'node:fs';
import { BrowserWindow, dialog } from 'electron';
import { AiError, isBlockedSensitiveFile } from '../../core/ai';
import { stamp } from '../../core/backup';
import { extractDocText } from '../../core/content';
import {
  draftBatches,
  MAX_BATCHES,
  parseReconcileReply,
  PER_FILE_CHARS,
  proposalToInput,
  reconcileMessages,
  runAnswer,
  runDraft,
  type DraftFile,
  type ReconcileProposal,
} from '../../core/kbai';
import { prefillFromCards, prefillFromMindmapBranch, prefillFromText } from '../../core/kbcanvas';
import { buildHandbook, handbookDocx, handbookMarkdown, selectForHandbook, type HandbookOptions } from '../../core/kbexport';
import { ask } from '../../core/kbsearch';
import * as kb from '../../core/knowledge';
import * as projects from '../../core/projects';
import type { DraftScope } from '../api';
import { allowAutomatedTarget, type ControllerContext } from './context';

/**
 * Domain controller for cited Knowledge Base entries, AI drafting/reconcile/Q&A,
 * handbook exports, and Canvas/Mindmap <-> Knowledge Base bridges.
 * Enforces `excludePersonal` whenever Privacy Mode is active.
 */
export class KnowledgeController {
  constructor(private readonly ctx: ControllerContext) {}

  kbList(filter: kb.KbFilter = {}) {
    const store = this.ctx.getStore();
    const excludePersonal = Boolean(filter.excludePersonal || this.ctx.isPrivacyMode());
    const eff = excludePersonal ? { ...filter, excludePersonal: true } : filter;
    return {
      entries: kb.listEntries(store, eff),
      counts: kb.kbCounts(store, { excludePersonal }),
      types: kb.kbTypes(store),
    };
  }

  kbGet(id: number) {
    return kb.getEntry(this.ctx.getStore(), id);
  }

  kbSave(input: kb.KbEntryInput) {
    return kb.saveEntry(this.ctx.getStore(), input);
  }

  kbDelete(id: number) {
    kb.deleteEntry(this.ctx.getStore(), id);
  }

  /** 「确认仍然有效」 */
  kbConfirm(id: number) {
    return kb.confirmEntry(this.ctx.getStore(), id);
  }

  kbUseLatest(sourceId: number) {
    return kb.useLatestVersion(this.ctx.getStore(), sourceId);
  }

  kbForFile(fileId: number) {
    return kb.entriesForFile(this.ctx.getStore(), fileId);
  }

  kbAddType(name: string) {
    return kb.addKbType(this.ctx.getStore(), name);
  }

  kbRemoveType(name: string) {
    return kb.removeKbType(this.ctx.getStore(), name);
  }

  kbDraftConfirm(id: number) {
    return kb.confirmDraft(this.ctx.getStore(), id);
  }

  async kbSourceDiff(entryId: number): Promise<kb.SourceDiff[]> {
    const store = this.ctx.getStore();
    const entry = kb.getEntry(store, entryId);
    if (!entry) throw new Error('这条知识不存在');
    const out: kb.SourceDiff[] = [];
    for (const s of entry.sources) {
      if (s.state !== 'changed' && s.state !== 'newer') continue;
      const targetId = s.latest?.id ?? s.fileId;
      if (!targetId) continue;
      let text = this.ctx.getContent()?.get(targetId)?.text ?? '';
      if (!text.trim()) {
        const f = store.getFile(targetId);
        if (f && fs.existsSync(f.path)) {
          try {
            text = await extractDocText(f.path, f.ext);
          } catch {
            text = '';
          }
        }
      }
      const diff = kb.computeSourceDiff(s.snippet, text, entry.question);
      out.push({
        sourceId: s.id,
        fileId: s.fileId ?? targetId,
        fileName: s.fileName,
        latestFileId: s.latest?.id ?? null,
        latestFileName: s.latest?.name ?? s.fileName,
        oldSnippet: s.snippet,
        matchedPassage: diff.matchedPassage,
        line: diff.line,
        changedNums: diff.changedNums,
        addedLines: diff.addedLines,
        removedLines: diff.removedLines,
        noText: !text.trim(),
      });
    }
    return out;
  }

  async kbAiReconcile(entryId: number): Promise<ReconcileProposal> {
    const entry = kb.getEntry(this.ctx.getStore(), entryId);
    if (!entry) throw new Error('这条知识不存在');
    const send = this.ctx.aiChat();
    const diffs = await this.kbSourceDiff(entryId);
    const payload = diffs
      .filter((d) => !d.noText)
      .map((d) => ({
        sourceIndex: entry.sources.findIndex((s) => s.id === d.sourceId) + 1,
        fileName: d.latestFileName || d.fileName,
        oldSnippet: d.oldSnippet,
        newPassage: d.matchedPassage,
        line: d.line,
      }));
    if (!payload.length) {
      throw new Error('发生变化的出处文件尚未提取到可比对的正文，请先在 设置 → 文件夹 开启文字搜索并扫描');
    }
    const reply = await send(reconcileMessages({ question: entry.question, answer: entry.answer }, payload));
    return parseReconcileReply(reply, payload);
  }

  /** 问答 without AI: best-matching entries, then passages of file text (respects Privacy Mode). */
  kbAsk(question: string, opts?: { excludePersonal?: boolean }) {
    const excludePersonal = Boolean(opts?.excludePersonal || this.ctx.isPrivacyMode());
    return ask(this.ctx.getStore(), this.ctx.getContent(), String(question ?? ''), {
      ...opts,
      excludePersonal,
    });
  }

  /** 「AI 回答」: only from what kbAsk found; the model is not called when that is nothing. */
  async kbAiAnswer(question: string, opts?: { excludePersonal?: boolean }) {
    const send = this.ctx.aiChat();
    return runAnswer(this.kbAsk(question, opts), this.ctx.aiConfig().budgetChars, send);
  }

  private draftFiles(scope: DraftScope): { files: DraftFile[]; noText: number } {
    const store = this.ctx.getStore();
    let rows: { id: number; name: string; path: string; text_status: string | null }[] = [];
    const cols = 'SELECT f.id, f.name, f.path, f.text_status FROM files f';
    if (scope.kind === 'files') {
      const ids = (scope.ids ?? []).filter((n) => Number.isInteger(n)).slice(0, 200);
      if (ids.length) rows = store.all(`${cols} WHERE f.id IN (${ids.map(() => '?').join(',')}) ORDER BY f.mtime DESC`, ids);
    } else if (scope.kind === 'root') rows = store.all(`${cols} WHERE f.root_id = ? ORDER BY f.mtime DESC LIMIT 400`, [scope.rootId]);
    else rows = store.all(`${cols} WHERE f.category = ? ORDER BY f.mtime DESC LIMIT 400`, [scope.category]);
    const files: DraftFile[] = [];
    const vaultPath = store.getConfig().vaultPath;
    const content = this.ctx.getContent();
    let noText = 0;
    for (const r of rows) {
      if (isBlockedSensitiveFile(String(r.path ?? ''), vaultPath)) {
        noText++;
        continue;
      }
      const text = r.text_status === 'ok' ? content?.get(Number(r.id))?.text ?? '' : '';
      if (text.trim()) files.push({ id: Number(r.id), name: String(r.name), path: String(r.path), text });
      else noText++;
    }
    return { files, noText };
  }

  /** What 「AI 起草」 would send for a scope — shown to the owner before anything leaves the computer. */
  kbDraftScope(scope: DraftScope) {
    const { files, noText } = this.draftFiles(scope);
    const budget = this.ctx.aiConfig().budgetChars;
    const batches = draftBatches(files, budget);
    const sent = batches.slice(0, MAX_BATCHES).flat();
    return {
      files: sent.map((f) => ({ id: f.id, name: f.name, chars: Math.min(f.text.trim().length, PER_FILE_CHARS), total: f.text.trim().length })),
      chars: sent.reduce((a, f) => a + Math.min(f.text.trim().length, PER_FILE_CHARS), 0),
      requests: Math.min(batches.length, MAX_BATCHES),
      skipped: batches.slice(MAX_BATCHES).flat().length,
      noText,
    };
  }

  /** 「AI 起草」: proposals become drafts under 待确认; nothing enters the knowledge base until confirmed. */
  async kbAiDraft(scope: DraftScope) {
    const store = this.ctx.getStore();
    const send = this.ctx.aiChat();
    const { files, noText } = this.draftFiles(scope);
    if (!files.length) throw new Error('选的文件里没有提取到文字。请先在 设置 → 文件夹 里给文件夹打开「文字搜索」，等识别完成后再起草');
    const run = await runDraft(
      files,
      kb.kbTypes(store),
      this.ctx.aiConfig().budgetChars,
      send,
      (done, total) => this.ctx.emit({ type: 'kb-draft-progress', done, total }),
    );
    if (run.requests > 0 && run.badReplies === run.requests) {
      throw new AiError('AI 的回答格式不对（没有按要求输出），没有得到草稿。可以再试一次，或换一个模型', 'bad');
    }
    const have = new Set(store.all<{ question: string }>('SELECT question FROM kb_entries').map((r) => String(r.question)));
    let created = 0;
    let duplicates = 0;
    for (const p of run.proposals) {
      if (have.has(p.question)) {
        duplicates++;
        continue;
      }
      have.add(p.question);
      kb.saveEntry(store, proposalToInput(p));
      created++;
    }
    store.save();
    return {
      created,
      duplicates,
      droppedClaims: run.droppedClaims,
      droppedEntries: run.droppedEntries,
      filesSent: run.filesSent,
      filesSkipped: run.filesSkipped,
      requests: run.requests,
      badReplies: run.badReplies,
      noText,
    };
  }

  /** How many entries an export with these options contains (and how many 个人 entries the checkbox would add). */
  kbExportPreview(opts: HandbookOptions = {}) {
    const store = this.ctx.getStore();
    const list = selectForHandbook(store, opts);
    const withPersonal = selectForHandbook(store, { ...opts, includePersonal: true });
    return {
      total: list.length,
      stale: list.filter((e) => e.stale).length,
      personal: withPersonal.filter((e) => e.owner === 'personal').length,
    };
  }

  /** 导出岗位手册 as Word or Markdown. */
  async kbExport(format: 'docx' | 'md', opts: HandbookOptions = {}, target?: string) {
    let file = allowAutomatedTarget() ? target : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const r = await dialog.showSaveDialog(win, {
        title: '导出岗位手册',
        defaultPath: `岗位手册-${stamp().slice(0, 8)}.${format}`,
        filters: [format === 'docx' ? { name: 'Word 文档', extensions: ['docx'] } : { name: 'Markdown 文本', extensions: ['md'] }],
      });
      if (r.canceled || !r.filePath) return null;
      file = r.filePath;
    }
    const book = buildHandbook(this.ctx.getStore(), opts);
    if (!book.total) throw new Error('没有符合条件的知识条目，没什么可导出的');
    if (format === 'docx') {
      const out = await handbookDocx(book);
      fs.writeFileSync(file, out.buffer);
      return { file, total: book.total, stale: book.stale, paragraphs: out.paragraphs, tables: out.tables };
    }
    fs.writeFileSync(file, handbookMarkdown(book), 'utf8');
    return { file, total: book.total, stale: book.stale, paragraphs: 0, tables: 0 };
  }

  // ------------------------------------------------------------------ 画布 ↔ 知识库
  kbFromCards(projectId: number, itemIds: string[]) {
    return prefillFromCards(this.ctx.getStore(), this.ctx.getContent(), projectId, (itemIds ?? []).map(String).slice(0, 200));
  }

  kbFromMindmapBranch(mindmapId: number, nodeId: string) {
    return prefillFromMindmapBranch(this.ctx.getStore(), this.ctx.getContent(), Number(mindmapId), String(nodeId));
  }

  kbFromText(text: string, fileIds: number[] = [], opts: { question?: string; quote?: string } = {}) {
    const store = this.ctx.getStore();
    const ids = [...new Set((fileIds ?? []).filter((n) => Number.isInteger(n)))].slice(0, 30);
    const rows = ids.length ? store.query({ ids, allVersions: true, content: false }) : [];
    const by = new Map(rows.map((r) => [r.id, r]));
    const files = ids.map((id) => by.get(id)).filter((f): f is NonNullable<typeof f> => !!f).map((f) => ({ id: f.id, name: f.name }));
    const pre = prefillFromText([String(text ?? '').slice(0, 20000)], files, this.ctx.getContent(), [], opts.quote ? String(opts.quote).slice(0, 400) : undefined);
    return opts.question ? { ...pre, question: String(opts.question).slice(0, 200) } : pre;
  }

  kbAddToProject(projectId: number, entryIds: number[], at?: { x: number; y: number }) {
    const store = this.ctx.getStore();
    const r = projects.addKnowledgeToProject(store, projectId, entryIds, at);
    store.save();
    return r;
  }

  projectsForEntry(entryId: number) {
    return projects.projectsForEntry(this.ctx.getStore(), entryId);
  }

  kbQuick(q: string, limit = 8) {
    const keyword = String(q ?? '').trim();
    const list = kb.listEntries(this.ctx.getStore(), {
      q: keyword,
      sort: 'updated_desc',
      excludePersonal: this.ctx.isPrivacyMode(),
    });
    const t = keyword.toLowerCase();
    const rank = (e: kb.KbEntry) => (t && e.question.toLowerCase().includes(t) ? 0 : 1);
    return list
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, Math.max(1, Math.min(30, limit)))
      .map((e) => ({ id: e.id, question: e.question, type: e.type, owner: e.owner, stale: e.stale }));
  }
}
