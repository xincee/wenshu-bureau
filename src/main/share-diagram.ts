import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { sharePages } from '../core/share-layout';
import type { DiagramImage, SharePart } from '../core/project-share';

// The drawing window has no preload, filesystem access, or project API.
export async function renderDiagram(hash: string, parts: SharePart[]) {
  const pages = sharePages(parts);
  const win = new BrowserWindow({
    show: false, skipTaskbar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const images: DiagramImage[] = [];
  try {
    await win.loadURL('suku://app/share-canvas.html');
    for (const [i, page] of pages.entries()) {
      const data: string = await win.webContents.executeJavaScript(
        'window.drawShare(' + JSON.stringify(page) + ',' + (i + 1) + ',' + pages.length + ')',
      );
      if (!data.startsWith('data:image/png;base64,')) throw Error('关系图生成失败，请重新预览');
      const png = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
      images.push({ png, height: png.readUInt32BE(20) });
    }
    return { token: randomUUID(), hash, ids: parts.map(p => p.id).join(','), images, expires: Date.now() + 600000 };
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}
