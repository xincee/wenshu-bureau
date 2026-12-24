import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { BrowserWindow, dialog } from 'electron';
import { budgetLimit, deadlineLimit } from '../../core/budget-limit';
import { MAX_REVIEW_BALLOTS, type DecisionAction } from '../../core/decision';
import {
  changeDecision,
  decisionReviewContext,
  decisionView,
  getDecision,
  importDecisionReviews,
  reopenDecision,
  similarDecisions,
} from '../../core/decision-project';
import { createReviewSheet, MAX_REVIEW_BYTES, summarizeReview } from '../../core/decision-review';
import { projectTemplates, type TemplateChange } from '../../core/document-templates';
import { exportDecisionDocx, exportProjectDocx } from '../../core/exportDocx';
import { KIND_LABEL } from '../../core/kinds';
import { ledgerSettings, type LedgerSettings } from '../../core/ledger-settings';
import { lineRules, type RuleUpdate } from '../../core/line-rules';
import { projectShare, selectedParts, shareDocx, type ShareChoice } from '../../core/project-share';
import * as projects from '../../core/projects';
import * as reminders from '../../core/reminders';
import { projectReviewFocus } from '../../core/review-focus';
import type { ReviewFocus } from '../../core/schedule-priority';
import { renderDiagram } from '../share-diagram';
import { allowAutomatedTarget, type ControllerContext } from './context';

/**
 * Domain controller for Projects, Board metadata/notes, Decision Reviews,
 * Project Share/Word exports, and per-project template/limit rules.
 */
export class ProjectsController {
  private shareDiagram?: Awaited<ReturnType<typeof renderDiagram>>;

  constructor(private readonly ctx: ControllerContext) {}

  listProjects(archived = false) {
    return projects.listProjects(this.ctx.getStore(), { archived });
  }

  allProjects() {
    return projects.listProjects(this.ctx.getStore());
  }

  getProject(id: number) {
    return projects.getProject(this.ctx.getStore(), id) ?? null;
  }

  createProject(name: string, description = '', fileIds: number[] = []) {
    const store = this.ctx.getStore();
    const p = projects.createProject(store, name, description);
    if (fileIds.length) projects.addFilesToProject(store, p.id, fileIds);
    store.save();
    return projects.getProject(store, p.id)!;
  }

  updateProject(id: number, patch: projects.ProjectPatch) {
    const store = this.ctx.getStore();
    const project = projects.updateProject(store, id, patch);
    if (patch.boardSkin !== undefined) store.save();
    return project;
  }

  archiveProject(id: number, archived: boolean) {
    return projects.setArchived(this.ctx.getStore(), id, archived);
  }

  deleteProject(id: number) {
    projects.deleteProject(this.ctx.getStore(), id);
  }

  saveBoard(id: number, board: Parameters<typeof projects.saveBoard>[2]) {
    const store = this.ctx.getStore();
    const result = projects.saveBoard(store, id, board);
    if (projects.getProject(store, id)?.boardSkin === 'clue') {
      this.ctx.events.emit('ledger.mutated', { domain: 'ops', action: 'saveBoard', refreshTray: true });
    }
    return result;
  }

  decisionGet(id: number) {
    const decision = getDecision(this.ctx.getStore(), id);
    return decision && decisionView(decision);
  }

  decisionChange(id: number, action: DecisionAction) {
    const store = this.ctx.getStore();
    const decision = changeDecision(store, id, action);
    if (action.kind === 'details' || action.kind === 'template' || (action.kind === 'start' && action.templateId)) {
      projects.updateClueSettings(store, id, { decisionQuestion: decision.question });
    }
    if (action.kind === 'seal') this.ctx.cancelClueJobs(id);
    store.save();
    if (action.kind === 'seal' || action.kind === 'retrospective') {
      this.ctx.events.emit('ledger.mutated', { domain: 'ops', action: 'decisionChange', refreshTray: true });
      this.ctx.emit({ type: 'reminder-changed' });
    }
    return decisionView(decision);
  }

  decisionSimilar(id: number) {
    return similarDecisions(this.ctx.getStore(), id);
  }

  decisionReviewSummary(id: number) {
    const { decision, packet } = decisionReviewContext(this.ctx.getStore(), id);
    return summarizeReview(decision, packet);
  }

