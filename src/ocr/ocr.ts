/**
 * Hidden low-priority window: pulls PDF / image jobs from the main process, extracts the PDF text layer
 * (pdf.js) and runs OCR (tesseract.js, chi_sim + eng, bundled — nothing is downloaded), then reports the text.
 * Closes itself when there is nothing left to do.
 */
import {extractPdf,extractImage,finishOcr} from './extract';
const bridge = (window as unknown as { suku: { call: (method: string, ...args: unknown[]) => Promise<any> } }).suku;

interface Job { id: number; ext: string; name: string; size: number; kind: 'pdf' | 'image'; ocr: boolean }

const MAX_BYTES = 150 * 1024 * 1024;

const status = (s: string) => {
  document.getElementById('s')!.textContent = s;
};

async function fetchBytes(id: number) {
  const r = await fetch(`suku://app/media/${id}`);
  if (!r.ok) throw new Error(`读取失败 ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

async function loop() {
  let idleRounds = 0;
  for (;;) {
    const jobs: Job[] = await bridge.call('contentJobs', 1);
    if (!jobs.length) {
      if (++idleRounds >= 3) break;
      await new Promise((r) => setTimeout(r, 4000));
      continue;
    }
    idleRounds = 0;
    for (const job of jobs) {
      status(`处理 ${job.name}`);
      let res: { status: string; text?: string; method?: string; pages?: string[] };
      try {
        if (job.size > MAX_BYTES) res = { status: 'skipped' };
        else res = job.kind === 'pdf' ? await extractPdf(await fetchBytes(job.id),job,status) : await extractImage(await fetchBytes(job.id));
      } catch (e: any) {
        console.warn('content job failed', job.id, String(e?.message ?? e).slice(0, 200));
        res = { status: 'error' };
      }
      await bridge.call('saveContentResult', job.id, res);
      // Leave CPU to the rest of the machine between files.
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  status('空闲');
  try {
    await finishOcr();
  } catch {
    /* ignore */
  }
  window.close();
}

void loop();
