import path from 'node:path';
import { app, nativeImage, type BrowserWindow } from 'electron';

export const APP_ID = 'com.suku.desktop';
const BRAND_PNG = path.join(__dirname, 'icon.png');
export const WINDOW_ICON = process.platform === 'win32' ? path.join(__dirname, 'icon.ico') : BRAND_PNG;

export function useWindowsBranding(window: BrowserWindow) {
  if (process.platform !== 'win32') return;
  // The shell cannot read an icon path inside app.asar. Packaged executables already carry the book icon.
  const args = app.isPackaged ? '' : ` "${app.getAppPath()}"`;
  window.setAppDetails({
    appId: APP_ID, appIconPath: app.isPackaged ? process.execPath : WINDOW_ICON, appIconIndex: 0,
    relaunchCommand: `"${process.execPath}"${args}`, relaunchDisplayName: '文枢 · Bureau',
  });
}

export function makeTrayIcon(hasPending: boolean): Electron.NativeImage {
  const size = 32;
  const icon = nativeImage.createFromPath(BRAND_PNG).resize({ width: size, height: size });
  if (!hasPending || icon.isEmpty()) return icon;
  const bitmap = icon.toBitmap();
  // NativeImage bitmaps use BGRA. Retain the same book artwork and mark pending work with a small badge.
  for (let dy = -5; dy <= 5; dy++) {
    for (let dx = -5; dx <= 5; dx++) {
      const distance = dx * dx + dy * dy;
      if (distance > 25) continue;
      const offset = ((6 + dy) * size + (25 + dx)) * 4;
      const ring = distance > 16;
      bitmap[offset] = ring ? 255 : 48;
      bitmap[offset + 1] = ring ? 255 : 128;
      bitmap[offset + 2] = ring ? 255 : 198;
      bitmap[offset + 3] = 255;
    }
  }
  return nativeImage.createFromBitmap(bitmap, { width: size, height: size });
}
