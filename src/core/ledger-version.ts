import {sha256Hex} from './projects';
import type {Material} from './lattice';
import type {budgetLedger} from './budget-ledger';

export function ledgerVersions(sources:Material[],ledger:ReturnType<typeof budgetLedger>) {
  const files=new Map(sources.map(s=>[s.id,s.fileVersion]));
  return ledger.flatMap(p=>p.lines.map(line=>{
    const refs=line.rows.map(r=>{
      const file=files.get(r.ref);
      return {ref:r.choice,digest:sha256Hex(JSON.stringify([file?.id,file?.revision,r.yuan,r.text,...(r.choice===r.ref?[]:[r.start])]))};
    });
    return {local:line.key,key:sha256Hex(line.key),refs,automatic:line.automatic,
      version:sha256Hex(JSON.stringify(refs.map(r=>r.digest).sort()))};
  }));
}
