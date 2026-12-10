import {extractImage,extractPdf,finishOcr} from '../ocr/extract';
export {finishOcr};
export async function tradeOcr(file:File,progress:(message:string)=>void) {
  if(!/\.(pdf|png|jpe?g|webp)$/i.test(file.name))return '';
  const bytes=new Uint8Array(await file.arrayBuffer());
  const result=/\.pdf$/i.test(file.name)?await extractPdf(bytes,{name:file.name,ocr:true},progress):await extractImage(bytes);
  return result.text||'';
}
