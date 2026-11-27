import type {Period} from './core.js';
import {analyticsNumber,analyticsRate} from './page-analytics.js';
import {safeAiText,type AiReferralRow,type AiSplit,type AiState} from './ai-referrals.js';

type Row=Record<string,unknown>;
export type MatomoRead=(method:string,period:Period,extra?:Record<string,string>)=>Promise<unknown>;
export class MatomoReportUnavailable extends Error {}
const assistantReport='Referrers.getAIAssistants';
const channelReport='Referrers.getReferrerType';
const assistantCap=100;
const outsideCap=500;
const ranked=(limit:number,metric='nb_visits')=>({filter_limit:String(limit),filter_sort_column:metric,filter_sort_order:'desc'});

const object=(value:unknown):Row=>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid Matomo report object.');
  return value as Row;
};
const rows=(value:unknown)=>{
  if(!Array.isArray(value))throw Error('Invalid Matomo report rows.');
  return value.map(object);
};
function count(value:unknown){
  const number=analyticsNumber(value);
  if(number!==null&&(!Number.isSafeInteger(number)||number<0))throw Error('Invalid Matomo count.');
  return number;
}
const sum=(visits:(number|null)[])=>visits.length&&visits.every(value=>value!==null)?visits.reduce<number>((total,value)=>total+value!,0):null;
const byCount=(a:number|null,b:number|null)=>(b??-1)-(a??-1);
const errorState=(error:unknown):'unsupported'|'failed'=>error instanceof MatomoReportUnavailable?'unsupported':'failed';

function assistantRow(row:Row):AiReferralRow{
  const visits=count(row.nb_visits),bounces=count(row.bounce_count);
  const ratio=analyticsRate(row.bounce_rate,'Matomo bounce_rate')??(visits&&bounces!==null?bounces/visits:null);
  return{assistant:safeAiText(row.label),visits,actions:count(row.nb_actions),conversions:count(row.nb_conversions),bounceRate:ratio!==null&&ratio>=0&&ratio<=1?ratio:null};
}
function reconciliation(channels:Row[],fetched:Row[],limit:number):AiSplit{
  const channel=channels.find(row=>row.segment==='referrerType==ai'||String(row.idsubdatatable)==='8'||row.label==='AI Assistants');
  const channelVisits=count(channel?.nb_visits);
  const mapped=fetched.map(assistantRow).sort((a,b)=>byCount(a.visits,b.visits));
  const assistants=mapped.slice(0,limit);
  const fetchedAssistantVisits=sum(mapped.map(row=>row.visits));
  const displayedAssistantVisits=sum(assistants.map(row=>row.visits));
  const sourceCapReached=fetched.length>assistantCap;
  const difference=channelVisits===null||fetchedAssistantVisits===null?null:channelVisits-fetchedAssistantVisits;
  const displayTruncated=mapped.length>assistants.length;
  const withheldLabels=mapped.filter(row=>row.assistant===null).length;
  const incompleteMetricRows=mapped.filter(row=>[row.visits,row.actions,row.bounceRate,row.conversions].includes(null)).length;
  const reason=difference===null?'Matomo did not return both a numeric channel total and assistant visit counts. Assistant archive rows may include Matomo’s historical website backfill; their channel assignment is unverified.':difference!==0?'The returned assistant visits and channel archive disagree. Matomo can backfill from historical website archives or group, limit or omit rows. The source of the difference cannot be determined.':displayTruncated?'Fetched assistant visits reconcile. Additional assistant rows are outside the display limit.':'Fetched assistant visits reconcile with the channel.';
  return{state:difference!==0||sourceCapReached||withheldLabels||incompleteMetricRows?'partial':'observed',channelVisits,assistants,
    reconciliation:{fetchedAssistantVisits,displayedAssistantVisits,difference,matched:difference===null?null:difference===0,reason},
    coverage:{fetchedRows:fetched.length,returnedRows:assistants.length,displayTruncated,sourceCapReached,withheldLabels,incompleteMetricRows}};
}
function splitResult(channel:PromiseSettledResult<unknown>,assistants:PromiseSettledResult<unknown>,limit:number):AiSplit{
  try{
    const split=reconciliation(channel.status==='fulfilled'?rows(channel.value):[],assistants.status==='fulfilled'?rows(assistants.value):[],limit);
    if(assistants.status==='rejected'){
      const state=errorState(assistants.reason);
      return{...split,state,reason:state==='unsupported'?'This Matomo installation does not expose the dedicated AI Assistants report.':'Matomo assistant rows could not be retrieved.'};
    }
    if(channel.status==='rejected')return{...split,reason:'The Matomo channel total could not be retrieved.'};
    return split;
  }catch{return{state:'failed',reason:'Matomo returned invalid channel or assistant data.',channelVisits:null,assistants:[]}}
}
export async function matomoAiSplit(read:MatomoRead,period:Period,limit:number){
  const [channel,assistants]=await Promise.allSettled([read(channelReport,period,ranked(20)),read(assistantReport,period,ranked(assistantCap+1))]);
  return splitResult(channel,assistants,limit);
}
export async function matomoAiWeekly(read:MatomoRead,periods:Period[],limit:number){
  if(!periods.length)return [];
  const range={start:periods[0].start,end:periods[periods.length-1].end};
  const extra={...ranked(assistantCap+1),period:'week'};
  const [channel,assistants]=await Promise.allSettled([read(channelReport,range,extra),read(assistantReport,range,extra)]);
  const select=(result:PromiseSettledResult<unknown>,period:Period):PromiseSettledResult<unknown>=>{
    if(result.status==='rejected')return result;
    if(Array.isArray(result.value)&&!result.value.length)return {status:'fulfilled',value:[]};
    try{return{status:'fulfilled',value:object(result.value)[`${period.start},${period.end}`]??[]}}
    catch(error){return{status:'rejected',reason:error}}
  };
  return periods.map(period=>({period,...splitResult(select(channel,period),select(assistants,period),limit)}));
}

