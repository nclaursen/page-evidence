import type {AnalyticsMetricValue,Period} from './core.js';

export type PageFeature='acquisition'|'behaviour'|'transitions';
export type PageEvidenceState='observed'|'not_observed'|'unsupported'|'not_configured'|'failed'|'partial';
export type PageMetric={label:string;unit:'count'|'seconds'|'ratio'|'provider_native';meaning:string};
export type PageEvidenceRow={dimensions:Record<string,string|null>;metrics:Record<string,AnalyticsMetricValue>};
export type PageReport={
  name:string;state:PageEvidenceState;scope:string;source:string;period:Period;fetchedAt:string;
  timezone:{basis:string;value:string|null};
  metrics:Record<string,PageMetric>;rows:PageEvidenceRow[];reason?:string;
  coverage:{fetchedRows:number;returnedRows:number;rowLimit:number;truncated:boolean;limitations:string[]};
};
export type PageFeatureEvidence={state:PageEvidenceState;reports:PageReport[];limitations:string[];unavailable?:Record<string,string>;availabilityCheck?:PageReport};
export type PageOperation=(period:Period,url:string,limit:number)=>Promise<PageFeatureEvidence>;

export function analyticsNumber(value:unknown,metric?:string):AnalyticsMetricValue{
  if(value===null||value===undefined||(typeof value==='string'&&!value.trim()))return null;
  const invalid=()=>Error(metric?`Analytics response contained a non-numeric ${metric} metric value.`:'Analytics response contained a non-numeric metric value.');
  if(typeof value!=='number'&&typeof value!=='string')throw invalid();
  const parsed=typeof value==='number'?value:Number(value);
  if(!Number.isFinite(parsed))throw invalid();
  return parsed;
}
export function analyticsRate(value:unknown,metric:string):AnalyticsMetricValue{
  if(typeof value==='string'&&value.trim().endsWith('%')){
    const raw=value.trim().slice(0,-1).trim();
    if(!raw)throw Error(`Analytics response contained a non-numeric ${metric} metric value.`);
    const parsed=analyticsNumber(raw,metric);return parsed===null?null:parsed/100;
  }
  return analyticsNumber(value,metric);
}
export const pageMetric=(label:string,unit:PageMetric['unit'],meaning:string):PageMetric=>({label,unit,meaning});
export function pageReport(name:string,source:string,scope:string,period:Period,metrics:Record<string,PageMetric>,rows:PageEvidenceRow[],limit:number,truncated=false,limitations:string[]=[]):PageReport{
  truncated=truncated||rows.length>limit;
  const missing=rows.some(row=>Object.keys(metrics).some(key=>row.metrics[key]===null||row.metrics[key]===undefined));
  return{name,source,scope,period,timezone:{basis:'provider_reporting_timezone_not_retrieved',value:null},fetchedAt:new Date().toISOString(),metrics,rows:rows.slice(0,limit),state:truncated||missing?'partial':rows.length?'observed':'not_observed',coverage:{fetchedRows:rows.length,returnedRows:Math.min(rows.length,limit),rowLimit:limit,truncated:truncated||rows.length>limit,limitations:[...limitations,...(missing?['Some returned metric values are unavailable, not zero.']:[])]}};
}
export function featureEvidence(reports:PageReport[],limitations:string[]=[],unavailable?:Record<string,string>):PageFeatureEvidence{
  const successful=reports.filter(report=>report.state==='observed'||report.state==='not_observed'||report.state==='partial');
  const state:PageEvidenceState=reports.some(report=>report.state==='partial')||(successful.length>0&&successful.length<reports.length)?'partial':successful.length?successful.some(report=>report.state==='observed')?'observed':'not_observed':reports.some(report=>report.state==='failed')?'failed':'unsupported';
  return{state,reports,limitations,...(unavailable?{unavailable}:{})};
}
export function unavailablePageFeature(state:'unsupported'|'not_configured'|'failed',reason:string):PageFeatureEvidence{return{state,reports:[],limitations:[reason]}}
export class UnsupportedPageReport extends Error{}
export async function isolatedPageReport(name:string,source:string,scope:string,period:Period,fetch:()=>Promise<PageReport>):Promise<PageReport>{
  try{return await fetch()}catch(error){return{...pageReport(name,source,scope,period,{},[],0),state:error instanceof UnsupportedPageReport?'unsupported':'failed',reason:error instanceof UnsupportedPageReport?'The provider does not support this dimension/metric combination.':'Optional analytics report could not be retrieved or validated; check source support, configuration and read access.'}};
}
