import { describe, expect, it } from 'vitest';
import { applyLocale } from '../src/renderer/i18n';
import { formatUserError } from '../src/renderer/ui';

describe('formatUserError', () => {
  it('strips Electron IPC and Error prefixes and maps technical error codes cleanly', () => {
    applyLocale('zh');
    expect(formatUserError(new Error("Error invoking remote method 'suku:call': Error: ENOENT: no such file or directory")))
      .toContain('找不到目标文件或目录');
    expect(formatUserError("Error invoking remote method 'suku:call': EBUSY: resource busy or locked"))
      .toContain('占用');
    expect(formatUserError('EPERM: operation not permitted'))
      .toContain('权限');
    expect(formatUserError('SQLITE_BUSY: database is locked'))
      .toContain('数据库正在写入');
    expect(formatUserError('connect ECONNREFUSED 127.0.0.1:11434'))
      .toContain('无法连接');
    expect(formatUserError("Error invoking remote method 'suku:call': Error: 请填写发票号"))
      .toBe('请填写发票号');

    applyLocale('en');
    expect(formatUserError('ENOENT: no such file')).toContain('not found');
    applyLocale('zh');
  });
});
