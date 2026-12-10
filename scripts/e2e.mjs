import { spawnSync } from 'node:child_process';

const args = ['e2e/smoke.mjs'];
const virtualDisplay = process.platform === 'linux' && !process.env.DISPLAY;
const result = virtualDisplay
  ? spawnSync('xvfb-run', ['-a', '-s', '-screen 0 1600x1000x24', process.execPath, ...args], { stdio: 'inherit' })
  : spawnSync(process.execPath, args, { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
