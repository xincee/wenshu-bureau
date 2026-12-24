import path from 'node:path';
import { BrowserWindow, clipboard, dialog } from 'electron';
import { DEFAULT_GEN, generatePassword, passwordStrength, type EntryInput, type GenOptions } from '../../core/vault';
import type { ControllerContext } from './context';

/**
 * Domain controller for KeePass (.kdbx) password vault operations
 * and timed clipboard secret hygiene.
 */
export class VaultController {
  private clipTimer: NodeJS.Timeout | null = null;
  private clipSecret: string | null = null;

  constructor(private readonly ctx: ControllerContext) {}

  private vaultFileDefault(): string {
    return this.ctx.getStore().getConfig().vaultPath || path.join(this.ctx.paths.userData, '素库密码库.kdbx');
  }

  vaultStatus() {
    const vault = this.ctx.vault;
    const cfg = this.ctx.getStore().getConfig();
    if (!vault.file) vault.file = this.vaultFileDefault();
    return {
      ...vault.status(),
      idleMinutes: cfg.vaultIdleMinutes ?? 5,
      clipboardSeconds: cfg.vaultClipboardSeconds ?? 30,
    };
  }

  async vaultPickFile(mode: 'create' | 'open') {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    if (mode === 'create') {
      const r = await dialog.showSaveDialog(win, {
        title: '新建密码库文件',
        defaultPath: this.vaultFileDefault(),
        filters: [{ name: 'KeePass 密码库', extensions: ['kdbx'] }],
      });
      return r.canceled ? null : r.filePath ?? null;
    }
    const r = await dialog.showOpenDialog(win, {
      title: '打开 KeePass 密码库',
      properties: ['openFile'],
      filters: [{ name: 'KeePass 密码库', extensions: ['kdbx'] }],
    });
    return r.canceled ? null : r.filePaths[0] ?? null;
  }

  async vaultCreate(file: string, master: string) {
    await this.ctx.vault.create(file, master);
    this.ctx.getStore().setConfig({ vaultPath: file });
    return this.vaultStatus();
  }

  async vaultOpen(file: string | null, master: string) {
    const f = file || this.vaultFileDefault();
    await this.ctx.vault.open(f, master);
    this.ctx.getStore().setConfig({ vaultPath: f });
    return this.vaultStatus();
  }

  vaultLock(auto = false) {
    const was = this.ctx.vault.unlocked;
    this.ctx.vault.lock();
    if (was) this.ctx.emit({ type: 'vault-locked', auto });
  }

  /** Called every few seconds by main: lock after the idle timeout. */
  vaultIdleCheck() {
    const mins = this.ctx.getStore().getConfig().vaultIdleMinutes ?? 5;
    if (this.ctx.vault.unlocked && Date.now() - this.ctx.vault.lastActivity > mins * 60000) {
      this.vaultLock(true);
      return true;
    }
    return false;
  }

  /** The user is working in the vault page (keeps it from idle-locking). */
  vaultTouch() {
    if (this.ctx.vault.unlocked) this.ctx.vault.touch();
  }

  vaultList(q = '') {
    return this.ctx.vault.list(q);
  }

  vaultGet(uuid: string) {
    const store = this.ctx.getStore();
    const e = this.ctx.vault.get(uuid);
    const files = e.linkedFiles
      .map((id) => store.getFile(id))
      .filter(Boolean)
      .map((f) => ({ id: f!.id, name: f!.name }));
    return { ...e, files };
  }

  vaultReveal(uuid: string) {
    return this.ctx.vault.reveal(uuid);
  }

  async vaultSave(entry: EntryInput) {
    return this.ctx.vault.upsert(entry);
  }

  async vaultDelete(uuid: string) {
    await this.ctx.vault.remove(uuid);
  }

  async vaultChangeMaster(oldPw: string, newPw: string) {
    await this.ctx.vault.changeMaster(oldPw, newPw);
  }

  /** Copy a field to the clipboard and clear it after N seconds if it still holds the secret. */
  async vaultCopy(uuid: string, field: 'Password' | 'UserName' | 'URL' = 'Password') {
    const value = this.ctx.vault.reveal(uuid, field);
    for (let i = 0; i < 4; i++) {
      await clipboard.writeText(value);
      if ((await clipboard.readText()) === value) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    if (field !== 'Password') return 0;
    const secs = Math.max(5, Math.min(300, this.ctx.getStore().getConfig().vaultClipboardSeconds ?? 30));
    if (this.clipTimer) clearTimeout(this.clipTimer);
    this.clipSecret = value;
    this.clipTimer = setTimeout(() => void this.clearClipboard(), secs * 1000);
    return secs;
  }

  async clearClipboard() {
    if (this.clipTimer) clearTimeout(this.clipTimer);
    this.clipTimer = null;
    const secret = this.clipSecret;
    this.clipSecret = null;
    if (secret === null) return;
    try {
      if ((await clipboard.readText()) === secret) clipboard.clear();
    } catch {
      clipboard.clear();
    }
  }

  /** On quit: never leave a copied password behind. */
  clearClipboardOnQuit() {
    if (this.clipSecret !== null) clipboard.clear();
    this.clipSecret = null;
  }

  vaultGenerate(opts: Partial<GenOptions> = {}) {
    return generatePassword({ ...DEFAULT_GEN, ...opts });
  }

  vaultStrength(pw: string) {
    return passwordStrength(pw);
  }

  vaultForFile(fileId: number) {
    return this.ctx.vault.entriesForFile(fileId);
  }
}
