import { analyzeClueFile, recheckClueConflict, suggestClueConnections, type ClueCardInput, type ClueChatFn, type ClueText } from '../core/clueai';
import { AiError } from '../core/ai';
import { clueFingerprint, type ClueJobState } from '../core/clue-types';
import type { TextIndex } from '../core/kbsearch';
import { getBoard, type BoardItem } from '../core/projects';
import type { FileRow, Store } from '../core/store';

const modelFailure = (error: unknown) => error instanceof AiError ? `ai-${error.code}` : undefined;

interface Job {
  abort: AbortController;
  pending: Map<string, boolean>;
  processed: Set<string>;
  state: ClueJobState;
}

export class ClueJobs {
  private jobs = new Map<number, Job>();
  private nextId = 0;

  constructor(private readonly source: {
    store: () => Store;
    index: () => TextIndex | null;
    read: (f: FileRow, signal: AbortSignal) => Promise<ClueText>;
    cached: (f: FileRow) => ClueText | undefined;
    chat: (id: number, signal: AbortSignal) => ClueChatFn;
    budget: () => number;
    decisionQuestion: (id: number) => string;
    fullText?: (id: number) => boolean;
  }) {}

  state(id: number): ClueJobState {
    const job = this.jobs.get(id);
    if (!job) return { status: 'idle', total: 0, completed: 0, failures: [] };
    if (job.state.status === 'running') return { ...job.state, batch: undefined };
    return job.state;
  }

  start(id: number, itemIds?: string[], freshIds: string[] = []): ClueJobState {
    // Check the current endpoint and project permission before accepting new work.
    this.source.chat(id, new AbortController().signal);
    const board = getBoard(this.source.store(), id);
    const requested = itemIds ? new Set(itemIds) : null;
    const fresh = new Set(freshIds);
    const visible = board.items.filter((item) => item.type === 'file' && item.fileId !== null && (!requested || requested.has(item.id)));
    if (!visible.length) return this.state(id);
    const running = this.jobs.get(id);
    if (running?.state.status === 'running') {
      for (const item of visible) {
        if (running.processed.has(item.id) || running.pending.has(item.id)) continue;
        running.pending.set(item.id, fresh.has(item.id));
        running.state.total++;
      }
      return this.state(id);
    }
    const previous = running?.state.batch;
    const job: Job = {
      abort: new AbortController(), pending: new Map(visible.map((i) => [i.id, fresh.has(i.id)])), processed: new Set(),
      state: { status: 'running', total: visible.length, completed: 0, failures: [], phase: 'reading',
        batch: { id: ++this.nextId, cards: previous?.cards ?? [], edges: previous?.edges ?? [], revisions: previous?.revisions ?? [] } },
    };
    this.jobs.set(id, job);
    void this.run(id, job);
    return this.state(id);
  }

  cancel(id: number) {
    this.jobs.get(id)?.abort.abort();
  }

  cancelAll(clear = false) {
    for (const job of this.jobs.values()) job.abort.abort();
    if (clear) this.jobs.clear();
  }

  acknowledge(id: number, batchId: number) {
    const job = this.jobs.get(id);
    if (job?.state.batch?.id === batchId && job.state.status !== 'running') job.state.batch = undefined;
  }