const entryArchive='Referrers.getEntryPageUrlsForAIAssistant';
const entrySegment='Actions.getEntryPageUrls';
function entryUrl(value:unknown){
  if(typeof value!=='string'||value.length>4096)return null;
  try{
    const url=new URL(value);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null;
    return safeAiText(url.origin+url.pathname,400);
  }catch{return null}
}
export async function matomoAiLandings(read:MatomoRead,period:Period,limit:number){
  let failure=false;
  for(const method of [entryArchive,entrySegment]){
    try{
      const dedicated=method===entryArchive;
      const data=rows(await read(method,period,dedicated?ranked(limit+1):{...ranked(limit+1,'entry_nb_visits'),segment:'referrerType==ai',flat:'1'}));
      const mapped=data.map(row=>({url:entryUrl(row.url??row.label),entries:count(dedicated?row.nb_visits:row.entry_nb_visits)}));
      const displayed=mapped.filter(row=>row.url!==null&&row.entries!==null&&row.entries>0).sort((a,b)=>byCount(a.entries,b.entries)).slice(0,limit);
      if(displayed.length)return{state:(mapped.some(row=>row.url===null||row.entries===null)?'partial':'observed') as AiState,method,rows:displayed,
        coverage:{fetchedRows:data.length,truncated:data.length>limit,unavailableRows:data.length-mapped.filter(row=>row.url!==null&&row.entries!==null).length}};
    }catch(error){failure||=errorState(error)==='failed'}
  }
  return{state:(failure?'failed':'unsupported') as AiState,rows:[],reason:'Neither the dedicated AI entry-page archive nor the AI-channel entry-page segment returned usable URL rows. Empty archive or segment results do not establish zero entries.'};
}

