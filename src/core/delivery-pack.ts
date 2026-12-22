import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { sealLedgerLogs } from './admin';
import { isBlockedSensitiveFile } from './ai';
import type { ContentIndex } from './content';
import { scanSensitiveText, type TextSecretHit } from './privacy-audit';
import type { Store } from './store';

export const MAX_DELIVERY_FILE_BYTES = 100 * 1024 * 1024;
const MAX_SCAN_TEXT_CHARS = 40000;

export interface SealVerificationBadge {
  sealName: string;
  stampedAt: string;
  counterparty: string;
}

export interface DeliveryPackSensitiveHit {
  label: string;
  masked: string;
}

export interface DeliveryPackFilePreview {
  fileId: number;
  name: string;
  safeName: string;
  ext: string;
  size: number;
  exists: boolean;
  blockedReason: string | null;
  sensitiveHits: DeliveryPackSensitiveHit[];
  sha256: string;
  sealVerified: SealVerificationBadge | null;
  included: boolean;
}

export interface DeliveryPackPreview {
  items: DeliveryPackFilePreview[];
  totalBytes: number;
  includedCount: number;
  blockedCount: number;
  sensitiveCount: number;
  missingCount: number;
}

export interface DeliveryPackManifestItem {
  fileId: number;
  safeName: string;
  size: number;
  sha256: string;
  sealVerified: SealVerificationBadge | null;
}

export interface DeliveryPackRecord {
  id: number;
  title: string;
  recipient: string;
  reference: string;
  note: string;
  fileCount: number;
  totalBytes: number;
  zipSha256: string;
  outputPath: string;
  items: DeliveryPackManifestItem[];
  createdAt: number;
}

export interface DeliveryPackManifestMeta {
  title: string;
  recipient: string;
  reference: string;
  note: string;
  createdAt: number;
  totalBytes: number;
}

const SCHEMA_DELIVERY_PACKS = `
CREATE TABLE IF NOT EXISTS delivery_packs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  recipient TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  file_count INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  zip_sha256 TEXT NOT NULL DEFAULT '',
  output_path TEXT NOT NULL DEFAULT '',
  items_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_delivery_packs_created ON delivery_packs(created_at DESC);
`;

export function ensureDeliveryPackSchema(store: Store): void {
  store.db.exec(SCHEMA_DELIVERY_PACKS);
}

function cleanText(v: unknown, max: number): string {
  return String(v ?? '').trim().slice(0, max);
}

function formatStamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function formatBytesText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hitCategoryLabel(cat: TextSecretHit['category']): string {
  switch (cat) {
    case 'api_key': return 'API 密钥 / Token';
    case 'private_key': return '私钥块';
    case 'id_card': return '身份证号';
    case 'bank_card': return '银行卡号';
  }
}

