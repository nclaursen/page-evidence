import type {LensEvidence} from './measurement.js';
import {clearPageAnalyticsCache,pageAnalyticsCacheStatus} from './page-analytics-service.js';
import {resolveDates,selectDates,type DateInput,type PeriodSelection} from './date-range.js';
import {brandComparison,BRAND_RULE_VERSION,configuredBrandTerms,summarizeBrandQueries} from './brand-search.js';
import {acquisitionEvidence} from './analytics.js';
import {metricEvidence,unavailableLenses} from './measurement.js';
import fs from 'node:fs';
import path from 'node:path';
import {analyticsProvider,configuredOutcomeEvents} from './analytics.js';
import type {Period,Query} from './core.js';
import {candidates,comparisonReadiness,config,evidenceIdentity,pageKey,queryChanges,rankQueries,reportReadiness,snapshotId,snapshotMatches,Store,validWindowDays} from './core.js';
import {gsc,pageSegments,queryPageRows,queryRows,siteQueryRows} from './google.js';
import {internalLinkContext,pageSourceContext,repositoryContext} from './context.js';
import {safeQueryTerms} from './query-safety.js';
import {freshness,QUERY_TTL_MS,SNAPSHOT_TTL_MS} from './freshness.js';
import {clickChangeBreakdown,digestChanges} from './digest.js';
import {reviewAssessment,validDate} from './action-review.js';
import {MAX_EXTERNAL_BYTES,parseAhrefsCsv} from './ahrefs-csv.js';
import {externalDatasetSchema,externalDatasetSummary} from './external-search.js';
import {analyzeSearchOpportunities,assessmentSchema,discoverSearchPages,queryVisibilitySchema,searchActions,sitePageKey,type SearchAssessment,type SearchOptions,type SearchPageContext,type SearchSnapshot} from './search-opportunities.js';
import {queryPageDrift,type DriftOptions} from './query-page-drift.js';
import {inspectPageHttp} from './page-http.js';

export async function pageHttpEvidence(url:string){return inspectPageHttp(url,config())}

function dateFields(selection:PeriodSelection,lag:number){const {windowDays,dateSelection}=resolveDates(lag,selection);return{windowDays,...(dateSelection?{dateSelection}:{})}}

function withReadiness(snapshot:any,c:any){
  const gscTruncated=Boolean(snapshot.coverage?.gscTruncated);
  const readiness=comparisonReadiness(c,gscTruncated,{current:snapshot.analytics?.current,previous:snapshot.analytics?.previous},snapshot.createdAt);
  if(snapshot.dateSelection){
    const selected=resolveDates(c.lag,{dateRange:snapshot.range.current,comparisonRange:snapshot.range.previous});
    const issues=selected.dateSelection!.warnings.filter(reason=>!reason.startsWith('Historical'));
    if(issues.length){readiness.state=issues.some(reason=>reason.includes('reporting-lag'))?'too_fresh':'incomplete_coverage';readiness.reasons=[...readiness.reasons,...issues]}
    return {...snapshot,dateSelection:selected.dateSelection,coverage:{...snapshot.coverage,gscTruncated,readiness}};
  }
  return {...snapshot,coverage:{...snapshot.coverage,gscTruncated,readiness}};
}

function periodDays(period:any){return period?.start&&period?.end?Math.round((Date.parse(`${period.end}T00:00:00Z`)-Date.parse(`${period.start}T00:00:00Z`))/86400000)+1:0}
function pageRow(snapshot:any,key:string,c:any){return snapshot.gsc?.find((row:any)=>pageKey(row.url,c)===key)||null}
function requirePageKey(url:string,c:ReturnType<typeof config>){const key=pageKey(url,c);if(!key)throw Error('URL must belong to the configured site and use HTTP or HTTPS.');return key}
function observation(row:any,snapshot:any,id:string,createdAt:string,c:any){return{snapshotId:id,createdAt:snapshot.createdAt||createdAt,period:snapshot.range.current,windowDays:periodDays(snapshot.range.current),performance:row,readiness:withReadiness(snapshot,c).coverage.readiness}}
export function queryCoverage(rows:any[],page:any,limit:number){const subtotal=rows.reduce((sum,row)=>({clicks:sum.clicks+row.clicks,impressions:sum.impressions+row.impressions}),{clicks:0,impressions:0}),total={clicks:page?.clicks||0,impressions:page?.impressions||0};return{displayedRowLimit:limit,displayedRows:rows.length,displayed:subtotal,pageTotal:total,differenceNotExplainedByDisplayedRows:{clicks:total.clicks-subtotal.clicks,impressions:total.impressions-subtotal.impressions}}}

type QueryFetch={rows:Query[];truncated:boolean;fetchedAt:string};
const queryRowCache=new Map<string,{scope:string;createdAt:number;promise:Promise<QueryFetch>}>();
type QueryPageFetch=Awaited<ReturnType<typeof queryPageRows>>&{fetchedAt:string};
const queryPageRowCache=new Map<string,{scope:string;createdAt:number;promise:Promise<QueryPageFetch>}>();
type SiteQueryFetch=Awaited<ReturnType<typeof siteQueryRows>>&{fetchedAt:string};
const siteQueryRowCache=new Map<string,{scope:string;createdAt:number;promise:Promise<SiteQueryFetch>}>();
const cacheScope=(c:ReturnType<typeof config>)=>JSON.stringify([c.dataDir,evidenceIdentity(c).fingerprint]);
export function clearQueryRowCache(){queryRowCache.clear();queryPageRowCache.clear();siteQueryRowCache.clear();clearPageAnalyticsCache()}
function clearProfileQueries(c:ReturnType<typeof config>){clearPageAnalyticsCache(c);const scope=cacheScope(c);let removed=0;for(const cache of [queryRowCache,queryPageRowCache,siteQueryRowCache])for(const [key,entry] of cache)if(entry.scope===scope){cache.delete(key);removed++}return removed}
async function cachedQueryPageRows(c:ReturnType<typeof config>,period:Period,query?:string){
  const scope=cacheScope(c),key=JSON.stringify([scope,query??null,period.start,period.end]);
  let entry=queryPageRowCache.get(key);const cached=Boolean(entry&&Date.now()-entry.createdAt<QUERY_TTL_MS);
  if(!cached){
    if(queryPageRowCache.size>=10)queryPageRowCache.delete(queryPageRowCache.keys().next().value as string);
    const promise=queryPageRows(c,period,query).then(result=>({...result,fetchedAt:new Date().toISOString()}));
    entry={scope,createdAt:Date.now(),promise};queryPageRowCache.set(key,entry);
    promise.catch(()=>{if(queryPageRowCache.get(key)===entry)queryPageRowCache.delete(key)});
  }
  const result=await entry!.promise;
  return{...result,freshness:freshness(result.fetchedAt,QUERY_TTL_MS,cached)};
}
async function pageQueryRows(c:ReturnType<typeof config>,period:Period,pageUrl:string){
  const scope=cacheScope(c),key=JSON.stringify([scope,pageUrl,period.start,period.end]);
  let entry=queryRowCache.get(key);const cached=Boolean(entry&&Date.now()-entry.createdAt<QUERY_TTL_MS);
  if(!cached){
    if(queryRowCache.size>=50)queryRowCache.delete(queryRowCache.keys().next().value as string);
    const promise=queryRows(c,period,pageUrl).then(result=>({...result,fetchedAt:new Date().toISOString()}));
    entry={scope,createdAt:Date.now(),promise};queryRowCache.set(key,entry);
    promise.catch(()=>{if(queryRowCache.get(key)===entry)queryRowCache.delete(key)});
  }
  const result=await entry!.promise;
  return{...result,freshness:freshness(result.fetchedAt,QUERY_TTL_MS,cached)};
}
const fetchCoverage=(fetched:Awaited<ReturnType<typeof pageQueryRows>>,page:any)=>({fetchedRows:fetched.rows.length,fetchCapReached:fetched.truncated,freshness:fetched.freshness,...queryCoverage(fetched.rows,page,fetched.rows.length)});