  private async run(project: number, job: Job) {
    const batch = job.state.batch!;
    const signal = job.abort.signal;
    const cache = new Map<string, ClueCardInput>();
    const ready = new Set<string>();
    const revisions = new Map((batch.revisions ?? []).map((revision) => [revision.before.id, revision]));
    const chat: ClueChatFn = (messages, schema) => this.source.chat(project, signal)(messages, schema);
    try {
      const question = this.source.decisionQuestion(project);
      const ref = (item: BoardItem, file: FileRow) => {
        const analyzed = batch.cards.find((c) => c.itemId === item.id)?.extract ?? item.meta?.clueExtract;
        const source = this.source.cached(file);
        if (analyzed?.fingerprint === clueFingerprint(file) && source) cache.set(item.id, { item, file, source, extract: analyzed });
      };
      const initial = getBoard(this.source.store(), project);
      const files = new Map(initial.files.map((f) => [f.id, f]));
      for (const item of initial.items) {
        const file = files.get(item.fileId ?? 0);
        if (file && item.type === 'file') ref(item, file);
      }
      // This loop also picks up drops that arrive while the worker is linking the current batch.
      while (job.pending.size || ready.size) {
        signal.throwIfAborted();
        const current = job.pending.entries().next().value;
        if (current) {
          const [id, fresh] = current;
          job.pending.delete(id);
          job.processed.add(id);
          job.state.phase = 'reading';
          const board = getBoard(this.source.store(), project);
          const item = board.items.find((i) => i.id === id);
          const file = board.files.find((f) => f.id === item?.fileId);
          if (item && file) {
            try {
              const indexed = cache.get(id);
              const source = indexed?.source ?? await this.source.read(file, signal);
              const fullText = this.source.fullText?.(project) ?? true;
              const coverage = indexed?.extract.coverage;
              const unchanged = !!indexed && !!coverage && indexed.extract.decisionQuestion === question &&
                (!question || !fullText || coverage.read === coverage.blocks);
              const extract = unchanged ? indexed.extract : await analyzeClueFile(id, file, source, chat, this.source.budget(), question, fullText);
              signal.throwIfAborted();
              if (!unchanged) batch.cards.push({ itemId: id, x: item.x, y: item.y, fresh, extract });
              cache.set(id, { item, file, source, extract });
              ready.add(id);
            } catch (error) {
              if (signal.aborted) throw error;
              const reason = error instanceof Error && /^(no-text|no-citations|unsupported|missing|ocr-timeout)$/.test(error.message)
                ? error.message : modelFailure(error) ?? 'analysis-failed';
              job.state.failures.push({ itemId: id, name: file.name, reason });
            }
          }
          job.state.completed++;
          continue;
        }
        job.state.phase = 'linking';
        const id = ready.values().next().value!;
        ready.delete(id);
        const anchor = cache.get(id)!;
        try {
          const board = getBoard(this.source.store(), project);
          const currentIds = new Set(board.items.map((item) => item.id));
          if (!currentIds.has(id)) continue;
          const related = [...cache.values()].filter((card) => currentIds.has(card.item.id));
          for (const before of board.edges) {
            const meta = before.meta;
            if (revisions.has(before.id) || (before.from !== id && before.to !== id) || meta?.status !== 'suggested' ||
              meta.relationType !== '矛盾冲突' || !meta.suggested || meta.cardId || meta.summary) continue;
            const from = cache.get(before.from), to = cache.get(before.to);
            if (!from || !to) continue;
            const after = recheckClueConflict(before, from, to);
            const revision = { before, after, fingerprints: [clueFingerprint(from.file), clueFingerprint(to.file)] as [string, string] };
            (batch.revisions ??= []).push(revision);
            revisions.set(before.id, revision);
          }
          const currentEdges = board.edges.flatMap((edge) => {
            const revision = revisions.get(edge.id);
            if (!revision || edge.meta?.status !== 'suggested') return [edge];
            return revision.after ? [revision.after] : [];
          });
          const edges = await suggestClueConnections(anchor, related, [...currentEdges, ...batch.edges],
            chat, this.source.index() ?? undefined, this.source.budget());
          signal.throwIfAborted();
          batch.edges.push(...edges);
        } catch (error) {
          if (signal.aborted) throw error;
          job.state.failures.push({ itemId: id, name: anchor.file.name, reason: modelFailure(error) ?? 'link-failed' });
        }
      }
      job.state.status = 'done';
    } catch {
      job.state.status = signal.aborted ? 'cancelled' : 'done';
    }
  }
}