  async decisionReviewExport(id: number, target?: string) {
    const store = this.ctx.getStore();
    const { project, packet } = decisionReviewContext(store, id, true);
    const sheet = createReviewSheet(packet);
    let file = process.env.SUKU_E2E === '1' ? target : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const name = project.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 70);
      const fileCode = sheet.ballotId.slice(2, 10);
      const result = await dialog.showSaveDialog(win, {
        title: '导出一份匿名评分表',
        defaultPath: `${name}-匿名评分-${fileCode}.csv`,
        filters: [{ name: 'CSV', extensions: ['csv'] }],
      });
      if (result.canceled || !result.filePath) return null;
      file = result.filePath;
    }
    if (this.ctx.getStore() !== store || decisionReviewContext(store, id, true).packet.key !== packet.key) {
      throw new Error('评分标准已更新，请重新导出');
    }
    await fsp.writeFile(file, sheet.csv, 'utf8');
    return file;
  }

  async decisionReviewImport(id: number, testPaths?: string[]) {
    const store = this.ctx.getStore();
    decisionReviewContext(store, id, true);
    let paths = process.env.SUKU_E2E === '1' ? testPaths : undefined;
    if (!paths) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const result = await dialog.showOpenDialog(win, {
        title: '导入匿名评分表',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'CSV', extensions: ['csv'] }],
      });
      if (result.canceled) return null;
      paths = result.filePaths;
    }
    if (!paths.length) return null;
    if (paths.length > MAX_REVIEW_BALLOTS) throw new Error('一次最多导入 100 份评分表');
    const sheets: Uint8Array[] = [];
    for (const name of paths) {
      const handle = await fsp.open(name, 'r');
      try {
        const size = (await handle.stat()).size;
        if (size > MAX_REVIEW_BYTES) throw new Error(`评分表文件过大（${path.basename(name)}）`);
        const buffer = Buffer.alloc(size + 1);
        const { bytesRead } = await handle.read(buffer);
        if (bytesRead > size) throw new Error(`评分表读取期间已修改（${path.basename(name)}）`);
        sheets.push(buffer.subarray(0, bytesRead));
      } finally {
        await handle.close();
      }
    }
    if (this.ctx.getStore() !== store) throw new Error('资料库已切换，请重新导入');
    const result = importDecisionReviews(store, id, sheets);
    store.save();
    return result;
  }

  decisionReopen(id: number) {
    const store = this.ctx.getStore();
    const recreated = reopenDecision(store, id);
    store.save();
    return recreated;
  }

  async decisionExport(id: number, target?: string) {
    const store = this.ctx.getStore();
    const project = projects.getProject(store, id);
    const decision = getDecision(store, id);
    if (!project || !decision?.verdict) throw new Error('请先完成结案');
    let file = allowAutomatedTarget() ? target : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const safe = project.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
      const result = await dialog.showSaveDialog(win, {
        title: '导出决策记录',
        defaultPath: `${safe}-决策记录.docx`,
        filters: [{ name: 'Word 文档', extensions: ['docx'] }],
      });
      if (result.canceled || !result.filePath) return null;
      file = result.filePath;
    }
    const board = projects.getBoard(store, id);
    await fsp.writeFile(file, await exportDecisionDocx(project, decision, board.edges));
    return file;
  }

  saveViewport(id: number, vp: Parameters<typeof projects.saveViewport>[2]) {
    projects.saveViewport(this.ctx.getStore(), id, vp);
  }

  addToProject(projectId: number, fileIds: number[], at?: { x: number; y: number }) {
    const store = this.ctx.getStore();
    const r = projects.addFilesToProject(store, projectId, fileIds, at);
    store.save();
    return r;
  }

  projectsForFile(fileId: number) {
    return projects.projectsForFile(this.ctx.getStore(), fileId);
  }

  getProjectNote(id: number) {
    return projects.getNote(this.ctx.getStore(), id);
  }

  saveProjectNote(id: number, body: string) {
    const store = this.ctx.getStore();
    projects.saveNote(store, id, body);
    return projects.getNote(store, id);
  }

  noteFiles(id: number) {
    return projects.noteFiles(this.ctx.getStore(), id);
  }

  searchProjects(q: string) {
    return projects.searchProjects(this.ctx.getStore(), q);
  }

  previewProjectShare(id: number, acceptedOnly = false, showBudget = false) {
    return projectShare(this.ctx.getStore(), id, acceptedOnly === true, this.ctx.getContent(), showBudget === true);
  }

  async previewShareDiagram(id: number, choice: ShareChoice) {
    const preview = projectShare(this.ctx.getStore(), id, choice.acceptedOnly === true, this.ctx.getContent(), choice.showBudget === true);
    const draft = await renderDiagram(preview.hash, selectedParts(preview, choice));
    this.shareDiagram = draft;
    const token = draft.token;
    setTimeout(() => this.discardShareDiagram(token), Math.max(0, draft.expires - Date.now())).unref();
    return { token: draft.token, pages: draft.images.map((image) => 'data:image/png;base64,' + image.png.toString('base64')) };
  }

  discardShareDiagram(token: string) {
    if (this.shareDiagram?.token === token) this.shareDiagram = undefined;
  }

  async saveProjectShare(id: number, choice: ShareChoice) {
    const store = this.ctx.getStore();
    const preview = projectShare(store, id, choice.acceptedOnly === true, this.ctx.getContent(), choice.showBudget === true);
    const selected = selectedParts(preview, choice);
    const draft = choice.diagramToken ? this.shareDiagram : undefined;
    if (
      choice.diagramToken &&
      (!draft ||
        draft.token !== choice.diagramToken ||
        draft.hash !== preview.hash ||
        draft.ids !== selected.map((p) => p.id).join(',') ||
        draft.expires < Date.now())
    ) {
      throw Error('关系图已过期或选择已变化，请重新预览');
    }
    const buf = await shareDocx(preview, choice, draft?.images);
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showSaveDialog(win, {
      title: '保存对外分享副本',
      defaultPath: '项目分享-' + reminders.ymd() + '.docx',
      filters: [{ name: 'Word 文档', extensions: ['docx'] }],
    });
    if (result.canceled || !result.filePath) return null;
    if (projectShare(store, id, choice.acceptedOnly === true, this.ctx.getContent(), choice.showBudget === true).hash !== preview.hash) {
      throw Error('项目资料已变化，请重新预览');
    }
    fs.writeFileSync(result.filePath, buf);
    return result.filePath;
  }

  async exportProject(id: number, opts: { thumbnails?: boolean; snapshot?: string | null } = {}, target?: string) {
    const store = this.ctx.getStore();
    const project = projects.getProject(store, id);
    if (!project) throw new Error('项目不存在');
    let file = allowAutomatedTarget() ? target : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const safe = project.name.replace(/[\\/:*?"<>|]/g, '_');
      const r = await dialog.showSaveDialog(win, {
        title: '导出项目为 Word',
        defaultPath: `${safe}-项目资料-${reminders.ymd()}.docx`,
        filters: [{ name: 'Word 文档', extensions: ['docx'] }],
      });
      if (r.canceled || !r.filePath) return null;
      file = r.filePath;
    }
    const board = projects.getBoard(store, id);
    const snap = opts.snapshot ? Buffer.from(opts.snapshot.replace(/^data:image\/\w+;base64,/, ''), 'base64') : null;
    const buf = await exportProjectDocx(
      {
        project,
        note: projects.getNote(store, id).body,
        items: board.items,
        edges: board.edges,
        files: [...board.files, ...projects.noteFiles(store, id).filter((f) => !board.files.some((x) => x.id === f.id))],
        fields: store.listFields(),
        kindLabels: KIND_LABEL as Record<string, string>,
      },
      {
        thumbnails: !!opts.thumbnails,
        snapshot: snap,
        thumb: (fid) => {
          const t = path.join(this.ctx.paths.thumbs, `${fid}.jpg`);
          return fs.existsSync(t) ? fs.readFileSync(t) : null;
        },
      },
    );
    fs.writeFileSync(file, buf);
    return file;
  }

  projectTemplates(id: number, change?: TemplateChange) {
    return projectTemplates(this.ctx.getStore(), id, change);
  }

  lineRules(id: number, write?: RuleUpdate) {
    return lineRules(this.ctx.getStore(), id, write);
  }

  ledgerSettings(id: number, write?: LedgerSettings) {
    return ledgerSettings(this.ctx.getStore(), id, write);
  }

  projectReviewFocus(id: number, write?: ReviewFocus) {
    return projectReviewFocus(this.ctx.getStore(), id, write);
  }

  projectDeadlineLimit(id: number, scope: string, write?: { limit: string | null }) {
    return deadlineLimit(this.ctx.getStore(), id, scope, write);
  }

  projectBudgetLimit(id: number, scope: string, write?: { limit: string | null }) {
    return budgetLimit(this.ctx.getStore(), id, scope, write);
  }
}