export async function sync(refresh=false,windowDays:PeriodSelection=30){
  const c=config(),selected=resolveDates(c.lag,windowDays),range=selected.range,store=new Store(c.dataDir),id=snapshotId(c,range.current,typeof windowDays==='number'?undefined:range.previous);
  try{
  const saved=store.get(id);
  if(refresh)clearProfileQueries(c);
  if(snapshotMatches(saved,c)&&!refresh&&!freshness(saved.createdAt,SNAPSHOT_TTL_MS,true).stale){const snapshot=withReadiness(saved,c);if(!saved.coverage?.readiness)store.save(id,snapshot);return{id,cached:true,...snapshot,freshness:freshness(snapshot.createdAt,SNAPSHOT_TTL_MS,true)}}
  const provider=analyticsProvider(c),[a,b,analyticsNow,analyticsBefore]=await Promise.all([gsc(c,range.current),gsc(c,range.previous),provider.landingEvidence(range.current),provider.landingEvidence(range.previous)]);
  const enrich=(rows:any[])=>rows.map(row=>({...row,key:pageKey(row.url,c)}));
  const createdAt=new Date().toISOString();
  const snapshot=withReadiness({identity:evidenceIdentity(c),profile:c.profile,analyticsProvider:c.analyticsProvider,range,...(selected.dateSelection?{dateSelection:selected.dateSelection}:{}),gsc:enrich(a.rows),previousGsc:enrich(b.rows),analytics:{current:{...analyticsNow,rows:enrich(analyticsNow.rows)},previous:{...analyticsBefore,rows:enrich(analyticsBefore.rows)}},coverage:{gscTruncated:a.truncated||b.truncated,notes:['GSC returns top rows; query evidence is not attributed to analytics visits, sessions, or conversions.'],gsc:{rowCap:c.cap,currentTruncated:a.truncated,previousTruncated:b.truncated},analytics:{provider:c.analyticsProvider,current:analyticsNow.coverage,previous:analyticsBefore.coverage}},createdAt},c);
  store.save(id,snapshot);return{id,cached:false,...snapshot,freshness:freshness(createdAt,SNAPSHOT_TTL_MS,false)};
  }finally{store.db.close()}
}

export function cacheStatus(windowDays:PeriodSelection=30){
  resolveDates(config().lag,windowDays);
  const c=config(),range=resolveDates(c.lag,windowDays).range,id=snapshotId(c,range.current,typeof windowDays==='number'?undefined:range.previous),store=new Store(c.dataDir);
  try{const raw=store.get(id),saved=snapshotMatches(raw,c)?raw:null,entries=[...queryRowCache.values()].filter(entry=>entry.scope===cacheScope(c));return{profile:c.profile,...dateFields(windowDays,c.lag),snapshotId:id,periods:range,snapshot:{present:Boolean(saved),...freshness(saved?.createdAt,SNAPSHOT_TTL_MS,Boolean(saved))},queryCache:{scope:'This process and profile only',entries:entries.length,expiredEntries:entries.filter(entry=>Date.now()-entry.createdAt>=QUERY_TTL_MS).length,ttlSeconds:QUERY_TTL_MS/1000},queryPageCache:{scope:'This process and configuration only',entries:[...queryPageRowCache.values()].filter(entry=>entry.scope===cacheScope(c)).length,expiredEntries:[...queryPageRowCache.values()].filter(entry=>entry.scope===cacheScope(c)&&Date.now()-entry.createdAt>=QUERY_TTL_MS).length,ttlSeconds:QUERY_TTL_MS/1000},siteQueryCache:{scope:'This process and configuration only',entries:[...siteQueryRowCache.values()].filter(entry=>entry.scope===cacheScope(c)).length,expiredEntries:[...siteQueryRowCache.values()].filter(entry=>entry.scope===cacheScope(c)&&Date.now()-entry.createdAt>=QUERY_TTL_MS).length,ttlSeconds:QUERY_TTL_MS/1000},pageAnalyticsCache:pageAnalyticsCacheStatus(c),controls:{refreshTool:'refresh_site_evidence',effect:'Refetch the selected snapshot and invalidate this profile’s in-process query cache. Query rows are fetched on the next query request; historical snapshots and actions are retained.'}}}finally{store.db.close()}
}

export async function refreshEvidence(windowDays:PeriodSelection=30){const snapshot=await sync(true,windowDays);return{profile:snapshot.profile,snapshotId:snapshot.id,periods:snapshot.range,...(snapshot.dateSelection?{dateSelection:snapshot.dateSelection}:{}),freshness:snapshot.freshness,queryCacheInvalidated:true,queryRowsRefetched:false}}

export async function findQueryPageDrift(input:DriftOptions&DateInput&{refresh?:boolean}={}){
  const windowDays=selectDates(input),limit=input.limit??5,pageLimit=input.pageLimit??5;
  resolveDates(config().lag,windowDays);
  if(!Number.isInteger(limit)||limit<1||limit>20)throw Error('limit must be a whole number from 1 to 20.');
  if(!Number.isInteger(pageLimit)||pageLimit<2||pageLimit>20)throw Error('pageLimit must be a whole number from 2 to 20.');
  if(input.query!==undefined&&(typeof input.query!=='string'||!input.query.trim()||input.query.trim().length>200))throw Error('query must contain 1 to 200 characters after trimming.');
  const c=config(),range=resolveDates(c.lag,windowDays).range,query=input.query?.trim();
  if(input.refresh)clearProfileQueries(c);
  const [current,previous]=await Promise.all([cachedQueryPageRows(c,range.current,query),cachedQueryPageRows(c,range.previous,query)]);
  const result=queryPageDrift(current.rows,previous.rows,c,{query,limit,pageLimit});
  const coverage=(value:QueryPageFetch)=>({fetchedRows:value.rows.length,rowCap:c.cap,capReached:value.truncated,fetchedAt:value.fetchedAt});
  return{profile:c.profile,site:{domain:c.domain,gscProperty:c.gscProperty},analyticsProvider:c.analyticsProvider,identity:evidenceIdentity(c),source:{provider:'gsc',searchType:'web',dataState:'final',aggregationType:'byPage',dimensions:['query','page'],timezone:'America/Los_Angeles',analyticsUsed:false},...dateFields(windowDays,c.lag),periods:range,reportingLagDays:c.lag,freshness:{current:current.freshness,previous:previous.freshness},...result,coverage:{...result.coverage,queriesReturned:result.candidates.length,current:coverage(current),previous:coverage(previous),boundedTopRows:true},limitations:['Changes describe only the fetched GSC query/page rows. Google can omit low-volume queries even when the configured cap is not reached.','A missing page or period is unavailable evidence, not zero traffic or proof that Google stopped selecting that page.','Leading pages use observed impressions; tied leaders do not establish a unique leading-page change. Tracking/root-www aliases use the shared page-identity policy; duplicate metrics are aggregated with impression-weighted position.','No cannibalization, causal effect or content edit is inferred. Inspect the returned pages and their source before recommending an action.','Query/page datasets are cached in this process for up to one hour and are not persisted as historical snapshots. Record scoped findings in the local action log when authorised.']};
}

