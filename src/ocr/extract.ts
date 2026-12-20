import { createWorker, type Worker } from 'tesseract.js';
import { cleanOcrText, looksScanned } from '../core/ocrtext';


const BASE = 'suku://app/vendor';
const MAX_PDF_TEXT_PAGES = 200;
const MAX_OCR_PAGES = 15;
const MAX_IMAGE_SIDE = 2400;

let worker: Worker | null = null;
let pdfjs: any = null;


async function getWorker() {
  if (!worker) {
    worker = await createWorker(['chi_sim', 'eng'], 1, {
      workerPath: `${BASE}/tesseract/worker.min.js`,
      corePath: `${BASE}/tesseract/tesseract-core-simd-lstm.wasm.js`,
      langPath: `${BASE}/tessdata`,
      cacheMethod: 'none',
      workerBlobURL: false,
      gzip: true,
    });
  }
  return worker;
}

async function getPdfjs() {
  if (!pdfjs) {
    // Plain static file served by the app; loaded on first use only.
    const url = [BASE, 'pdfjs/pdf.min.mjs'].join('/');
    pdfjs = await import(url);
    pdfjs.GlobalWorkerOptions.workerSrc = `${BASE}/pdfjs/pdf.worker.min.mjs`;
  }
  return pdfjs;
}


async function ocrCanvas(c: HTMLCanvasElement | OffscreenCanvas) {
  // A clipped neighbouring window can leave a thin vertical stripe at the edge.
  // Mask it only when a white gutter completely separates it from the document.
  if(c.width>=300&&c.height>=200){
    const ctx=c.getContext('2d')!;
    const edge=Math.ceil(c.width/300), gutter=Math.min(16,Math.floor(c.width/30));
    for(const right of [false,true]){
      const left=right?c.width-edge-gutter:0;
      const pixels=ctx.getImageData(left,0,edge+gutter,c.height).data;
      let noise=0,clear=true;
      for(let i=0;i<pixels.length;i+=4){
        if(pixels[i+3]<180||Math.min(pixels[i],pixels[i+1],pixels[i+2])>210)continue;
        const x=(i/4)%(edge+gutter);
        if(right?x>=gutter:x<edge)noise++;else{clear=false;break}
      }
      if(clear&&noise>4){ctx.fillStyle='#fff';ctx.fillRect(right?c.width-edge:0,0,edge,c.height)}
    }
  }
  const w = await getWorker();
  const { data } = await w.recognize(c as any);
  // Photos without text give low confidence noise.
  if ((data.confidence ?? 0) < 40) return '';
  return cleanOcrText(data.text ?? '');
}

function toCanvas(src: ImageBitmap) {
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(src.width * scale));
  c.height = Math.max(1, Math.round(src.height * scale));
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}


export async function extractImage(bytes:Uint8Array) {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
  const c = toCanvas(bmp);
  bmp.close();
  const text = await ocrCanvas(c);
  return { status: 'ok', text, method: 'ocr' };
}

export async function extractPdf(data:Uint8Array,job:{name:string;ocr:boolean;retryAtNative?:(text:string)=>boolean;preferNative?:(original:string,retry:string)=>boolean},status:(s:string)=>void) {
  const lib = await getPdfjs();
  const task = lib.getDocument({
    data,
    isEvalSupported: false,
    cMapUrl: `${BASE}/pdfjs/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${BASE}/pdfjs/standard_fonts/`,
    wasmUrl: `${BASE}/pdfjs/wasm/`,
    useSystemFonts: false,
  });
  try {
    const doc = await task.promise;
    const parts: string[] = [];
    const pages = Math.min(doc.numPages, MAX_PDF_TEXT_PAGES);
    for (let i = 1; i <= pages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      parts.push(tc.items.map((it: any) => (it.str ?? '') + (it.hasEOL ? '\n' : '')).join(''));
      page.cleanup();
    }
    const layer = parts.join('\n');
    if (!looksScanned(layer, pages)) return { status: 'ok', text: layer, method: 'pdf-text', pages: parts, totalPages: doc.numPages };
    if (!job.ocr) return { status: 'skipped', text: '', method: '' };
    const out: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, MAX_OCR_PAGES); i++) {
      status(`识别 ${job.name} 第 ${i} 页`);
      const page = await doc.getPage(i);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = Math.min(3, 2000 / Math.max(vp1.width, vp1.height));
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width);
      c.height = Math.round(vp.height);
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise;
      let recognized=await ocrCanvas(c);
      if (i<=3 && scale>1.1 && job.retryAtNative?.(recognized)) {
        status(`复核 ${job.name} 第 ${i} 页`);
        for(const size of [1,(1+scale)/2]){
          const view=page.getViewport({scale:size});
          c.width=Math.max(1,Math.round(view.width));
          c.height=Math.max(1,Math.round(view.height));
          await page.render({canvasContext:ctx,canvas:c,viewport:view}).promise;
          const retry=await ocrCanvas(c);
          if(job.preferNative?.(recognized,retry)){recognized=retry;break}
        }
      }
      out.push(recognized);
      page.cleanup();
    }
    const combined = parts.map((part, i) => [part.trim(), out[i]?.trim()].filter(Boolean).join('\n'));
    return { status: 'ok', text: combined.join('\n'), method: 'ocr', pages: combined, totalPages: doc.numPages };
  } finally {
    // pdf.js 6: the loading task owns the document and its worker.
    await task.destroy().catch(() => undefined);
  }
}


export async function finishOcr() { const current=worker; worker=null; await current?.terminate(); }