/** Produce a path-free, traversal-safe, collision-free archive entry filename. */
export function sanitizePackFileName(name: string, usedNames: Set<string>): string {
  const rawBase = path.basename(String(name ?? '').replace(/\\/g, '/'));
  let safe = rawBase
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  if (!safe || safe === '.' || safe === '..') safe = 'file';
  if (safe.length > 140) {
    const ext = path.extname(safe).slice(0, 20);
    safe = `${safe.slice(0, 140 - ext.length)}${ext}`;
  }

  let candidate = safe;
  let seq = 2;
  const ext = path.extname(safe);
  const stem = safe.slice(0, safe.length - ext.length) || 'file';
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${stem}-${seq}${ext}`;
    seq++;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

export function previewDeliveryPack(
  store: Store,
  content: ContentIndex | null | undefined,
  opts: { fileIds: number[]; vaultPath?: string | null },
): DeliveryPackPreview {
  const uniqueIds: number[] = [];
  const seenIds = new Set<number>();
  for (const raw of opts.fileIds ?? []) {
    const id = Number(raw);
    if (Number.isInteger(id) && id > 0 && !seenIds.has(id)) {
      seenIds.add(id);
      uniqueIds.push(id);
    }
  }

  const sealBySha = new Map<string, SealVerificationBadge>();
  try {
    for (const log of sealLedgerLogs(store)) {
      const sha = String(log.sealMeta?.outputSha256 ?? '').trim().toLowerCase();
      if (!sha || sealBySha.has(sha)) continue;
      sealBySha.set(sha, {
        sealName: log.itemName || '公章',
        stampedAt: formatStamp(log.createdAt),
        counterparty: log.counterparty || '',
      });
    }
  } catch {
    /* admin tables might not exist in minimal stores */
  }

  const usedNames = new Set<string>();
  const items: DeliveryPackFilePreview[] = [];

  for (const fileId of uniqueIds) {
    const row = store.getFile(fileId);
    if (!row) continue;

    const safeName = sanitizePackFileName(row.name, usedNames);
    const rawBlocked = isBlockedSensitiveFile(row.path, opts.vaultPath);
    const blockedByPolicy = rawBlocked
      ? rawBlocked.replace('不允许发送给 AI', '受安全策略保护，禁止打包外发')
      : null;

    let exists = false;
    let size = Number(row.size) || 0;
    try {
      if (row.path && fs.existsSync(row.path)) {
        const st = fs.statSync(row.path);
        if (st.isFile()) {
          exists = true;
          size = st.size;
        }
      }
    } catch {
      exists = false;
    }

    const blockedReason = blockedByPolicy
      ? blockedByPolicy
      : exists && size > MAX_DELIVERY_FILE_BYTES
        ? `文件超过单文件 ${Math.round(MAX_DELIVERY_FILE_BYTES / (1024 * 1024))} MB 安全上限`
        : null;

    const hitMap = new Map<string, DeliveryPackSensitiveHit>();
    const scanInputs = [row.name, content?.get(fileId)?.text?.slice(0, MAX_SCAN_TEXT_CHARS) ?? ''];
    for (const txt of scanInputs) {
      if (!txt) continue;
      for (const hit of scanSensitiveText(txt)) {
        const k = `${hit.category}:${hit.masked}`;
        if (!hitMap.has(k)) {
          hitMap.set(k, { label: hitCategoryLabel(hit.category), masked: hit.masked });
        }
      }
    }
    const sensitiveHits = [...hitMap.values()];

    let sha256 = '';
    if (exists && !blockedReason) {
      try {
        sha256 = createHash('sha256').update(fs.readFileSync(row.path)).digest('hex');
      } catch {
        exists = false;
      }
    }

    const sealVerified = sha256 ? (sealBySha.get(sha256.toLowerCase()) ?? null) : null;
    const included = exists && !blockedReason;

    items.push({
      fileId,
      name: row.name,
      safeName,
      ext: row.ext,
      size,
      exists,
      blockedReason,
      sensitiveHits,
      sha256,
      sealVerified,
      included,
    });
  }

  let totalBytes = 0;
  let includedCount = 0;
  let blockedCount = 0;
  let sensitiveCount = 0;
  let missingCount = 0;

  for (const it of items) {
    if (!it.exists) missingCount++;
    if (it.blockedReason) blockedCount++;
    if (it.sensitiveHits.length > 0) sensitiveCount++;
    if (it.included) {
      includedCount++;
      totalBytes += it.size;
    }
  }

  return { items, totalBytes, includedCount, blockedCount, sensitiveCount, missingCount };
}

export function formatDeliveryVerifyTxt(
  meta: DeliveryPackManifestMeta,
  items: DeliveryPackManifestItem[],
): string {
  const lines: string[] = [
    'VEKTOR ZERO-CLOUD VERIFIABLE DELIVERY MANIFEST',
    '================================================',
    `Title:     ${meta.title}`,
    `Recipient: ${meta.recipient || '-'}`,
    `Reference: ${meta.reference || '-'}`,
    `Generated: ${formatStamp(meta.createdAt)}`,
    `Files:     ${items.length} (${formatBytesText(meta.totalBytes)})`,
    ...(meta.note ? [`Note:      ${meta.note}`] : []),
    '',
    'SHA-256 CHECKSUMS (relative to archive root)',
    '------------------------------------------',
    ...items.map((it) => `${it.sha256}  files/${it.safeName}`),
    '',
    'OFFLINE VERIFICATION COMMANDS',
    '-----------------------------',
    'Windows PowerShell:',
    '  Get-ChildItem files\\* | ForEach-Object { $h=(Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(); "$h  files/$($_.Name)" }',
    'macOS / Linux:',
    '  grep "  files/" VERIFY.txt | shasum -a 256 -c -',
    '',
  ];
  return `${lines.join('\r\n')}`;
}

export function formatDeliveryManifestHtml(
  meta: DeliveryPackManifestMeta,
  items: DeliveryPackManifestItem[],
): string {
  const rows = items.map((it, idx) => {
    const sealCell = it.sealVerified
      ? `<span class="badge seal">已用印核验 · ${escapeHtml(it.sealVerified.sealName)} (${escapeHtml(it.sealVerified.stampedAt)})</span>`
      : '<span class="badge plain">SHA-256 完整</span>';
    return `<tr>
      <td class="num">${idx + 1}</td>
      <td class="mono">files/${escapeHtml(it.safeName)}</td>
      <td class="num">${escapeHtml(formatBytesText(it.size))}</td>
      <td>${sealCell}</td>
      <td class="mono sha">${escapeHtml(it.sha256)}</td>
    </tr>`;
  }).join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Vektor Delivery Manifest — ${escapeHtml(meta.title)}</title>
<style>
  body { margin: 0; padding: 32px 24px; background: #f4f3ee; color: #181715; font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif; line-height: 1.6; }
  .sheet { max-width: 960px; margin: 0 auto; background: #fdfcfa; border: 1px solid #e2dfd6; border-top: 3px solid #181715; border-radius: 10px; padding: 28px 30px; box-shadow: 0 2px 12px rgba(24,23,20,.05); }
  .eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #68635a; }
  h1 { margin: 4px 0 12px; font-size: 22px; letter-spacing: -.02em; }
  .meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; padding: 12px 14px; background: #f4f3ee; border: 1px solid #e2dfd6; border-radius: 8px; margin-bottom: 18px; font-size: 13px; }
  .meta b { display: block; font-size: 11px; color: #68635a; text-transform: uppercase; letter-spacing: .04em; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; border: 1px solid #e2dfd6; }
  th { background: #efede6; text-align: left; padding: 9px 10px; font-size: 11.5px; color: #57534b; border-bottom: 1px solid #e2dfd6; }
  td { padding: 9px 10px; border-bottom: 1px solid #ece9e1; vertical-align: middle; }
  .mono { font-family: Consolas, "JetBrains Mono", monospace; }
  .sha { font-size: 11.5px; word-break: break-all; color: #3a3833; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .badge { display: inline-block; padding: 2px 7px; border-radius: 4px; font-size: 11.5px; white-space: nowrap; }
  .badge.seal { background: #e6f2ec; color: #1a5c44; border: 1px solid #b7d9c7; font-weight: 600; }
  .badge.plain { background: #efede6; color: #57534b; }
  .note { margin-top: 14px; padding: 10px 12px; background: #f8f7f3; border-left: 2px solid #c2412d; font-size: 12.5px; color: #3a3833; }
  .foot { margin-top: 18px; font-size: 12px; color: #68635a; }
</style>
</head>
<body>
<div class="sheet">
  <div class="eyebrow">Vektor · Zero-Cloud Verifiable Delivery Manifest</div>
  <h1>${escapeHtml(meta.title)}</h1>
  <div class="meta">
    <div><b>接收方 / Recipient</b>${escapeHtml(meta.recipient || '—')}</div>
    <div><b>关联单号 / Reference</b>${escapeHtml(meta.reference || '—')}</div>
    <div><b>打包时间 / Generated</b><span class="mono">${escapeHtml(formatStamp(meta.createdAt))}</span></div>
    <div><b>总计 / Total</b><span class="mono">${items.length} file(s) · ${escapeHtml(formatBytesText(meta.totalBytes))}</span></div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:42px">#</th>
        <th>交付文件 (files/)</th>
        <th class="num">大小</th>
        <th>校验状态</th>
        <th>SHA-256 指纹</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>
  ${meta.note ? `<div class="note"><b>交付备注：</b>${escapeHtml(meta.note)}</div>` : ''}
  <div class="foot">本清单由 Vektor 本地离线生成，不包含发件方本机磁盘路径。可通过同目录 <code>VERIFY.txt</code> 在离线环境逐文件核验 SHA-256 完整性。</div>
</div>
</body>
</html>
`;
}