export function importExternalSearchEvidence(filePath:string){
  if(!filePath||typeof filePath!=='string')throw Error('A local export path is required.');
  const c=config(),fd=fs.openSync(filePath,'r');let bytes:Buffer;
  try{const stat=fs.fstatSync(fd);if(!stat.isFile()||stat.size>MAX_EXTERNAL_BYTES)throw Error('External input must be a regular file no larger than 20 MiB.');bytes=fs.readFileSync(fd)}finally{fs.closeSync(fd)}
  const dataset=parseAhrefsCsv(bytes,filePath,c),store=new Store(c.dataDir);
  try{store.saveExternal(dataset.id,dataset);return externalDatasetSummary(externalDatasetSchema.parse(store.external(dataset.id)))}finally{store.db.close()}
}

export async function findSearchOpportunities(input:SearchOptions&DateInput&{refresh?:boolean;externalDatasetId?:string;externalPath?:string;pageBudget?:number;assessments?:SearchAssessment[]}={}){
  const windowDays=selectDates(input),pageBudget=input.pageBudget??10,limit=input.limit??10;
  resolveDates(config().lag,windowDays);
  if(!Number.isInteger(pageBudget)||pageBudget<1||pageBudget>20)throw Error('pageBudget must be a whole number from 1 to 20.');
  if(!Number.isInteger(limit)||limit<1||limit>20)throw Error('limit must be a whole number from 1 to 20.');
  if(input.externalPath&&input.externalDatasetId)throw Error('Use an external path or dataset ID, not both.');
  if(input.action&&!searchActions.includes(input.action))throw Error('Unknown search action.');
  for(const value of [input.minimumImpressions,input.minimumDemand,input.maxExternalAgeDays])if(value!==undefined&&(!Number.isFinite(value)||value<1))throw Error('Opportunity thresholds must be positive finite numbers.');
  if(input.queryVisibility!==undefined)queryVisibilitySchema.parse(input.queryVisibility);
  if(input.assessments&&input.assessments.length>20)throw Error('At most 20 assessments are allowed.');
  input.assessments?.forEach(x=>assessmentSchema.parse(x));
  const c=config(),externalDatasetId=input.externalPath?importExternalSearchEvidence(input.externalPath).id:input.externalDatasetId;
  let external;
  if(externalDatasetId){const store=new Store(c.dataDir);try{const saved=store.external(externalDatasetId);if(!saved)throw Error(`No imported external dataset found for ${externalDatasetId}.`);external=externalDatasetSchema.parse(saved);if(external.profile!==c.profile||external.siteScope.domain!==c.domain||external.siteScope.gscProperty!==c.gscProperty)throw Error('External dataset belongs to a different profile or site scope.')}finally{store.db.close()}}
  const snapshot=await sync(input.refresh??false,windowDays) as SearchSnapshot;
  const selected=discoverSearchPages(snapshot,external,c,pageBudget,input.minimumImpressions);
  const contexts:SearchPageContext[]=[];
  for(const page of selected){try{
    const [current,previous]=await Promise.all([pageQueryRows(c,snapshot.range.current,page.url),pageQueryRows(c,snapshot.range.previous,page.url)]);
    const pageKey=sitePageKey(page.url,c);
    const externalTerms=external?.observations.filter(x=>x.rankingUrl&&sitePageKey(x.rankingUrl,c)===pageKey).map(x=>x.query)??[];
    const terms=safeQueryTerms([...rankQueries(current.rows).slice(0,10).map(x=>x.query),...externalTerms.slice(0,10)]);
    contexts.push({url:page.url,current:current.rows,previous:previous.rows,truncated:current.truncated||previous.truncated,fetchedAt:current.fetchedAt,previousFetchedAt:previous.fetchedAt,sourceContext:await pageSourceContext(page.url,terms)});
  }catch(error){contexts.push({url:page.url,current:[],previous:[],truncated:true,error:error instanceof Error?error.message:'Page evidence retrieval failed.'})}}
  return{...analyzeSearchOpportunities({snapshot,contexts,external,config:c,assessments:input.assessments,options:input}),...dateFields(windowDays,c.lag),pageBudget,freshness:(snapshot as any).freshness,external:external?externalDatasetSummary(external):null};
}

export async function changeDigest(windowDays:PeriodSelection=30,limit=5,refresh=false,advanceCheckpoint=true,includeQueries=false){
  if(!Number.isInteger(limit)||limit<1||limit>20)throw Error('limit must be a whole number from 1 to 20.');
  const c=config(),current=await sync(refresh,windowDays),store=new Store(c.dataDir),key=JSON.stringify([cacheScope(c),typeof windowDays==='number'?windowDays:current.range,c.lag,c.cap,c.minimumBaselineImpressions]);
  try{
    const checkpoint=store.checkpoint(key),previous=snapshotMatches(checkpoint?.snapshot,c)?checkpoint:null,checkedAt=new Date().toISOString();
    const changes=previous?digestChanges(current,previous.snapshot,c,limit):{counts:{gains:0,declines:0,maturing:0,missing:0},gains:[],declines:[],maturing:[],missing:[]};
    const queryEnrichment=includeQueries?await digestQueryEnrichment(changes,current,c):{requested:false as const};
    const readiness=current.coverage.readiness;
    const result={profile:c.profile,site:{domain:c.domain,gscProperty:c.gscProperty},analyticsProvider:c.analyticsProvider,identity:evidenceIdentity(c),...dateFields(windowDays,c.lag),status:previous?'compared':'baseline_needed',checkedAt,previousCheckedAt:previous?.checkedAt||null,checkpointAdvanced:advanceCheckpoint,periods:{current:current.range.current,previousCheck:previous?.snapshot.range.current||null,...(current.dateSelection?{comparison:current.range.previous}:{})},freshness:current.freshness,readiness,previousReadiness:previous?.snapshot.coverage.readiness||null,measurementIssues:readiness.state==='ready'?[]:readiness.reasons,previousMeasurementIssues:previous&&previous.snapshot.coverage.readiness.state!=='ready'?previous.snapshot.coverage.readiness.reasons:[],queryEnrichment,thresholds:{minimumBaselineImpressions:c.minimumBaselineImpressions,minimumPageImpressions:100,minimumClickChange:3,minimumImpressionChange:25,minimumRelativeChange:0.2},...changes,limitation:'Compared selected-window totals since the previous saved check, not independent periods or causal effects. Changes may reflect days entering/leaving the window or source revisions. Missing rows are not zero traffic. Optional query enrichment compares the snapshot selected periods, not the previous saved check; newly observed rows are not new demand. Measurement issues limit interpretation.'};
    if(advanceCheckpoint)store.saveCheckpoint(key,{checkedAt,snapshot:{identity:current.identity,profile:current.profile,analyticsProvider:current.analyticsProvider,gsc:current.gsc,range:current.range,coverage:current.coverage}});
    return result;
  }finally{store.db.close()}
}

