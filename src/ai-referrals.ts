import type {Period} from './core.js';
import {periodLength} from './date-range.js';
import {isInstructionLike} from './query-safety.js';

export type AiState='observed'|'partial'|'unsupported'|'failed';
export type AiReferralRow={assistant:string|null;visits:number|null;actions:number|null;bounceRate:number|null;conversions:number|null};
export type AiSplit={
  state:AiState; reason?:string; channelVisits:number|null; assistants:AiReferralRow[];
  reconciliation?:{fetchedAssistantVisits:number|null;displayedAssistantVisits:number|null;difference:number|null;matched:boolean|null;reason:string};
  coverage?:{fetchedRows:number;returnedRows:number;displayTruncated:boolean;sourceCapReached:boolean;withheldLabels:number;incompleteMetricRows:number};
};
export const AI_LIMIT_MAX=25;
export const AI_WEEK_MAX=26;
export const aiTextFields=['assistant','source','url','description','values'];

export function safeAiText(value:unknown,max=200):string|null{
  if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f\u007f]/.test(value))return null;
  let decoded=value;
  try{decoded=decodeURIComponent(decoded)}catch{}
  return isInstructionLike(value)||isInstructionLike(decoded.replace(/[-_+/]+/g,' '))?null:value;
}

const day=86400000;
const iso=(value:number)=>new Date(value).toISOString().slice(0,10);
export function aiWeeks(range:Period){
  const start=Date.parse(range.start),end=Date.parse(range.end);
  const first=start+((8-new Date(start).getUTCDay())%7)*day;
  const last=end-new Date(end).getUTCDay()*day;
  const weeks=Math.max(0,Math.floor((last-first+day)/(7*day)));
  const selected=Math.min(weeks,AI_WEEK_MAX);
  const periods=Array.from({length:selected},(_,index)=>{
    const monday=last-(selected-index-1)*7*day-6*day;
    return{start:iso(monday),end:iso(monday+6*day)};
  });
  return{periods,omittedWeeks:weeks-selected,excludedEdgeDays:periodLength(range)-weeks*7};
}
