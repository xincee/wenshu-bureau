import { describe, expect, it } from 'vitest';
import { needsPolling } from '../src/main/watcher';

describe('watcher needsPolling', () => {
  it('avoids polling local drives on Windows and polls only UNC shares', () => {
    if (process.platform === 'win32') {
      expect(needsPolling('C:\\Users\\demo\\Docs')).toBe(false);
      expect(needsPolling('D:\\Work\\Assets')).toBe(false);
      expect(needsPolling('F:\\项目\\素库')).toBe(false);
      expect(needsPolling('\\\\nas-server\\share\\media')).toBe(true);
    } else {
      expect(needsPolling('/home/user/docs')).toBe(false);
      expect(needsPolling('/Volumes/USB/media')).toBe(true);
      expect(needsPolling('/mnt/share/media')).toBe(true);
    }
  });
});