async function digestQueryEnrichment(changes:{gains:any[];declines:any[];maturing:any[]},snapshot:any,c:ReturnType<typeof config>){
  const selected=[...changes.declines,...changes.gains,...changes.maturing].sort((a,b)=>Math.abs(b.clickChange??0)-Math.abs(a.clickChange??0)||(b.current?.impressions??0)-(a.current?.impressions??0)||a.url.localeCompare(b.url)).slice(0,3);
  const pages=await Promise.all(selected.map(async page=>{
    try{
      const [now,before]=await Promise.all([pageQueryRows(c,snapshot.range.current,page.url),pageQueryRows(c,snapshot.range.previous,page.url)]);
      const currentMap=new Map(now.rows.map(row=>[row.query,row])),previousMap=new Map(before.rows.map(row=>[row.query,row]));
      const entered=rankQueries(now.rows.filter(row=>row.impressions>0&&!previousMap.get(row.query)?.impressions));
      const exited=rankQueries(before.rows.filter(row=>row.impressions>0&&!currentMap.get(row.query)?.impressions));
      return{url:page.url,status:'available' as const,counts:{entered:entered.length,exited:exited.length},entered:entered.slice(0,5),exited:exited.slice(0,5),coverage:{current:fetchCoverage(now,page.current),previous:fetchCoverage(before,snapshot.previousGsc.find((row:any)=>pageKey(row.url,c)===pageKey(page.url,c)))}};
    }catch{return{url:page.url,status:'unavailable' as const,reason:'Page query retrieval failed; retry this page separately. No absence or zero is inferred.'}}
  }));
  return{requested:true as const,source:'gsc',periods:snapshot.range,comparison:snapshot.dateSelection?'snapshot_selected_periods':'snapshot_adjacent_periods',pageLimit:3,queryLimitPerGroup:5,eligibleReturnedPages:changes.gains.length+changes.declines.length+changes.maturing.length,pages,limitation:'Only selected returned flagged pages are enriched. Entered/exited describe bounded fetched rows, not new or lost demand. Missing counterpart queries remain unobserved, not measured zero. Query periods differ from the digest checkpoint comparison; cached fetch times and cap flags are shown per page.'};
}

/** Preserve the snapshot response fields while bounding the candidate list. */
export async function contentOpportunities(refresh=false,limit=10,windowDays:PeriodSelection=30){
  const {gsc:currentRows,previousGsc,analytics,...summary}=await sync(refresh,windowDays) as any;
  return{...summary,gsc:currentRows,previousGsc,analytics,pagesConsidered:{current:currentRows.length,previous:previousGsc.length},candidates:candidates(currentRows,previousGsc,summary.coverage.readiness,config()).slice(0,limit)};
}

export async function pageContext(url:string,snapshotIdValue?:string,limit=5,windowDays:PeriodSelection=30){
  const c=config(),key=requirePageKey(url,c),store=new Store(c.dataDir);
  try{
  const raw=snapshotIdValue?store.get(snapshotIdValue):await sync(false,windowDays);
  if(!raw)throw Error(`No local snapshot found for ${snapshotIdValue}.`);
  if(!snapshotMatches(raw,c))throw Error('Snapshot identity is missing or does not match the configured site/property/settings. Legacy snapshots are retained but cannot be used; refresh evidence to establish verified history.');
  const r=withReadiness(raw,c),page=r.gsc.find((row:any)=>pageKey(row.url,c)===key)||r.previousGsc.find((row:any)=>pageKey(row.url,c)===key);
  if(!page)throw Error(`No page-level GSC row found for ${url} in this snapshot.`);
  const [currentFetch,previousFetch]=await Promise.all([pageQueryRows(c,r.range.current,page.url),pageQueryRows(c,r.range.previous,page.url)]),current=rankQueries(currentFetch.rows).slice(0,limit),previous=rankQueries(previousFetch.rows).slice(0,limit);
  const currentPage=r.gsc.find((row:any)=>pageKey(row.url,c)===key)||null,prior=r.previousGsc.find((row:any)=>pageKey(row.url,c)===key),operationalAnnotations=store.actions().filter((action:any)=>action.implementation_date&&action.implementation_date>=[r.range.previous.start,r.range.current.start].sort()[0]&&action.implementation_date<=[r.range.previous.end,r.range.current.end].sort()[1]&&pageKey(action.url,c)===key);return{freshness:r.freshness||freshness(r.createdAt,SNAPSHOT_TTL_MS,true),profile:c.profile,analyticsProvider:r.analyticsProvider||c.analyticsProvider,snapshotId:snapshotIdValue||r.id,url:page.url,periods:r.range,windowDays:periodDays(r.range.current),...(r.dateSelection?{dateSelection:r.dateSelection}:{}),decisionReadiness:prior&&prior.impressions>=c.minimumBaselineImpressions?r.coverage.readiness:{state:'maturing',reasons:[`Prior period has fewer than ${c.minimumBaselineImpressions} impressions.`],reportingLagDays:c.lag},pagePerformance:{current:currentPage,previous:prior||null,clickBreakdown:clickChangeBreakdown(currentPage,prior)},operationalAnnotations,analyticsEvidence:{metricLabels:r.analytics.current.metricLabels,current:r.analytics.current.rows.filter((row:any)=>pageKey(row.url,c)===key),previous:r.analytics.previous.rows.filter((row:any)=>pageKey(row.url,c)===key),sourceSummaries:{current:r.analytics.current.sourceSummaries,previous:r.analytics.previous.sourceSummaries},coverage:{current:r.analytics.current.coverage,previous:r.analytics.previous.coverage}},queryEvidence:{current,previous,changes:queryChanges(currentFetch.rows,previousFetch.rows).slice(0,limit),coverage:{current:{...queryCoverage(current,currentPage,limit),fetched:fetchCoverage(currentFetch,currentPage)},previous:{...queryCoverage(previous,prior,limit),fetched:fetchCoverage(previousFetch,prior)}},limitation:'Examples are the top rows by impressions from the GSC query rows fetched for this page (up to 5000 per period). Google returns top rows and does not guarantee all rows, so this is not complete coverage. Rows are not attributed to analytics visits, sessions, or conversions. Differences from page totals are not asserted to be privacy-withheld or absent.'}};
  }finally{store.db.close()}
}

