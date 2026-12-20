// The loopback fixture uses no API key. Treat encrypted storage as unavailable
// in this test process only. No application methods or on-disk settings change.
export async function noKeyFixture(app,data){
 if(process.platform!=='darwin')return;
 await app.evaluate(({app,safeStorage},dir)=>{
  if(process.env.SUKU_E2E!=='1'||app.getPath('userData')!==dir||dir!==process.env.SUKU_DATA_DIR)
   throw Error('Expected an isolated desktop profile');
  if(process.getBuiltinModule('node:fs').existsSync(process.getBuiltinModule('node:path').join(dir,'ai-key.bin')))
   throw Error('Expected a fresh profile without AI credentials');
  Object.defineProperty(safeStorage,'isEncryptionAvailable',{configurable:true,value:()=>false});
 },data);
}
