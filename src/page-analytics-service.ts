import {analyticsProvider,type AnalyticsProvider} from './analytics.js';
import {config,evidenceIdentity,normalize,pageKey,type Config,type Period} from './core.js';
import {resolveDates,selectDates,type DateInput} from './date-range.js';
import {freshness,QUERY_TTL_MS} from './freshness.js';
import {unavailablePageFeature,type PageFeature,type PageFeatureEvidence,type PageOperation} from './page-analytics.js';

export type PageAnalyticsInput=DateInput&{url:string;limit?:number;refresh?:boolean};
const operations:Record<PageFeature,'pageAcquisition'|'pageBehaviour'|'pageTransitions'>={acquisition:'pageAcquisition',behaviour:'pageBehaviour',transitions:'pageTransitions'};
const cache=new Map<string,{scope:string;createdAt:number;promise:Promise<{current:PageFeatureEvidence;previous:PageFeatureEvidence;fetchedAt:string}>}>();
const cacheScope=(c:Config)=>JSON.stringify([c.dataDir,evidenceIdentity(c).fingerprint]);
export function clearPageAnalyticsCache(c?:Config){for(const [key,entry]of cache)if(!c||entry.scope===cacheScope(c))cache.delete(key)}
export function pageAnalyticsCacheStatus(c:Config){const entries=[...cache.values()].filter(entry=>entry.scope===cacheScope(c));return{entries:entries.length,expiredEntries:entries.filter(entry=>Date.now()-entry.createdAt>=QUERY_TTL_MS).length,maximumProcessEntries:30,ttlSeconds:QUERY_TTL_MS/1000}}

async function fetchPeriod(provider:AnalyticsProvider,operation:PageOperation|undefined,period:Period,url:string,limit:number):Promise<PageFeatureEvidence>{
  if(!operation)return unavailablePageFeature('unsupported',provider.name==='engage'?'This Engage aggregate API capability has not been verified; existing page evidence is still available.':'The selected provider does not support this optional capability.');
  try{return await operation.call(provider,period,url,limit)}catch{return unavailablePageFeature('failed','Optional analytics evidence could not be retrieved or validated; check provider configuration, source support and read access. No zero or absence is inferred.')}
}
async function pageAnalytics(feature:PageFeature,input:PageAnalyticsInput){
  const c=config(),limit=input.limit??10;
  if(!Number.isInteger(limit)||limit<1||limit>50)throw Error('limit must be a whole number from 1 to 50.');
  const selection=resolveDates(c.lag,selectDates(input));
  let parsed:URL;
  try{parsed=new URL(input.url)}catch{throw Error('URL must be an absolute HTTP or HTTPS URL on the configured site.')}
  if(!pageKey(input.url,c))throw Error('URL must belong to the configured site and use HTTP or HTTPS.');
  const url=new URL(normalize(parsed.href,c),parsed.origin).href;
  const scope=cacheScope(c),key=JSON.stringify([scope,feature,url,selection.range,limit]);
  if(input.refresh)cache.delete(key);
  let entry=cache.get(key),cached=Boolean(entry&&Date.now()-entry.createdAt<QUERY_TTL_MS);
  if(!cached){
    if(cache.size>=30)cache.delete(cache.keys().next().value as string);
    const promise=(async()=>{
      let provider:AnalyticsProvider;
      try{provider=analyticsProvider(c)}catch{return{current:unavailablePageFeature('not_configured','Analytics provider configuration is incomplete.'),previous:unavailablePageFeature('not_configured','Analytics provider configuration is incomplete.'),fetchedAt:new Date().toISOString()}}
      const operation=provider[operations[feature]];
      const [current,previous]=await Promise.all([fetchPeriod(provider,operation,selection.range.current,url,limit),fetchPeriod(provider,operation,selection.range.previous,url,limit)]);
      return{current,previous,fetchedAt:new Date().toISOString()};
    })();
    entry={scope,createdAt:Date.now(),promise};cache.set(key,entry);
    // Failed/incomplete report calls should be retried without waiting for cache expiry.
    const created=entry;
    void promise.then(result=>{if([result.current,result.previous].some(value=>value.state==='failed'||value.state==='not_configured'||value.reports.some(report=>report.state==='failed'))&&cache.get(key)===created)cache.delete(key)},()=>{if(cache.get(key)===created)cache.delete(key)});
  }
  const result=await entry!.promise;
  const states=[result.current.state,result.previous.state];
  const state=states.includes('partial')||new Set(states).size>1?'partial':result.current.state;
  return{profile:c.profile,site:{domain:c.domain,gscProperty:c.gscProperty},analyticsProvider:c.analyticsProvider,identity:evidenceIdentity(c),feature,state,url,requestedUrl:input.url,windowDays:selection.windowDays,periods:selection.range,...(selection.dateSelection?{dateSelection:selection.dateSelection}:{}),reportingLagDays:c.lag,freshness:freshness(result.fetchedAt,QUERY_TTL_MS,cached),evidence:{current:result.current,previous:result.previous},
    limitations:['Optional provider-scoped evidence is independent of GSC and does not alter existing snapshots or baseline readiness.','Missing rows or unsupported/failed metrics are not zero; no query-level analytics attribution or causal effect is inferred.','Provider timezones, collection methods and rate denominators may differ. Compare each metric within the same provider and scope.','Selected URL tracking parameters and fragments are removed using configured normalization; source exact-match reports may not merge other URL variants.']};
}
export const pageAcquisition=(input:PageAnalyticsInput)=>pageAnalytics('acquisition',input);
export const pageBehaviour=(input:PageAnalyticsInput)=>pageAnalytics('behaviour',input);
export const pageTransitions=(input:PageAnalyticsInput)=>pageAnalytics('transitions',input);
