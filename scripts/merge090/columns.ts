type Mapping=Record<string,number>;
function signature(kind:string,headers:string[]){
 const names=headers.map(v=>v.normalize('NFKC').trim().toLowerCase());
 if(!names.length||names.some(n=>!n||n.length>120)||new Set(names).size!==names.length)return;
 return {names,key:'trade:columns:v1:'+JSON.stringify([kind,[...names].sort()])}
}
export function recall(store:any,kind:string,headers:string[],fallback:Mapping){
 const schema=signature(kind,headers);
 if(schema){
  const record=store.getKv(schema.key);
  if(record){
   const fields=JSON.parse(record) as Record<string,string>;
   const mapping=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,schema.names.indexOf(v)]));
   if(Object.values(mapping).every(i=>i>=0))return {mapping,remembered:true};
  }
 }
 return {mapping:fallback,remembered:false};
}
export function learn(store:any,kind:string,headers:string[],mapping:Mapping){
 const schema=signature(kind,headers);
 if(!schema)return;
 const pairs=Object.entries(mapping).filter(([,i])=>i>=0);
 if(!pairs.length||new Set(pairs.map(([,i])=>i)).size!==pairs.length||pairs.some(([,i])=>!Number.isInteger(i)||!schema.names[i]))return;
 store.setKv(schema.key,JSON.stringify(Object.fromEntries(pairs.map(([k,i])=>[k,schema.names[i]]))));
 store.save();
}
