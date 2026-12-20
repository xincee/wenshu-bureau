import WordExtractor from 'word-extractor';
export async function legacyWord(file:string){
 const doc=await new WordExtractor().extract(file);
 return doc.getBody();
}
