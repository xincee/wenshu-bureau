// The legacy DOC and ZIP readers ship without declarations. Keep the subset we call typed.
declare module 'word-extractor' {
  export default class WordExtractor {
    extract(file:string):Promise<{getBody():string}>;
  }
}
declare module 'yauzl' {
  import type {Readable} from 'node:stream';
  export interface Entry {fileName:string;uncompressedSize:number}
  export interface ZipFile {
    readEntry():void;
    close():void;
    on(event:'error',callback:(error:Error)=>void):this;
    on(event:'end',callback:()=>void):this;
    on(event:'entry',callback:(entry:Entry)=>void):this;
    openReadStream(entry:Entry,callback:(error:Error|null,stream:Readable)=>void):void;
  }
  export function fromBuffer(data:Buffer,options:{lazyEntries:boolean;autoClose:boolean},callback:(error:Error|null,zip:ZipFile)=>void):void;
}