export async function pageInvestigationContext(url:string,windowDays:PeriodSelection=30,question?:string){const page:any=await pageContext(url,undefined,10,windowDays),terms=safeQueryTerms(question?[question]:[...page.queryEvidence.current,...page.queryEvidence.previous].map((row:any)=>row.query));return{...page,sourceContext:await pageSourceContext(page.url,terms),limitation:`This response combines source-scoped GSC and ${page.analyticsProvider} evidence with bounded local source context. It does not determine answer quality, attribute analytics to queries, or recommend an edit.`}}
export async function questionPageContext(url:string,question:string,windowDays:PeriodSelection=90){const context=await pageInvestigationContext(url,windowDays,question);return{...context,question,limitation:'The question and local source context are evidence for a chat client. The client decides whether the answer is already present, buried, weak, or missing and whether to propose a change.'}}

export async function pageSegmentContext(url:string,dimension:'country'|'device'|'searchAppearance',limit=10,windowDays:PeriodSelection=30){const context:any=await pageContext(url,undefined,1,windowDays),c=config(),[current,previous]=await Promise.all([pageSegments(c,context.periods.current,context.url,dimension,limit),pageSegments(c,context.periods.previous,context.url,dimension,limit)]),before=new Map(previous.map(x=>[x.value,x]));return{...context,segmentEvidence:{dimension,current,previous,changes:current.map(x=>({value:x.value,current:x,previous:before.get(x.value)||null,clickChange:x.clicks-(before.get(x.value)?.clicks||0),impressionChange:x.impressions-(before.get(x.value)?.impressions||0)})),limitation:'Segment rows are bounded top GSC rows and do not prove cause.'}}}
export async function pageBrief(url:string,windowDays:PeriodSelection=30){const x:any=await pageContext(url,undefined,5,windowDays),a=x.pagePerformance.current,b=x.pagePerformance.previous,change=(a?.clicks||0)-(b?.clicks||0),action=x.decisionReadiness.state==='maturing'?'monitor':'investigate';return{...x,brief:{observed:[`Clicks: ${b?.clicks??0} → ${a?.clicks??0}`,`Impressions: ${b?.impressions??0} → ${a?.impressions??0}`,`Position: ${b?.position?.toFixed?.(1)??'n/a'} → ${a?.position?.toFixed?.(1)??'n/a'}`],whatItMayMean:change<0?'Search visibility declined; inspect query mix and page intent before changing copy.':'No decline diagnosis is implied; inspect the observed movement before acting.',limitations:[...x.decisionReadiness.reasons,x.queryEvidence.limitation],checklist:[change<0?'Check whether the opening answers the falling query theme.':'Check what is driving the observed query growth before changing the page.','Check reader intent and existing contextual links.','Confirm the page source and implementation scope before editing.'],nextCheck:'Inspect the query movement and current opening together.',recommendedAction:action}}}
export async function pageLifecycle(url:string){const c=config(),key=requirePageKey(url,c),windows=[30,60,90],snapshots=await Promise.all(windows.map(days=>sync(false,days)));const evidence=snapshots.map((snapshot:any,idx)=>{const current=snapshot.gsc.find((row:any)=>pageKey(row.url,c)===key),previous=snapshot.previousGsc.find((row:any)=>pageKey(row.url,c)===key),baseline=previous?.impressions||0;return{windowDays:windows[idx],snapshotId:snapshot.id,current:current||null,previous:previous||null,clickChange:(current?.clicks||0)-(previous?.clicks||0),impressionChange:(current?.impressions||0)-baseline,maturity:baseline<c.minimumBaselineImpressions?'maturing':'established',readiness:snapshot.coverage.readiness}});const established=evidence.filter(x=>x.maturity==='established'),declines=established.filter(x=>x.clickChange<0).length,growth=established.filter(x=>x.clickChange>0).length;return{url,windows:evidence,flags:{repeatedDecline:declines>=2,repeatedGrowth:growth>=2,maturing:evidence.every(x=>x.maturity==='maturing'),insufficientEvidence:!established.length},limitation:'Flags are deterministic summaries of selected windows, not predictions or recommendations.'}}
export function pageHistory(url:string,windowDays:PeriodSelection=30,limit=6){
  resolveDates(config().lag,windowDays);
  if(!Number.isInteger(limit)||limit<1||limit>12)throw Error('limit must be a whole number from 1 to 12.');
  const c=config(),key=requirePageKey(url,c),selectedRange=resolveDates(c.lag,windowDays).range,store=new Store(c.dataDir);
  try{
  const storedSnapshots=store.snapshots();
  const compatible=storedSnapshots.filter((item:any)=>snapshotMatches(item.payload,c));
  const observations=compatible.filter((item:any)=>(typeof windowDays==='number'?!item.payload.dateSelection&&periodDays(item.payload.range?.current)===windowDays:item.payload.range?.current?.start===selectedRange.current.start&&item.payload.range?.current?.end===selectedRange.current.end&&item.payload.range?.previous?.start===selectedRange.previous.start&&item.payload.range?.previous?.end===selectedRange.previous.end)).map((item:any)=>{const row=pageRow(item.payload,key,c);return row?observation(row,item.payload,item.id,item.createdAt,c):null}).filter(Boolean).sort((a:any,b:any)=>b.period.end.localeCompare(a.period.end)).slice(0,limit);
  const annotations=store.actions().filter((action:any)=>pageKey(action.url,c)===key);
  return{profile:c.profile,analyticsProvider:c.analyticsProvider,url,...dateFields(windowDays,c.lag),observations,annotations,coverage:{storedSnapshotsInspected:storedSnapshots.length,observationsReturned:observations.length,excludedIncompatibleSnapshots:storedSnapshots.length-compatible.length},limitation:'History contains only locally stored snapshots with matching site/property/settings identity and comparison window. Legacy or incompatible snapshots are retained but excluded. Missing observations are not backfilled, and the client decides whether movement is a trend or ordinary variation.'};
  }finally{store.db.close()}
}
export async function queryEntryExit(url:string,windowDays:PeriodSelection=30,limit=20){
  const x:any=await pageContext(url,undefined,1,windowDays),c=config(),[now,before]=await Promise.all([pageQueryRows(c,x.periods.current,x.url),pageQueryRows(c,x.periods.previous,x.url)]),changes=queryChanges(now.rows,before.rows),byImpressions=(side:'current'|'previous')=>(a:any,b:any)=>b[side].impressions-a[side].impressions||a.query.localeCompare(b.query),
    entered=changes.filter(q=>q.previous.impressions===0&&q.current.impressions>0).sort(byImpressions('current')),exited=changes.filter(q=>q.current.impressions===0&&q.previous.impressions>0).sort(byImpressions('previous')),retained=changes.filter(q=>q.previous.impressions>0&&q.current.impressions>0).sort(byImpressions('current')),capped=now.truncated||before.truncated;
  return{url:x.url,...dateFields(windowDays,c.lag),periods:x.periods,counts:{entered:entered.length,exited:exited.length,retained:retained.length},entered:entered.slice(0,limit),exited:exited.slice(0,limit),retained:retained.slice(0,limit),coverage:{current:fetchCoverage(now,x.pagePerformance.current),previous:fetchCoverage(before,x.pagePerformance.previous)},limitation:`Entered and exited mean absent from the fetched GSC rows for that period, ranked by impressions. They do not show that a query started or stopped receiving impressions: Google returns top rows and does not guarantee all rows.${capped?' The fetch cap was reached for at least one period, so low-volume queries are missing from both sets.':''} Compare fetched impressions with the page total in coverage.`}
}
export function questionLikeRule(query:string){const text=query.trim().toLocaleLowerCase();const danish=/^(hvad|hvordan|hvorfor|hvor|hvornår|hvem|hvilken|hvilket|hvilke|kan|skal|er|har|må|vil|bliver)\b/u.exec(text);if(danish)return`Danish question pattern: ${danish[1]}`;const english=/^(what|how|why|where|when|who|which|can|should|is|are|does|do|will)\b/u.exec(text);if(english)return`English question pattern: ${english[1]}`;if(/\b(how to|what is|hvad er|hvordan kan|kan man|skal man)\b/u.test(text))return'Conversational question phrase';return null}
export function questionOpportunityCandidates(currentRows:any[],previousRows:any[],limit=30){const key=(row:any)=>`${row.query}\u0000${row.url}`,before=new Map(previousRows.map(row=>[key(row),row])),now=new Map(currentRows.map(row=>[key(row),row])),zero=(query:string,url:string)=>({query,url,clicks:0,impressions:0,ctr:0,position:0});return[...new Set([...now.keys(),...before.keys()])].map(id=>{const currentRow=now.get(id),previousRow=before.get(id),row=currentRow||previousRow!,matchRule=questionLikeRule(row.query);if(!matchRule)return null;const a=currentRow||zero(row.query,row.url),b=previousRow||zero(row.query,row.url);return{query:row.query,url:row.url,matchRule,current:a,previous:b,state:a.impressions>0&&b.impressions===0?'entered':a.impressions===0&&b.impressions>0?'exited':'retained',clickChange:a.clicks-b.clicks,impressionChange:a.impressions-b.impressions,positionChange:a.impressions>0&&b.impressions>0?a.position-b.position:null}}).filter(Boolean).sort((a:any,b:any)=>Math.max(b.current.impressions,b.previous.impressions)-Math.max(a.current.impressions,a.previous.impressions)||Math.abs(b.impressionChange)-Math.abs(a.impressionChange)).slice(0,limit)}
export async function findQuestionOpportunities(windowDays:PeriodSelection=90,limit=30){resolveDates(config().lag,windowDays);if(!Number.isInteger(limit)||limit<1||limit>100)throw Error('limit must be a whole number from 1 to 100.');const c=config(),range=resolveDates(c.lag,windowDays).range,[current,previous]=await Promise.all([queryPageRows(c,range.current),queryPageRows(c,range.previous)]);return{profile:c.profile,...dateFields(windowDays,c.lag),periods:range,queryCandidates:questionOpportunityCandidates(current.rows,previous.rows,limit),coverage:{rowLimit:c.cap,currentTruncated:current.truncated,previousTruncated:previous.truncated},limitation:'Question-like query candidates use deterministic Danish and English text patterns. GSC query-and-page rows are bounded top rows, may omit low-volume data, and cannot show whether the same question was asked in an LLM or answer engine. Rows are evidence, not content recommendations.'}}
export function actionLog(url?:string){const store=new Store(config().dataDir);return{actions:store.actions(url),dueForReview:store.due()}}
export function recordAction(input:any){const store=new Store(config().dataDir);return{actionId:store.action(input)}}
export function actionReviewContext(actionId:string,requestedWindowDays?:number){
  const c=config(),store=new Store(c.dataDir),action:any=store.actionById(actionId);
  try{
  if(!action)throw Error(`No local action found for ${actionId}.`);
  if(requestedWindowDays!==undefined&&!validWindowDays(requestedWindowDays))throw Error('windowDays must be one of 7, 30, 60, or 90.');
  const implementationDate=action.implementation_date||'',dateValid=validDate(implementationDate),explicit=action.baseline_snapshot?store.get(action.baseline_snapshot):null,explicitWindow=periodDays(explicit?.range?.current),windowDays=requestedWindowDays??(validWindowDays(explicitWindow)?explicitWindow:30),key=requirePageKey(action.url,c);
  const matches=(snapshot:any)=>!snapshot.dateSelection&&snapshotMatches(snapshot,c)&&periodDays(snapshot.range?.current)===windowDays;
  const storedSnapshots=store.snapshots(),excludedIncompatibleSnapshots=storedSnapshots.filter((item:any)=>!snapshotMatches(item.payload,c)).length;
  const observations=storedSnapshots.filter((item:any)=>matches(item.payload)).map((item:any)=>{const row=pageRow(item.payload,key,c);return row?observation(row,item.payload,item.id,item.createdAt,c):null}).filter(Boolean).sort((a:any,b:any)=>b.period.end.localeCompare(a.period.end));
  const explicitRow=explicit&&matches(explicit)?pageRow(explicit,key,c):null;
  const explicitBaseline=explicitRow&&dateValid&&explicit.range.current.end<implementationDate?observation(explicitRow,explicit,action.baseline_snapshot,explicit.createdAt||'',c):null;
  // Never silently substitute a different baseline when the user pinned one.
  const baseline=action.baseline_snapshot?explicitBaseline:(dateValid?observations.find((item:any)=>item.period.end<implementationDate):null)||null;
  const after=dateValid?observations.find((item:any)=>item.period.start>implementationDate)||null:null;
  const overlapping=dateValid?observations.find((item:any)=>item.period.start<=implementationDate&&item.period.end>=implementationDate)||null:null;
  const spanStart=baseline?.period.start||implementationDate,spanEnd=after?.period.end||implementationDate;
  const overlappingChanges=dateValid?store.actions().filter((other:any)=>other.id!==action.id&&pageKey(other.url,c)===key&&['Implemented','Reviewed'].includes(other.status)&&validDate(other.implementation_date||'')&&other.implementation_date>=spanStart&&other.implementation_date<=spanEnd):[];
  const today=new Date().toISOString().slice(0,10),reviewDue=Boolean(action.review_date&&action.review_date<=today&&!['Reviewed','Dismissed'].includes(action.status));
  const assessment=reviewAssessment(baseline,after,implementationDate,windowDays,overlappingChanges,c),gaps=[...assessment.evidenceAssessment.reasons];
  if(action.baseline_snapshot&&!explicitBaseline)gaps.push('Pinned baseline is missing, belongs to a different site/property/settings identity or window (including legacy snapshots), lacks this page, or is not wholly before the implementation date.');
  return{profile:c.profile,analyticsProvider:c.analyticsProvider,action,reviewDue,windowDays,coverage:{excludedIncompatibleSnapshots},evidence:{baseline,after,overlapping},overlappingChanges,...assessment,gaps,limitation:'Before/after observations are retrieval evidence only. They do not establish that the recorded action caused a measured change. Only stored snapshots and same-page recorded changes are considered; missing history is not backfilled.'};
  }finally{store.db.close()}
}
export async function measurementReadiness(windowDays:PeriodSelection=30){
  const c=config(),range=resolveDates(c.lag,windowDays).range,provider=Promise.resolve().then(()=>analyticsProvider(c));
  const fetchPeriod=async(period:typeof range.current)=>{
    const resolved=await provider.catch(()=>null);
    const fetchAiLens=async():Promise<LensEvidence|undefined>=>{
      if(!resolved?.aiReferrals)return undefined;
      const split=await resolved.aiReferrals.split(period,20);
      const values=[...new Set(split.assistants.flatMap(row=>row.assistant?[row.assistant]:[]))];
      return{state:split.state==='failed'||split.state==='unsupported'?split.state:values.length?'observed':'missing',
        scope:'site',supported:split.state!=='unsupported',values,reason:split.reason??'Matomo AI Assistants referral archive, scoped to the site. Use get_ai_referrals for coverage and reconciliation.'};
    };
    const [landing,aiLens]=await Promise.all([resolved?.landingEvidence(period).catch(()=>null),fetchAiLens()]);
    const lenses=landing?acquisitionEvidence(landing):unavailableLenses('failed','Analytics retrieval failed.');
    if(aiLens)lenses.identifiableAiReferrals=aiLens;
    if(!landing)return{state:'failed',period,reason:'Analytics evidence could not be retrieved; check provider configuration and read access.',lenses};
    return{state:c.analyticsProvider==='none'?'unsupported':'available',period,provider:landing.provider,fetchedAt:landing.fetchedAt,coverage:landing.coverage,source:landing.source,sourceSummaries:landing.sourceSummaries.slice(0,20),sourceSummariesTruncated:landing.sourceSummaries.length>20,metrics:metricEvidence(landing),lenses};
  };
  const [current,previous,outcomes]=await Promise.all([fetchPeriod(range.current),fetchPeriod(range.previous),configuredOutcomeEvents(c,range.current).catch(()=>({available:false,state:'failed',reason:'Configured outcomes could not be retrieved; check provider read access.',events:[]}))]);
  const periodsEvidence={current,previous};
  const lensEvidence={current:current.lenses,previous:previous.lenses};
  const observed=(name:'googleOrganic'|'allOrganic')=>[current,previous].some(period=>period.lenses[name].state==='observed');
  return{profile:c.profile,site:{domain:c.domain,gscProperty:c.gscProperty},provider:c.analyticsProvider,checkedAt:new Date().toISOString(),periods:range,...dateFields(windowDays,c.lag),
    lenses:{googleOrganic:observed('googleOrganic'),allOrganic:observed('allOrganic'),identifiableAiReferrals:[...new Set([current,previous].flatMap(period=>period.lenses.identifiableAiReferrals.values))].slice(0,20)},
    lensEvidence,analyticsEvidence:periodsEvidence,configuredOutcomes:{...outcomes,state:'state'in outcomes?outcomes.state:outcomes.available?'available':c.analyticsProvider==='ga4'?'missing':'unsupported'},
    gaps:[...[current,previous].flatMap((period,index)=>period.state==='failed'?[`${index?'Previous':'Current'} analytics evidence failed.`]:[]),...(!outcomes.available?[outcomes.reason]:[])],
    limitations:['Legacy lens booleans indicate observations only; consult lensEvidence for unsupported and failed states.','Missing rows and not_observed labels do not mean zero traffic. Source labels and outcome events remain provider-scoped and are not query-attributed.','Readiness fetches analytics independently of GSC. Periods and coverage are retained per source.']};
}
export async function pageRepositoryContext(url:string){return repositoryContext(url)}
export async function pageInternalLinkContext(url:string){const x:any=await pageContext(url,undefined,10);return internalLinkContext(url,safeQueryTerms(x.queryEvidence.current.map((q:any)=>q.query)))}

