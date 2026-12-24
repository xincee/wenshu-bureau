import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, dialog } from 'electron';
import type { AiConfig, KeyStore } from '../../core/ai';
import type { ClueSettings } from '../../core/clue-types';
import type { Company } from '../../core/company-form';
import type { ContentIndex } from '../../core/content';
import type { DomainEventBus } from '../../core/events/domainEvents';
import type { ChatFn } from '../../core/kbai';
import type { OpLog, Plan } from '../../core/organize';
import type { FileRow, Store } from '../../core/store';
import type { Vault } from '../../core/vault';
import type { ApiHooks, Paths } from '../api';

export interface ClueConfigInfo {
  ready: boolean;
  available: boolean;
  local: boolean;
  host: string;
  settings: ClueSettings;
}

/**
 * Shared dependency port passed to every Main-process domain controller.
 * Keeps controllers decoupled from the full `Api` facade and `RootWatcher` internals.
 */
export interface ControllerContext {
  getStore(): Store;
  readonly paths: Paths;
  getContent(): ContentIndex | null;
  readonly vault: Vault;
  readonly events: DomainEventBus;
  readonly hooks: ApiHooks;
  isPrivacyMode(): boolean;
  emit(evt: Record<string, unknown>): void;
  formCompanies(): Company[];
  aiConfig(): AiConfig;
  aiKeys(): KeyStore;
  aiChat(): ChatFn;
  clueConfig(projectId: number): ClueConfigInfo;
  inboxFromPath(p: string): Promise<{ file: FileRow; added: boolean }>;
  executePlanObject(plan: Plan): Promise<OpLog>;
  watchBusyRoot<T>(rootId: number, fn: () => Promise<T>): Promise<T>;
  afterScan(newIds: number[], updatedIds: number[]): void;
  tradeList(): ReturnType<typeof import('../../core/trade').tradeList>;
  cancelClueJobs(projectId: number): void;
}

export const allowAutomatedTarget = (): boolean =>
  process.env.SUKU_E2E === '1' || Boolean(process.env.VITEST);

export async function saveCsvDialog(
  title: string,
  defaultPath: string,
  csv: string,
  rows: number,
): Promise<{ file: string; rows: number } | null> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const r = await dialog.showSaveDialog(win, {
    title,
    defaultPath,
    filters: [{ name: 'Excel CSV 表格', extensions: ['csv'] }],
  });
  if (r.canceled || !r.filePath) return null;
  fs.mkdirSync(path.dirname(r.filePath), { recursive: true });
  fs.writeFileSync(r.filePath, csv, 'utf8');
  return { file: r.filePath, rows };
}

export function externalInboxDir(userData: string): string {
  return path.join(userData, 'inbox-external');
}

export function sameFsPath(a: string, b: string): boolean {
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}
