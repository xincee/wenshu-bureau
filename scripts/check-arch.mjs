#!/usr/bin/env node
/**
 * Automated architecture boundary & IPC contract guard for Vektor.
 *
 * Enforces:
 * 1. Core layer purity (`src/core/**`): no electron, react, react-dom, ../main/, ../renderer/.
 * 2. Shared contract purity (`src/shared/**`): no electron, react, node:*, ../main/, ../renderer/.
 * 3. Renderer isolation (`src/renderer/**`): no value imports of electron, node:*, fs, path, ../main/, ../core/store.
 * 4. IPC contract 3-way consistency:
 *    - Every `call('method')` / `window.suku.call('method')` in `src/renderer/` and `src/ocr/` exists in `IPC_CONTRACT`.
 *    - Every method in `IPC_CONTRACT` exists as a public method on `Api` in `src/main/api.ts` (never `private`).
 * 5. Controller isolation (`src/main/controllers/**`): no value imports of `../api`, `../main`, or `../../renderer/`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const violations = [];

function walkFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function rel(p) {
  return path.relative(root, p).replaceAll('\\', '/');
}

function parseImports(content) {
  const imports = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Static import/export ... from '...'
    const fromMatch = line.match(/^\s*(import|export)\s+(type\s+)?[\s\S]*?\sfrom\s+['"]([^'"]+)['"]/);
    if (fromMatch) {
      imports.push({ line: i + 1, specifier: fromMatch[3], isTypeOnly: Boolean(fromMatch[2]), raw: line.trim() });
      continue;
    }
    // Side-effect import '...'
    const sideMatch = line.match(/^\s*import\s+['"]([^'"]+)['"]/);
    if (sideMatch) {
      imports.push({ line: i + 1, specifier: sideMatch[1], isTypeOnly: false, raw: line.trim() });
      continue;
    }
    // Multi-line import/export closing line: `} from '...'`
    if (/\}\s+from\s+['"]([^'"]+)['"]/.test(line) && !/^\s*(import|export)\s/.test(line)) {
      const m = line.match(/\}\s+from\s+['"]([^'"]+)['"]/);
      // Look back up to 12 lines to see whether the opening import was `import type`
      let isTypeOnly = false;
      for (let j = i - 1; j >= Math.max(0, i - 12); j--) {
        if (/^\s*(import|export)\s+type\s/.test(lines[j])) {
          isTypeOnly = true;
          break;
        }
        if (/^\s*(import|export)\s/.test(lines[j])) break;
      }
      imports.push({ line: i + 1, specifier: m[1], isTypeOnly, raw: line.trim() });
    }
  }
  return imports;
}

// 1. Core layer purity
for (const file of walkFiles(path.join(root, 'src/core'), ['.ts', '.tsx'])) {
  const src = fs.readFileSync(file, 'utf8');
  for (const imp of parseImports(src)) {
    const s = imp.specifier;
    if (
      s === 'electron' ||
      s === 'react' ||
      s === 'react-dom' ||
      s.startsWith('react/') ||
      s.startsWith('react-dom/') ||
      s.includes('/main/') ||
      s.startsWith('../main') ||
      s.includes('/renderer/') ||
      s.startsWith('../renderer')
    ) {
      violations.push(`[core-purity] ${rel(file)}:${imp.line} forbidden import '${s}'`);
    }
  }
}

// 2. Shared contract purity
for (const file of walkFiles(path.join(root, 'src/shared'), ['.ts', '.tsx'])) {
  const src = fs.readFileSync(file, 'utf8');
  for (const imp of parseImports(src)) {
    const s = imp.specifier;
    if (
      s === 'electron' ||
      s === 'react' ||
      s === 'react-dom' ||
      s.startsWith('node:') ||
      s === 'fs' ||
      s === 'path' ||
      s.includes('/main/') ||
      s.startsWith('../main') ||
      s.includes('/renderer/') ||
      s.startsWith('../renderer')
    ) {
      violations.push(`[shared-purity] ${rel(file)}:${imp.line} forbidden import '${s}'`);
    }
  }
}

// 3. Renderer isolation boundary (value imports only; `import type` allowed)
for (const file of walkFiles(path.join(root, 'src/renderer'), ['.ts', '.tsx'])) {
  const src = fs.readFileSync(file, 'utf8');
  for (const imp of parseImports(src)) {
    if (imp.isTypeOnly) continue;
    // Allow inline `import { type Foo, type Bar } from '...'` where every specifier is a type
    const inlineTypeCheck = imp.raw.match(/import\s*\{([^}]+)\}\s*from/);
    if (inlineTypeCheck) {
      const specs = inlineTypeCheck[1].split(',').map((t) => t.trim()).filter(Boolean);
      if (specs.length > 0 && specs.every((t) => t.startsWith('type '))) continue;
    }
    const s = imp.specifier;
    if (
      s === 'electron' ||
      s.startsWith('node:') ||
      s === 'fs' ||
      s === 'path' ||
      s === 'crypto' ||
      s === 'os' ||
      s === 'child_process' ||
      s.includes('/main/') ||
      s.startsWith('../main') ||
      s === '../core/store' ||
      s.endsWith('/core/store')
    ) {
      violations.push(`[renderer-isolation] ${rel(file)}:${imp.line} forbidden value import '${s}'`);
    }
  }
}

// 4. IPC contract 3-way consistency
const contractPath = path.join(root, 'src/shared/ipc/contract.ts');
const contractSrc = fs.readFileSync(contractPath, 'utf8');
const contractBodyMatch = contractSrc.match(/export const IPC_CONTRACT = \{([\s\S]*?)\}\s*as const/);
if (!contractBodyMatch) {
  violations.push('[ipc-contract] Could not parse IPC_CONTRACT block in src/shared/ipc/contract.ts');
} else {
  const contractMethods = new Set();
  for (const m of contractBodyMatch[1].matchAll(/^\s{2}([a-zA-Z0-9_]+):\s*[qm]\(/gm)) {
    contractMethods.add(m[1]);
  }

  // 4a. Check every renderer & ocr call('method') is in IPC_CONTRACT
  const clientFiles = [
    ...walkFiles(path.join(root, 'src/renderer'), ['.ts', '.tsx']),
    ...walkFiles(path.join(root, 'src/ocr'), ['.ts', '.tsx']),
  ];
  for (const file of clientFiles) {
    const src = fs.readFileSync(file, 'utf8');
    // Match `call<...>('method'` and `window.suku.call('method'`
    const callRegex = /(?:\bwindow\.suku\.call|\bcall)(?:<[^>()]*>)?\(\s*['"]([a-zA-Z0-9_]+)['"]/g;
    for (const match of src.matchAll(callRegex)) {
      const method = match[1];
      if (!contractMethods.has(method)) {
        const line = src.slice(0, match.index).split(/\r?\n/).length;
        violations.push(`[ipc-missing-in-contract] ${rel(file)}:${line} calls '${method}' not registered in IPC_CONTRACT`);
      }
    }
  }

  // 4b. Check every IPC_CONTRACT method exists as a public method on Api in src/main/api.ts
  const apiPath = path.join(root, 'src/main/api.ts');
  const apiSrc = fs.readFileSync(apiPath, 'utf8');
  const publicMethods = new Set();
  const privateMethods = new Set();
  for (const line of apiSrc.split(/\r?\n/)) {
    const m = line.match(/^  (private\s+)?(async\s+)?([a-zA-Z0-9_]+)\s*\(/);
    if (!m || ['if', 'for', 'while', 'switch', 'catch', 'constructor'].includes(m[3])) continue;
    if (m[1]) privateMethods.add(m[3]);
    else publicMethods.add(m[3]);
  }

  for (const method of contractMethods) {
    if (privateMethods.has(method)) {
      violations.push(`[ipc-exposes-private] IPC_CONTRACT lists private Api method '${method}'`);
    } else if (!publicMethods.has(method)) {
      violations.push(`[ipc-missing-on-api] IPC_CONTRACT lists '${method}', but no public method exists on Api in src/main/api.ts`);
    }
  }

  // 5. Controller isolation (prevent circular value imports back into api/main/renderer)
  const controllerFiles = walkFiles(path.join(root, 'src/main/controllers'), ['.ts']);
  for (const file of controllerFiles) {
    const src = fs.readFileSync(file, 'utf8');
    for (const imp of parseImports(src)) {
      if (imp.isTypeOnly) continue;
      const inlineTypeCheck = imp.raw.match(/import\s*\{([^}]+)\}\s*from/);
      if (inlineTypeCheck) {
        const specs = inlineTypeCheck[1].split(',').map((t) => t.trim()).filter(Boolean);
        if (specs.length > 0 && specs.every((t) => t.startsWith('type '))) continue;
      }
      const s = imp.specifier;
      if (
        s === '../api' ||
        s.endsWith('/main/api') ||
        s === '../main' ||
        s.endsWith('/main/main') ||
        s.includes('/renderer/') ||
        s.startsWith('../../renderer')
      ) {
        violations.push(`[controller-isolation] ${rel(file)}:${imp.line} forbidden value import '${s}'`);
      }
    }
  }

  if (violations.length === 0) {
    console.log(`check:arch ok (${contractMethods.size} IPC contract methods verified, ${controllerFiles.length} controllers isolated, 0 violations)`);
    process.exit(0);
  }
}

console.error(`check:arch failed with ${violations.length} violation(s):`);
for (const v of violations) console.error(`  - ${v}`);
process.exit(1);