export function buildDeliveryPackZip(
  store: Store,
  content: ContentIndex | null | undefined,
  opts: {
    title: string;
    recipient?: string;
    reference?: string;
    note?: string;
    fileIds: number[];
    allowSensitive?: boolean;
    vaultPath?: string | null;
  },
): {
  zipBuffer: Buffer;
  zipSha256: string;
  manifestHtml: string;
  verifyTxt: string;
  items: DeliveryPackManifestItem[];
  totalBytes: number;
} {
  const title = cleanText(opts.title, 120) || 'Vektor 安全交付包';
  const recipient = cleanText(opts.recipient, 120);
  const reference = cleanText(opts.reference, 80);
  const note = cleanText(opts.note, 400);

  const preview = previewDeliveryPack(store, content, {
    fileIds: opts.fileIds,
    vaultPath: opts.vaultPath,
  });

  const exportable = preview.items.filter((it) => it.included);
  if (!exportable.length) {
    throw new Error('所选文件中没有可安全导出的有效文件（已拦截凭据/密钥文件或原件不存在）');
  }

  const sensitiveItems = exportable.filter((it) => it.sensitiveHits.length > 0);
  if (sensitiveItems.length > 0 && !opts.allowSensitive) {
    throw new Error(
      `检测到 ${sensitiveItems.length} 份文件含疑似敏感信息（${sensitiveItems[0].sensitiveHits[0].label}），请勾选「确认包含敏感提示文件」或先移除后再打包`,
    );
  }

  const entries: Record<string, Uint8Array> = {};
  const manifestItems: DeliveryPackManifestItem[] = [];
  let totalBytes = 0;

  for (const it of exportable) {
    const row = store.getFile(it.fileId);
    if (!row || !row.path || !fs.existsSync(row.path)) continue;
    const rawBytes = fs.readFileSync(row.path);
    const sha256 = createHash('sha256').update(rawBytes).digest('hex');
    entries[`files/${it.safeName}`] = new Uint8Array(rawBytes);
    manifestItems.push({
      fileId: it.fileId,
      safeName: it.safeName,
      size: rawBytes.byteLength,
      sha256,
      sealVerified: it.sealVerified,
    });
    totalBytes += rawBytes.byteLength;
  }

  if (!manifestItems.length) {
    throw new Error('无法读取所选文件的本地内容');
  }

  const meta: DeliveryPackManifestMeta = {
    title,
    recipient,
    reference,
    note,
    createdAt: Date.now(),
    totalBytes,
  };
  const verifyTxt = formatDeliveryVerifyTxt(meta, manifestItems);
  const manifestHtml = formatDeliveryManifestHtml(meta, manifestItems);

  entries['VERIFY.txt'] = strToU8(verifyTxt);
  entries['MANIFEST.html'] = strToU8(manifestHtml);

  const zipped = zipSync(entries, { level: 6 });
  const zipBuffer = Buffer.from(zipped);
  const zipSha256 = createHash('sha256').update(zipBuffer).digest('hex');

  return { zipBuffer, zipSha256, manifestHtml, verifyTxt, items: manifestItems, totalBytes };
}

