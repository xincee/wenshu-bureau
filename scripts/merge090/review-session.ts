// A single in-memory handoff between workbench visits. Do not
// serialize source documents to web storage or restore across a store switch.
export type ReviewSession={
 scope:string;docs:any[];active:string;filter:string;only:boolean;docKey:string;
 comparison?:string;viewed:ReadonlySet<string>;
};
let pending:ReviewSession|undefined;
export function handoffReview(value:ReviewSession){pending=value.scope&&value.docs.length?value:undefined}
export function lastReview(scope:string){return scope&&scope===pending?.scope?pending:undefined}
export function forgetReview(){pending=undefined}
