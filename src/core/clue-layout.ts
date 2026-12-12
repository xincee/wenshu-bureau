import { boundedConfidence, CLUE_KINDS, clueFingerprint, type ClueBatch, type ClueDocType, type ClueFact, type ClueKind, type ClueMeasure, type ClueQuote } from './clue-types';
import { CARD_H, type BoardEdge, type BoardItem } from './projects';
import type { FileRow } from './store';

const TOPIC_TERMS: Record<ClueKind, RegExp> = {
  价格: /报价|成本|单价|折扣|price|quote|cost/i,
  交期: /交期|交货|到货|发货|装柜|lead time|delivery|ship/i,
  质量: /质检|质量|不合格|验收|quality|inspection|defect/i,
  条款: /条款|付款|合同|账期|payment|terms|contract/i,
  资质: /资质|证书|认证|年检|certification|licen[cs]e/i,
  风险: /风险|复核|排查|risk|investigat/i,
  承诺: /承诺|保修|保障|promis|warranty/i,
  数字: /数量|规模|产能|quantity|capacity/i,
  其它: /$^/,
};

export interface ClueNoteGroup {
  id: string;
  topic: ClueKind;
  items: string[];
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Group AI-produced notes by their verified clue kind. Existing AI insights can use their own text to find a topic. */
export function clueNoteGroups(items: BoardItem[]): ClueNoteGroup[] {
  const topics = new Map<ClueKind, BoardItem[]>();
  for (const item of items) {
    if (item.type !== 'note') continue;
    const topic = item.meta?.clueFact?.kind ?? (item.meta?.derivedKind
      ? CLUE_KINDS.find((kind) => TOPIC_TERMS[kind].test(item.text)) : undefined);
    if (!topic || topic === '其它') continue;
    const notes = topics.get(topic) ?? [];
    notes.push(item);
    topics.set(topic, notes);
  }

  const groups: ClueNoteGroup[] = [];
  for (const [topic, notes] of topics) {
    const remaining = new Set(notes.sort((a, b) => a.id.localeCompare(b.id)));
    for (const start of remaining) {
      remaining.delete(start);
      const nearby = [start];
      for (const note of nearby) {
        for (const candidate of remaining) {
          const dx = Math.max(0, note.x - candidate.x - candidate.w, candidate.x - note.x - note.w);
          const dy = Math.max(0, note.y - candidate.y - candidate.h, candidate.y - note.y - note.h);
          if (Math.hypot(dx, dy) > 125) continue;
          remaining.delete(candidate);
          nearby.push(candidate);
        }
      }
      if (nearby.length < 2) continue;
      const left = Math.min(...nearby.map((i) => i.x)) - 19;
      const top = Math.min(...nearby.map((i) => i.y)) - 26;
      groups.push({
        id: start.id, topic, items: nearby.map((i) => i.id),
        x: left, y: top,
        w: Math.max(...nearby.map((i) => i.x + i.w)) - left + 19,
        h: Math.max(...nearby.map((i) => i.y + i.h)) - top + 19,
      });
    }
  }
  return groups;
}

export function clueNotesToAdd(items: BoardItem[], facts: ClueFact[], newId: () => string, besideFiles = false): BoardItem[] {
  const key = (fact: ClueFact) => JSON.stringify([fact.fileId, fact.line, fact.page, fact.snippet]);
  const known = new Set(items.flatMap((i) => i.meta?.clueFact ? [key(i.meta.clueFact)] : []));
  const pending = facts.filter((fact) => {
    const id = key(fact);
    if (known.has(id)) return false;
    known.add(id);
    return true;
  }).slice(0, Math.max(0, 5000 - items.length));
  if (!pending.length) return [];
  const left = besideFiles
    ? Math.max(0, ...items.map((item) => item.x + item.w)) + 56
    : Math.min(0, ...items.map((item) => item.x));
  let bottom = besideFiles
    ? Math.min(0, ...items.map((item) => item.y)) + 26
    : Math.max(0, ...items.map((item) => item.y + item.h)) + 56;
  const additions: BoardItem[] = [];
  const columns = besideFiles ? 3 : 4;
  const noteWidth = 248, noteHeight = 140;
  const stepX = noteWidth + 22, stepY = noteHeight + 26;
  for (const kind of CLUE_KINDS) {
    const selected = pending.filter((fact) => fact.kind === kind);
    if (!selected.length) continue;
    const previous = items.filter((item) => item.meta?.clueFact?.kind === kind);
    // Prefer attaching to the latest row. When a row is full or moved, start in a free area.
    const append = (fact: ClueFact, x: number, y: number) => {
      additions.push({ id: newId(), type: 'note', x, y, w: noteWidth, h: noteHeight, z: 0, color: 'gray',
        text: fact.snippet, fileId: null, fileName: '', filePath: '', kbId: null, meta: { clueFact: fact, role: 'evidence' } });
    };
    for (const old of previous) {
      const x = old.x + old.w + 24;
      if (x >= left + columns * stepX || items.concat(additions).some((i) =>
        i.x < x + noteWidth && i.x + i.w > x && i.y < old.y + noteHeight && i.y + i.h > old.y)) continue;
      append(selected.shift()!, x, old.y);
      if (!selected.length) break;
    }
    selected.forEach((fact, index) => {
      append(fact, left + index % columns * stepX, bottom + Math.floor(index / columns) * stepY);
    });
    bottom += selected.length ? Math.ceil(selected.length / columns) * stepY + 26 : 0;
  }
  return additions;
}

export function clueCharts(items: BoardItem[], files?: Map<number, FileRow>) {
  const categories = new Map<ClueDocType, number>();
  const buckets = new Map<string, ClueMeasure[]>();
  const timeline: { date: string; quote: ClueQuote }[] = [];
  const seen = new Set<number>();
  for (const item of items) {
    const extract = item.meta?.clueExtract;
    if (item.type !== 'file' || !extract || item.fileId !== extract.fileId || seen.has(extract.fileId)) continue;
    const file = files?.get(extract.fileId);
    if (files && (!file || clueFingerprint(file) !== extract.fingerprint)) continue;
    seen.add(extract.fileId);
    categories.set(extract.docType, (categories.get(extract.docType) ?? 0) + 1);
    if (extract.date && extract.dateQuote) timeline.push({ date: extract.date, quote: extract.dateQuote });
    for (const measure of extract.measurements) {
      const key = JSON.stringify([measure.metric.normalize('NFKC').toLowerCase(), measure.unit.normalize('NFKC').toLowerCase()]);
      const rows = buckets.get(key) ?? [];
      if (rows.some((r) => r.quote.fileId === measure.quote.fileId && r.value === measure.value)) continue;
      rows.push(measure);
      buckets.set(key, rows);
    }
  }
  return {
    categories: [...categories].sort((a, b) => b[1] - a[1]),
    timeline: timeline.sort((a, b) => a.date.localeCompare(b.date)),
    comparisons: [...buckets.values()].filter((rows) => new Set(rows.map((r) => r.quote.fileId)).size >= 2),
  };
}

export function applyClueBatch(
  board: { items: BoardItem[]; edges: BoardEdge[] }, batch: ClueBatch, files: Map<number, FileRow>,
  newId: () => string, autoConfirm: boolean, newNoteId?: () => string,
) {
  const updates = new Map(batch.cards.map((c) => [c.itemId, c]));
  const fresh = new Set<string>();
  const items: BoardItem[] = board.items.map((item) => {
    const result = updates.get(item.id);
    const file = files.get(item.fileId ?? 0);
    if (!result || !file || item.fileId !== result.extract.fileId || clueFingerprint(file) !== result.extract.fingerprint) return item;
    const role = item.meta?.userFixed ? item.meta.role : result.extract.role;
    if (result.fresh && !item.meta?.userFixed && item.x === result.x && item.y === result.y) fresh.add(item.id);
    const compact = fresh.has(item.id) && file.thumb !== 'ok' &&
      /^(txt|docx|xlsx|xlsm|csv|tsv|pdf|eml|md)$/i.test(file.ext) && item.h === CARD_H;
    return { ...item, ...(compact ? { h: 152 } : {}), meta: { ...item.meta, role,
      ...(item.meta?.clueExtract && item.meta.clueExtract.fingerprint !== result.extract.fingerprint ? {previousExtract:item.meta.clueExtract} : {}),
      clueExtract: result.extract, aiConfidence: result.extract.confidence } };
  });
  const fixed = items.filter((item) => !fresh.has(item.id));
  const left = Math.min(0, ...fixed.map((i) => i.x));
  const top = Math.min(0, ...fixed.map((i) => i.y));
  const right = Math.max(left, ...fixed.map((i) => i.x + i.w));
  const bottom = Math.max(top, ...fixed.map((i) => i.y + i.h));
  const freshItems = items.filter((i) => fresh.has(i.id));
  const maxW = Math.max(220, ...freshItems.map((i) => i.w));
  const maxH = Math.max(160, ...freshItems.map((i) => i.h));
  const options = freshItems.filter((i) => i.meta?.role === 'option');
  const premises = freshItems.filter((i) => i.meta?.role === 'premise');
  const evidence = freshItems.filter((i) => !options.includes(i) && !premises.includes(i))
    .sort((a, b) => (a.meta?.clueExtract?.docType ?? '').localeCompare(b.meta?.clueExtract?.docType ?? ''));
  const positions = new Map<string, { x: number; y: number }>();
  const stepX = maxW + 32, stepY = maxH + 30;
  const columns = Math.max(3, Math.min(5, Math.max(options.length, Math.ceil(Math.sqrt(evidence.length + 1)))));
  const optionRows = Math.ceil(options.length / columns);
  const optionTop = fixed.length ? top - optionRows * stepY - 26 : top;
  const evidenceTop = fixed.length ? bottom + 36 : optionTop + optionRows * stepY;
  options.forEach((item, i) => positions.set(item.id, { x: left + i % columns * stepX, y: optionTop + Math.floor(i / columns) * stepY }));
  premises.forEach((item, i) => positions.set(item.id, {
    x: Math.max(right + 32, left + columns * stepX + 16), y: evidenceTop + i * stepY,
  }));
  const names = (item: BoardItem) => {
    const extract = item.meta?.clueExtract;
    return new Set([...(extract?.parties ?? []), ...(extract?.clues.flatMap((c) => c.entities) ?? [])]);
  };
  const occupied = new Set<number>();
  evidence.forEach((item, index) => {
    const row = Math.floor(index / columns);
    const anchor = row * columns;
    const own = names(item);
    const matches = options.map((option) => [...names(option)].filter((name) => own.has(name)).length);
    const best = Math.max(0, ...matches);
    const preferred = best ? matches.flatMap((value, i) => value === best ? [i % columns] : []) : [0];
    const slots = Array.from({ length: columns }, (_, i) => i)
      .sort((a, b) => Math.min(...preferred.map((c) => Math.abs(a - c))) - Math.min(...preferred.map((c) => Math.abs(b - c))));
    const slot = anchor + slots.find((column) => !occupied.has(anchor + column))!;
    occupied.add(slot);
    positions.set(item.id, { x: left + (slot % columns) * stepX, y: evidenceTop + row * stepY });
  });
  const active = new Map(items.map((item) => [item.id, item]));
  const revisions = new Map((batch.revisions ?? []).map((revision) => [revision.before.id, revision]));
  const edges = board.edges.flatMap((edge) => {
    const revision = revisions.get(edge.id);
    if (!revision || edge.meta?.status !== 'suggested' || edge.meta.relationType !== '矛盾冲突' || edge.meta.cardId ||
      edge.from !== revision.before.from || edge.to !== revision.before.to || edge.label !== revision.before.label ||
      JSON.stringify(edge.meta.quotes) !== JSON.stringify(revision.before.meta?.quotes)) return [edge];
    const live = [edge.from, edge.to].map((id) => files.get(active.get(id)?.fileId ?? 0));
    if (live.some((file, index) => !file || clueFingerprint(file) !== revision.fingerprints[index])) return [edge];
    if (!revision.after?.meta) return [];
    return [{
      ...edge, label: revision.after.label, arrow: revision.after.arrow,
      meta: { ...revision.after.meta, clueBend: edge.meta.clueBend },
    }];
  });
  for (const incoming of batch.edges) {
    const meta = incoming.meta;
    const sources = meta?.quotes;
    if (!meta || sources?.length !== 2 || !active.has(incoming.from) || !active.has(incoming.to) ||
      sources.some((q) => {
        const item = active.get(q.itemId);
        const file = files.get(q.fileId);
        return !file || item?.fileId !== q.fileId || item.meta?.clueExtract?.fingerprint !== clueFingerprint(file);
      })) continue;
    const duplicate = edges.some((e) => e.kind === 'relation' &&
      ((e.from === incoming.from && e.to === incoming.to) || (e.from === incoming.to && e.to === incoming.from)) &&
      (e.meta?.status !== 'rejected' || e.meta.relationType === meta.relationType));
    if (duplicate) continue;
    const rating=meta.confidence===undefined?undefined:boundedConfidence(meta.confidence,
      sources.map(q=>active.get(q.itemId)!.meta!.clueExtract!));
    const confirmed = autoConfirm && (rating ?? 0) >= .85 && meta.relationType !== '矛盾冲突';
    edges.push({ ...incoming, id: newId(), meta: { ...meta, confidence:rating, status: confirmed ? 'confirmed' : 'suggested', suggested: !confirmed } });
  }
  const arranged = items.map((i) => positions.has(i.id) ? { ...i, ...positions.get(i.id) } : i);
  if (newNoteId) {
    const topics = new Set(arranged.filter((i) => updates.has(i.id))
      .flatMap((i) => i.meta?.clueExtract?.clues.map((c) => c.kind) ?? []));
    const facts = arranged.flatMap((i) => {
      const extract = i.meta?.clueExtract;
      const file = files.get(i.fileId ?? 0);
      return extract && file && extract.fingerprint === clueFingerprint(file) ? extract.clues : [];
    });
    const fileCount = new Set(facts.map((fact) => fact.fileId)).size;
    const grouped = fileCount === 1 ? facts.slice(0, 8) : [...topics].flatMap((kind) => {
      if (kind === '其它') return [];
      const byFile = new Map<number, ClueFact>();
      for (const fact of facts) if (fact.kind === kind && !byFile.has(fact.fileId)) byFile.set(fact.fileId, fact);
      return byFile.size > 1 ? [...byFile.values()] : [];
    });
    arranged.push(...clueNotesToAdd(arranged, grouped, newNoteId, !arranged.some((item) => item.meta?.clueFact)));
  }
  return { items: arranged, edges };
}