export function recordDeliveryPack(
  store: Store,
  input: {
    title: string;
    recipient?: string;
    reference?: string;
    note?: string;
    totalBytes: number;
    zipSha256: string;
    outputPath: string;
    items: DeliveryPackManifestItem[];
  },
): DeliveryPackRecord {
  ensureDeliveryPackSchema(store);
  const now = Date.now();
  const title = cleanText(input.title, 120) || 'Vektor 安全交付包';
  const recipient = cleanText(input.recipient, 120);
  const reference = cleanText(input.reference, 80);
  const note = cleanText(input.note, 400);
  const outputPath = cleanText(input.outputPath, 400);
  const zipSha256 = cleanText(input.zipSha256, 80);

  store.db.run(
    `INSERT INTO delivery_packs (title, recipient, reference, note, file_count, total_bytes, zip_sha256, output_path, items_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      title,
      recipient,
      reference,
      note,
      input.items.length,
      Math.max(0, Math.round(input.totalBytes)),
      zipSha256,
      outputPath,
      JSON.stringify(input.items),
      now,
    ],
  );
  const id = store.lastId();
  store.touch();
  return {
    id,
    title,
    recipient,
    reference,
    note,
    fileCount: input.items.length,
    totalBytes: Math.max(0, Math.round(input.totalBytes)),
    zipSha256,
    outputPath,
    items: input.items,
    createdAt: now,
  };
}

export function listDeliveryPacks(store: Store, limit = 100): DeliveryPackRecord[] {
  ensureDeliveryPackSchema(store);
  const cap = Math.max(1, Math.min(500, Math.floor(limit)));
  const rows = store.all(
    `SELECT * FROM delivery_packs ORDER BY created_at DESC, id DESC LIMIT ?`,
    [cap],
  );
  return rows.map((r) => {
    let items: DeliveryPackManifestItem[] = [];
    try {
      const parsed = JSON.parse(String(r.items_json ?? '[]'));
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = [];
    }
    return {
      id: Number(r.id),
      title: String(r.title ?? ''),
      recipient: String(r.recipient ?? ''),
      reference: String(r.reference ?? ''),
      note: String(r.note ?? ''),
      fileCount: Number(r.file_count ?? 0),
      totalBytes: Number(r.total_bytes ?? 0),
      zipSha256: String(r.zip_sha256 ?? ''),
      outputPath: String(r.output_path ?? ''),
      items,
      createdAt: Number(r.created_at ?? 0),
    };
  });
}

export function deleteDeliveryPack(store: Store, id: number): void {
  ensureDeliveryPackSchema(store);
  store.db.run('DELETE FROM delivery_packs WHERE id = ?', [Number(id)]);
  store.touch();
}