export async function report(refresh=false,windowDays:PeriodSelection=30){
  const r=await sync(refresh,windowDays),c=config(),list=candidates(r.gsc,r.previousGsc,r.coverage.readiness,c),readiness=reportReadiness(r.coverage.readiness,list.length);
  fs.mkdirSync(c.reportDir,{recursive:true,mode:0o700});
  const details=await Promise.all(list.slice(0,3).map(async candidate=>{try{return await pageContext(candidate.url,r.id,5)}catch(error){return{url:candidate.url,error:error instanceof Error?error.message:String(error)}}}));
  const lines=['# Page Evidence report','',`Profile: \`${r.profile}\``, `Analytics provider: \`${r.analyticsProvider}\``, `Snapshot: \`${r.id}\` (${r.cached?'cached':'fresh'})`,'',`Periods: ${r.range.current.start}–${r.range.current.end} versus ${r.range.previous.start}–${r.range.previous.end}.`,'','## Evidence readiness','',...(r.dateSelection?.warnings??[]).map((warning:string)=>`- Date warning: ${warning}`),`- State: ${readiness.state}`,`- Reporting lag: ${readiness.reportingLagDays} complete days`,...readiness.reasons.map((reason:string)=>`- Reason: ${reason}`),'','## Evidence-backed investigations',''];
  if(!list.length)lines.push('No candidate met the configured review gates. This is an insufficient-evidence result, not a recommendation to change content.');
  for(const [index,candidate]of list.slice(0,10).entries()){
    lines.push(`### ${candidate.url}`,'',`- Decision readiness: ${candidate.decisionReadiness?.state||'incomplete_coverage'}`,...(candidate.decisionReadiness?.reasons||['Snapshot readiness is unavailable; refresh the snapshot before acting.']).map((reason:string)=>`- Readiness reason: ${reason}`),`- Click change: ${candidate.clickChange}`,`- Impression change: ${candidate.impressionChange}`,`- Position change: ${candidate.positionChange.toFixed(1)}`);
    const detail=details[index] as any;
    if(detail?.queryEvidence?.changes?.length)lines.push('- Query examples with the largest observed movement:',...detail.queryEvidence.changes.slice(0,5).map((query:any)=>`  - ${query.query}: clicks ${query.previous.clicks} → ${query.current.clicks}; impressions ${query.previous.impressions} → ${query.current.impressions}; position ${query.baseline==='comparable'?`${query.previous.position.toFixed(1)} → ${query.current.position.toFixed(1)}`:'new/no baseline'}`));
    lines.push('- Limitation: query examples are top returned GSC rows, not complete coverage, and are not attributed to analytics visits, sessions, or conversions.','');
  }
  const out=path.join(c.reportDir,`report-${r.id}.md`),payload={profile:r.profile,analyticsProvider:r.analyticsProvider,snapshotId:r.id,...(r.dateSelection?{dateSelection:r.dateSelection}:{}),decisionReadiness:readiness,coverage:r.coverage,candidates:list,details};
  fs.writeFileSync(out,lines.join('\n'));fs.writeFileSync(out.replace('.md','.json'),JSON.stringify(payload,null,2));
  return{profile:r.profile,analyticsProvider:r.analyticsProvider,path:out,snapshotId:r.id,...(r.dateSelection?{dateSelection:r.dateSelection}:{}),decisionReadiness:readiness,candidates:list.length};
}