const defaultSources={
  ChatGPT:['chatgpt.com','chat.openai.com','chatgpt'],
  Gemini:['gemini.google.com','gemini'],
  Perplexity:['perplexity.ai','perplexity'],
  Claude:['claude.ai','claude'],
  Copilot:['copilot.microsoft.com','copilot'],
  DeepSeek:['chat.deepseek.com','deepseek'],
  Grok:['grok.com','grok'],
  'Duck.ai':['duck.ai'],
};
export function matomoAiAliases(raw=process.env.MATOMO_AI_SOURCE_ALIASES){
  try{
    const entries=Object.entries(raw?object(JSON.parse(raw)):defaultSources);
    if(!entries.length||entries.length>25)throw Error();
    const lookup=new Map<string,string>();
    for(const [assistant,aliases] of entries){
      if(!safeAiText(assistant,60)||!Array.isArray(aliases)||!aliases.length||aliases.length>12)throw Error();
      for(const alias of aliases){
        if(typeof alias!=='string'||!/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(alias)||lookup.has(alias.toLowerCase()))throw Error();
        lookup.set(alias.toLowerCase(),assistant);
      }
    }
    return lookup;
  }catch{throw Error('MATOMO_AI_SOURCE_ALIASES must be a JSON object of assistant names with unique exact source aliases.')}
}
const outsideReports=[
  {channel:'Websites',method:'Referrers.getWebsites',dimension:'website referrer'},
  {channel:'Search Engines',method:'Referrers.getSearchEngines',dimension:'search engine label or registered URL'},
  {channel:'Campaigns',method:'MarketingCampaignsReporting.getSource',dimension:'campaign source (including utm_source)'},
];
function matchingSource(row:Row,aliases:Map<string,string>,allowUrl:boolean){
  const label=typeof row.label==='string'?row.label.trim().toLowerCase():'';
  if(aliases.has(label))return label;
  if(allowUrl&&typeof row.url==='string'){
    try{const host=new URL(row.url).hostname.toLowerCase();if(aliases.has(host))return host}catch{}
  }
  return null;
}
export async function matomoOutsideAi(read:MatomoRead,period:Period,limit:number,aliases:Map<string,string>){
  const pattern=`(?i)^(?:${[...aliases.keys()].map(alias=>alias.replaceAll('.', '\\.')).join('|')})$`;
  const reports=await Promise.all(outsideReports.map(async report=>{
    try{
      const search=report.channel==='Search Engines';
      const cap=search?outsideCap:100;
      const data=rows(await read(report.method,period,{
        ...ranked(cap+1),...(!search?{filter_column:'label',filter_pattern:pattern}:{}),
      }));
      const matches=data.flatMap(row=>{
        const source=matchingSource(row,aliases,search);
        return source?[{source,assistant:aliases.get(source)!,visits:count(row.nb_visits)}]:[];
      }).sort((a,b)=>byCount(a.visits,b.visits));
      const capped=data.length>cap;
      const reason=!data.length?'The source archive did not return rows; this does not establish zero matches.':!matches.length?'No configured alias was observed in the fetched source rows.':undefined;
      return{...report,state:(capped||!matches.length||matches.some(row=>row.visits===null)?'partial':'observed') as AiState,reason,rows:matches.slice(0,limit),
        coverage:{fetchedRows:data.length,matchedRows:matches.length,truncated:capped||matches.length>limit,filter:search?'bounded engine label and registered host scan':'exact aliases in the archived source label'}};
    }catch(error){
      const state=errorState(error);
      return{...report,state,rows:[],reason:state==='unsupported'?'This source report is not exposed by the installation.':'The source report could not be retrieved or validated.'};
    }
  }));
  return{label:'Not classified as AI by Matomo',state:'partial' as const,reports:[
    ...reports,{channel:'Direct',state:'unsupported' as const,rows:[],reason:'Matomo direct entries expose no referring source in these aggregate reports.'}],
    limitations:['Only exact aliases in the fetched source archives are counted. Search engine rows are grouped by engine; campaign rows expose attributed source rather than the original referring URL. Channel reports are bounded and must not be added to the AI Assistants channel. Matomo’s historical assistant archive can backfill from website referrers.']};
}
export async function matomoAiTimezone(read:MatomoRead,period:Period){
  try{
    const data=await read('SitesManager.getSiteFromId',period);
    const timezone=object(Array.isArray(data)?data[0]:data).timezone;
    if(typeof timezone!=='string'||timezone.length>80)throw Error();
    new Intl.DateTimeFormat('en',{timeZone:timezone});
    return{state:'observed' as const,value:timezone,source:'SitesManager.getSiteFromId'};
  }catch{return{state:'partial' as const,value:null,reason:'Matomo site reporting timezone applies. Its value could not be retrieved or validated.'}}
}