export async function status(){
  const c=config(),providerKeys:(keyof typeof c)[]=c.analyticsProvider==='ga4'?['ga4PropertyId']:c.analyticsProvider==='matomo'?['matomoUrl','matomoSiteId','matomoTokenAuth']:c.analyticsProvider==='engage'?['umbracoBaseUrl','umbracoClientId','umbracoClientSecret']:[],providerMissing=providerKeys.filter(key=>!c[key]),missing=(['domain','gscProperty',...providerMissing] as (keyof typeof c)[]).filter(key=>!c[key]);
  const provider=providerMissing.length?null:analyticsProvider(c),capabilities=provider?.capabilities()||[];
  const providerHealth=providerMissing.length?{state:'unavailable',authenticated:false,reason:`Missing ${providerMissing.join(', ')}.`}:provider?.health?await provider.health():c.analyticsProvider==='none'?{state:'unavailable',authenticated:false,reason:'No analytics provider is selected; GSC-only mode remains available.'}:{state:'available',authenticated:false,reason:`${c.analyticsProvider} is configured; run doctor to verify live read access.`};
  const optionalCapabilities={identifiableAiReferrals:{supported:Boolean(provider?.aiReferrals),reason:provider?.aiReferrals?'The configured Matomo adapter exposes a site-level AI Assistants split. Check measurement readiness for observed values.':'The configured analytics adapter does not expose the dedicated AI referral report.'},repository:{configured:Boolean(c.repositoryPath),reason:c.repositoryPath?'Local repository path is configured.':'PAGE_EVIDENCE_REPOSITORY_PATH is not configured.'},sitemap:{configured:Boolean(c.sitemapUrl),reason:c.sitemapUrl?'Sitemap URL is configured.':'PAGE_EVIDENCE_SITEMAP_URL is not configured.'},outcomeEvents:{configured:c.outcomeEvents.length>0,reason:c.outcomeEvents.length?`${c.outcomeEvents.length} outcome event name(s) configured.`:c.analyticsProvider==='ga4'?'GA4_OUTCOME_EVENT_NAMES is not configured.':'Configured outcome events are currently supported for GA4 only.'},analytics:{configured:c.analyticsProvider!=='none'&&!providerMissing.length,reason:providerMissing.length?`Missing ${providerMissing.join(', ')}.`:providerHealth.reason,status:providerHealth.state,authenticated:providerHealth.authenticated,version:'version'in providerHealth?providerHealth.version:undefined}};
  return{profile:c.profile,analyticsProvider:c.analyticsProvider,configured:!missing.length,missingSetup:missing,providerStatus:providerHealth,optionalCapabilities,dataDir:c.dataDir,reportingLagDays:c.lag,capabilities:['read-only GSC page data',...capabilities,'local reports and snapshots','stdio MCP']};
}

export {urlInventory} from './url-inventory.js';


export async function brandSearchPerformance(input:DateInput&{brandTerms?:string[];limit?:number;refresh?:boolean}={}){
  const windowDays=selectDates(input),limit=input.limit??5;
  resolveDates(config().lag,windowDays);
  if(!Number.isInteger(limit)||limit<1||limit>5)throw Error('limit must be a whole number from 1 to 5.');
  const matching=configuredBrandTerms(input.brandTerms),c=config(),range=resolveDates(c.lag,windowDays).range;
  const identity={profile:c.profile,site:{domain:c.domain,gscProperty:c.gscProperty},analyticsProvider:c.analyticsProvider,identity:evidenceIdentity(c)};
  const rules={version:BRAND_RULE_VERSION,...matching,matching:'Unicode NFKC and lowercase; punctuation/whitespace separate letter/number tokens; whole contiguous token phrases. No regex, fuzzy spelling or inferred brand variants.'};
  if(!matching.terms.length)return{...identity,state:'needs_configuration',rules,reason:'Supply brandTerms or configure PAGE_EVIDENCE_BRAND_TERMS as a JSON array. No query report was fetched.'};
  if(input.refresh)clearProfileQueries(c);
  const fetchPeriod=async(period:Period)=>{
    try{
      const scope=cacheScope(c),key=JSON.stringify([scope,period.start,period.end]);
      let entry=siteQueryRowCache.get(key);const cached=Boolean(entry&&Date.now()-entry.createdAt<QUERY_TTL_MS);
      if(!cached){
        if(siteQueryRowCache.size>=10)siteQueryRowCache.delete(siteQueryRowCache.keys().next().value as string);
        const promise=siteQueryRows(c,period).then(result=>({...result,fetchedAt:new Date().toISOString()}));
        entry={scope,createdAt:Date.now(),promise};siteQueryRowCache.set(key,entry);
        promise.catch(()=>{if(siteQueryRowCache.get(key)===entry)siteQueryRowCache.delete(key)});
      }
      const fetched=await entry!.promise;
      return{state:fetched.rows.length?'observed' as const:'empty' as const,period,summary:summarizeBrandQueries(fetched.rows,matching.terms,limit),freshness:freshness(fetched.fetchedAt,QUERY_TTL_MS,cached),coverage:{fetchedRows:fetched.rows.length,rowCap:c.cap,capReached:fetched.truncated,completeSiteQueryCoverage:false}};
    }catch{return{state:'failed' as const,period,summary:null,reason:'GSC query evidence could not be retrieved; check configuration and read access.'}}
  };
  const [current,previous]=await Promise.all([fetchPeriod(range.current),fetchPeriod(range.previous)]);
  return{...identity,state:current.state==='failed'&&previous.state==='failed'?'failed':current.state==='failed'||previous.state==='failed'||current.coverage?.capReached||previous.coverage?.capReached?'partial':current.state==='empty'&&previous.state==='empty'?'empty':'observed',rules,...dateFields(windowDays,c.lag),periods:range,reportingLagDays:c.lag,
    source:{provider:'gsc',dimensions:['query'],aggregationType:'byProperty',searchType:'web',dataState:'final',timezone:'America/Los_Angeles',analyticsUsed:false},
    evidence:{current,previous},comparison:brandComparison(current.summary,previous.summary),exampleLimitPerGroup:limit,
    limitations:['Totals and changes describe fetched query rows, not all site search traffic. GSC can omit queries even below the row cap; the groups are not a complete partition of site totals.','Non-branded means no configured phrase matched; missing variants, typos or ambiguous phrases can misclassify brand intent. Inspect rules and examples.','Unusable query text is unclassified. A group with no observed rows or a failed period is unavailable, not measured zero. Observed zero remains zero.','Position is impression-weighted; lower positionChange means a lower numeric average position. Changes do not establish causes, brand awareness, demand or analytics outcomes.','Queries are cached for one hour per process and configuration; no snapshots, brand rules or provider data are persisted by this tool.']};
}


export {pageAcquisition,pageBehaviour,pageTransitions} from './page-analytics-service.js';

export {aiReferrals} from './ai-referrals-service.js';
