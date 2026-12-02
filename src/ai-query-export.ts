import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as z from 'zod/v4';
import {csvRecords} from './ahrefs-csv.js';
import {brandTerms, classifyBrandQuery, configuredBrandTerms} from './brand-search.js';
import {config, periods, type Period, type Query} from './core.js';
import {periodLength, resolveDates} from './date-range.js';
import {searchExportSource, type QueryPageRow} from './google.js';
import {isInstructionLike, UNTRUSTED_QUERY_NOTE} from './query-safety.js';

const optionSchema=z.object({
  start:z.iso.date().optional(),end:z.iso.date().optional(),
  termsFile:z.string().min(1).optional(),categoryFile:z.string().min(1).optional(),
  outDir:z.string().min(1).optional(),rowCap:z.coerce.number().int().min(1).max(1_000_000).default(100_000)
});
type ExportOptions=z.input<typeof optionSchema>;
type SearchSource=ReturnType<typeof searchExportSource>;
const dayMs=86_400_000;
const day=(iso:string)=>Date.parse(iso+'T00:00:00Z');
const iso=(value:number)=>new Date(value).toISOString().slice(0,10);
const moveDay=(date:string,days:number)=>iso(day(date)+days*dayMs);
function moveMonth(date:string,months:number){
  const first=new Date(day(date.slice(0,7)+'-01'));
  first.setUTCMonth(first.getUTCMonth()+months);
  const next=new Date(first);
  next.setUTCMonth(next.getUTCMonth()+1,0);
  first.setUTCDate(Math.min(Number(date.slice(8,10)),next.getUTCDate()));
  return iso(first.getTime());
}

export function exportPeriod(input:Partial<Period>,latestFinalDate:string):Period{
  const end=input.end??latestFinalDate;
  return{start:input.start??moveMonth(end.slice(0,7)+'-01',-11),end};
}

export function exportMonths(period:Period):Period[]{
  const buckets:Period[]=[];
  for(let start=period.start;start<=period.end;){
    const next=moveMonth(start.slice(0,7)+'-01',1),monthEnd=moveDay(next,-1);
    buckets.push({start,end:monthEnd<period.end?monthEnd:period.end});
    start=next;
  }
  return buckets;
}

function previousPeriod(period:Period){
  const months=exportMonths(period).length;
  return{
    start:period.start.endsWith('-01')?moveMonth(period.start,-months):moveDay(period.start,-periodLength(period)),
    end:moveDay(period.start,-1)
  };
}

const fold=(text:string)=>text.normalize('NFKC').toLowerCase();
const escapeRegex=(text:string)=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

export function aiMatcher(terms:string[]){
  const patterns=terms.map(fold).map(term=>/^[\p{L}\p{N}]{1,3}$/u.test(term)
    ? new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escapeRegex(term)}(?![\\p{L}\\p{M}\\p{N}])`,'u')
    : term);
  return(query:string)=>{
    const text=fold(query);
    return patterns.some(pattern=>typeof pattern==='string'?text.includes(pattern):pattern.test(text));
  };
}

export function exportBrandTerms(terms:string[],aliases:string[]=[]){
  return brandTerms([...terms,...aliases]);
}

const segments=['branded_ai','branded_other','nonbranded_ai','nonbranded_other'] as const;
type Segment=typeof segments[number];
function classify(query:string,terms:string[],matchesAi:ReturnType<typeof aiMatcher>):Segment{
  const branded=classifyBrandQuery(query,terms).group==='branded';
  return `${branded?'branded':'nonbranded'}_${matchesAi(query)?'ai':'other'}`;
}

type Sums={impressions:number;clicks:number;weightedPosition:number};
const empty=():Sums=>({impressions:0,clicks:0,weightedPosition:0});
function add(sums:Sums,row:Query){
  sums.impressions+=row.impressions;
  sums.clicks+=row.clicks;
  sums.weightedPosition+=row.position*row.impressions;
}
export function exportMetrics(sums:Sums){
  const {impressions,clicks,weightedPosition}=sums;
  return {impressions,clicks,ctr:impressions?clicks/impressions:null,position:impressions?weightedPosition/impressions:null};
}

type QueryMap=Map<string,Sums>;
function addQuery(map:QueryMap,row:Query){
  const sums=map.get(row.query)??empty();
  add(sums,row);
  map.set(row.query,sums);
}

type Cell=string|number|boolean|null|undefined;
function csvCell(value:Cell){
  // Quoting alone does not stop spreadsheets from interpreting a text cell as a formula.
  const text=typeof value==='string'&&/^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/u.test(value)?`'${value}`:String(value??'');
  return /[",\r\n]/.test(text)?`"${text.replaceAll('"','""')}"`:text;
}
const csv=(header:string,rows:Cell[][])=>[header,...rows.map(row=>row.map(csvCell).join(','))].join('\r\n')+'\r\n';
const dateLabel=(date:string)=>date.split('-').reverse().join('-');
const rangeLabel=(period:Period)=>`${dateLabel(period.start)} to ${dateLabel(period.end)}`;
const inRange=(bucket:Period,period:Period)=>bucket.start>=period.start&&bucket.end<=period.end;
const words=(value:string)=>fold(value).match(/[\p{L}\p{M}\p{N}]+/gu)??[];
const rankQueries=([a,am]:[string,Sums],[b,bm]:[string,Sums])=>bm.impressions-am.impressions||a.localeCompare(b);

function bestPages(rows:QueryPageRow[]){
  const best=new Map<string,QueryPageRow>();
  for(const row of rows){
    if(!row.impressions)continue;
    const before=best.get(row.query);
    if(!before||row.position<before.position||row.position===before.position&&
      (row.impressions>before.impressions||row.impressions===before.impressions&&row.url<before.url))best.set(row.query,row);
  }
  return best;
}

const listSchema=z.array(z.string().trim().min(1).max(200)).min(1).max(200);
async function readList(filename:string,category=false){
  if((await fs.stat(filename)).size>64_000)throw Error('Export lists must be at most 64 KB.');
  const raw=(await fs.readFile(filename,'utf8')).replace(/^\uFEFF/,'');
  let values=raw.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  if(category&&path.extname(filename).toLowerCase()==='.csv'){
    const records=csvRecords(raw,',');
    if(records.some(record=>record.malformed))throw Error('Category CSV has malformed fields.');
    const header=records[0]?.fields.findIndex(field=>['query','category_query'].includes(field.trim().toLowerCase()))??-1;
    if(header<0&&records.some(record=>record.fields.length!==1))throw Error('A multi-column category CSV needs a query or category_query header.');
    values=(header<0?records:records.slice(1)).map(record=>record.fields[Math.max(0,header)]??'');
  }
  return [...new Set(listSchema.parse(values).map(fold))];
}

function categoryRows(categories:string[],queries:QueryMap,pages:ReturnType<typeof bestPages>,label:string,truncated:boolean,pageTruncated:boolean){
  const rules=categories.map(category=>({category,tokens:[...new Set(words(category))],variants:[] as [string,Sums][]}));
  const exact=new Map<string,[string,Sums]>();
  const categorySet=new Set(categories);
  for(const [query,sums] of queries){
    const normalized=fold(query);
    if(categorySet.has(normalized))exact.set(normalized,[query,sums]);
    const tokens=new Set(words(query));
    for(const rule of rules){
      if(normalized!==rule.category&&rule.tokens.every(word=>tokens.has(word)))rule.variants.push([query,sums]);
    }
  }
  return rules.map(({category,variants})=>{
    const match=exact.get(category),metrics=match?exportMetrics(match[1]):null;
    const status=metrics?.position==null?'no_gsc_rows':metrics.position<=10?'top_10':'below_10';
    const page=match?pages.get(match[0])?.url:undefined;
    const notes=[
      status==='no_gsc_rows'?'no impressions recorded':null,
      truncated?'Query pull capped for at least one month':null,
      pageTruncated?'URL pull capped':null,
      status!=='no_gsc_rows'&&!page?'No URL in fetched page rows':null
    ].filter(Boolean);
    return [category,label,status,metrics?.impressions??0,metrics?.clicks??0,metrics?.position,page,
      variants.sort(rankQueries).map(([query])=>query).join(' | '),notes.join('. '),
      isInstructionLike(category)||variants.some(([query])=>isInstructionLike(query))];
  });
}

function queryRows(queries:QueryMap,previous:QueryMap|undefined,pages:ReturnType<typeof bestPages>,terms:string[],matchesAi:ReturnType<typeof aiMatcher>){
  return [...queries].filter(([query])=>matchesAi(query)).sort(rankQueries).map(([query,sums])=>{
    const {impressions,clicks,ctr,position}=exportMetrics(sums),prior=previous?.get(query);
    return [query,classify(query,terms,matchesAi),impressions,clicks,ctr,position,pages.get(query)?.url,
      prior?.impressions,prior?.clicks,isInstructionLike(query)];
  });
}

type ExportSettings={
  period:Period;today:string;timestamp:string;rowCap:number;property:string;profile:string;
  terms:string[];termsFile:string;categories:string[];brandTerms:string[]
};
export async function collectAiQueryExport(settings:ExportSettings,source:SearchSource,onPull?:(message:string)=>void){
  const {period,today,rowCap,terms,brandTerms}=settings;
  const months=exportMonths(period),retention=moveMonth(today,-16);
  if(!months.length||period.start<retention||period.end>today)throw Error(`The requested range must be within estimated Search Console retention (${dateLabel(retention)} onwards) and cannot include future dates.`);
  const long={start:months.at(-12)?.start??period.start,end:period.end};
  const short={start:months.at(-6)?.start??period.start,end:period.end};
  const windows=[{label:'6m',current:short},{label:'12m',current:long}].map(window=>{
    const previous=previousPeriod(window.current);
    return {...window,previous,queries:new Map() as QueryMap,prior:previous.start>=retention?new Map() as QueryMap:undefined,truncated:false};
  });
  const matchesAi=aiMatcher(terms),pullLog:string[]=[],monthly:Cell[][]=[];
  const pulls=new Map<string,Period>();
  for(const window of windows)if(window.prior)for(const bucket of exportMonths(window.previous))pulls.set(rangeLabel(bucket),bucket);
  for(const bucket of months)pulls.set(rangeLabel(bucket),bucket);
  const reconcile=months.find(bucket=>bucket.start.endsWith('-01')&&bucket.end===moveDay(moveMonth(bucket.start,1),-1))??months[0];
  const queryTotal=empty();
  const reconciliationKey=rangeLabel(reconcile);
  async function pull(label:string,bucket:Period,dimensions:('query'|'page')[]){
    onPull?.(`${label}: ${rangeLabel(bucket)}`);
    const result=await source(bucket,dimensions,rowCap);
    pullLog.push(`| ${label} | ${rangeLabel(bucket)} | ${result.rows.length} | ${result.truncated} |`);
    return result;
  }

  for(const bucket of [...pulls.values()].sort((a,b)=>a.start.localeCompare(b.start))){
    const {rows,truncated}=await pull('Query only',bucket,['query']);
    const current=inRange(bucket,period),isReconciliation=rangeLabel(bucket)===reconciliationKey;
    const groups=new Map(segments.map(segment=>[segment,{...empty(),queries:0}]));
    for(const row of rows){
      const segment=classify(row.query,brandTerms,matchesAi);
      const group=groups.get(segment)!;
      group.queries++;
      add(group,row);
      if(isReconciliation)add(queryTotal,row);
      for(const window of windows){
        if(inRange(bucket,window.current))addQuery(window.queries,row);
        if(window.prior&&inRange(bucket,window.previous)&&segment.endsWith('_ai'))addQuery(window.prior,row);
      }
    }
    for(const window of windows)if(inRange(bucket,window.current)&&truncated)window.truncated=true;
    if(current||windows[1].prior&&inRange(bucket,windows[1].previous)){
      for(const [segment,group] of groups){
        const {impressions,clicks,ctr,position}=exportMetrics(group);
        monthly.push([bucket.start.slice(0,7),segment,group.queries,impressions,clicks,ctr,position,truncated]);
      }
    }
  }

  const category:Cell[][]=[],files:Record<string,string>={};
  let lastPages:Awaited<ReturnType<typeof pull>>|undefined;
  for(const window of windows){
    const pageResult=window.label==='12m'&&short.start===long.start&&lastPages
      ? lastPages : await pull(`Query and page (${window.label})`,window.current,['query','page']);
    lastPages=pageResult;
    const pages=bestPages(pageResult.rows);
    files[`ai-query-rows-${window.label}.csv`]=csv('query,segment,impressions,clicks,ctr,avg_position,top_page,prev_period_impressions,prev_period_clicks,suspected_prompt_text',
      queryRows(window.queries,window.prior,pages,brandTerms,matchesAi));
    category.push(...categoryRows(settings.categories,window.queries,pages,window.label,window.truncated,pageResult.truncated));
  }

  const total=(await pull('Property total',reconcile,[])).rows[0];
  files['ai-query-monthly-summary.csv']=csv('month,segment,queries,impressions,clicks,ctr,avg_position,truncated',monthly);
  files['category-query-check.csv']=csv('category_query,window,status,impressions,clicks,avg_position,best_url,closest_variants,note,suspected_prompt_text',category);
  files['ai-query-export-manifest.md']=[
    '# AI query export manifest','',
    `- Run: ${dateLabel(today)} at ${new Date(settings.timestamp).toLocaleTimeString('en-GB',{timeZoneName:'short'})}`,
    `- Profile: ${JSON.stringify(settings.profile)}`,
    `- Property: ${JSON.stringify(settings.property)}`,
    '- Search type: web, final data only. Search Console dates use Pacific time.',
    `- Requested monthly range: ${rangeLabel(period)}`,
    ...windows.map(window=>`- ${window.label}: ${rangeLabel(window.current)}. Previous: ${rangeLabel(window.previous)}${window.prior?'.':` (skipped, begins before estimated retention on ${dateLabel(retention)}).`}`),
    `- AI terms (from ${JSON.stringify(settings.termsFile)}): ${JSON.stringify(terms)}`,
    `- Brand patterns (case-insensitive whole token phrases): ${JSON.stringify(brandTerms)}`,
    `- Cap per pull: ${rowCap}. A one-row probe confirms whether the cap omitted any API rows.`,
    '', '## Pulls', '', '| Scope | Inclusive dates | Rows | Truncated |','| --- | --- | ---: | --- |',...pullLog,
    '',`## Reconciliation for ${rangeLabel(reconcile)}`,'',
    `- Sum of the four query segments: ${queryTotal.clicks} clicks and ${queryTotal.impressions} impressions.`,
    total?`- Property total without dimensions: ${total.clicks} clicks and ${total.impressions} impressions. Property minus segments: ${total.clicks-queryTotal.clicks} clicks and ${total.impressions-queryTotal.impressions} impressions.`:'- Search Console returned no property totals row. Gap unavailable.',
    '- A gap is expected because Search Console omits anonymised queries. Provider top-row limits and the export cap can also contribute.',
    '', '## Interpretation and limits', '',
    '- Category statistics and statuses use exact queries. “no impressions recorded” means no matching row was returned in the fetched evidence. Search Console supplies no rank without impressions, and a query may be missing from the returned rows.',
    '- Close variants contain all category tokens in any order and are sorted by fetched impressions. They do not contribute to the exact-match statistics.',
    '- Query counts and metrics are based on returned rows. An empty prior field means no matching prior row or an unavailable comparison. A false truncation flag covers the local cap only. Search Console itself returns top rows.',
    '- AI-term matching is a heuristic. Tune the terms file to address false matches and missed matches.',
    '- Position is weighted by impressions. It can mask rankings that vary by page or market. The top URL is the fetched URL with the lowest average position for that query and window.',
    '- CTR is clicks divided by impressions. CTR and average position are blank without impressions.',
    `- ${UNTRUSTED_QUERY_NOTE} A leading apostrophe escapes text that spreadsheets could interpret as a formula.`,
    ''
  ].join('\n');
  return files;
}

export async function aiQueryExport(options:ExportOptions,onPull?:(message:string)=>void){
  const input=optionSchema.parse(options),c=config();
  const period=exportPeriod({start:input.start,end:input.end},periods(c.lag,7).current.end);
  resolveDates(c.lag,{dateRange:period});
  const termsFile=input.termsFile??fileURLToPath(new URL('../config/ai-terms.txt',import.meta.url));
  const categoryFile=input.categoryFile??fileURLToPath(new URL('../config/category-queries.txt',import.meta.url));
  const configured=configuredBrandTerms().terms;
  if(!configured.length)throw Error('Set PAGE_EVIDENCE_BRAND_TERMS to a JSON array of phrases for this profile.');
  const rawAliases=process.env.PAGE_EVIDENCE_AI_BRAND_ALIASES;
  let aliases:string[]|undefined;
  if(rawAliases!==undefined){
    try{aliases=brandTerms(JSON.parse(rawAliases))}catch{throw Error('PAGE_EVIDENCE_AI_BRAND_ALIASES must be a JSON array of brand phrases.')}
  }
  const timestamp=new Date();
  const today=`${timestamp.getFullYear()}-${String(timestamp.getMonth()+1).padStart(2,'0')}-${String(timestamp.getDate()).padStart(2,'0')}`;
  const resolvedBrand=exportBrandTerms(configured,aliases);
  const source=searchExportSource(c);
  const [terms,categoryList]=await Promise.all([readList(termsFile),readList(categoryFile,true)]);
  const categories=categoryList.filter(category=>words(category).length&&classifyBrandQuery(category,resolvedBrand).group==='nonBranded');
  if(input.categoryFile&&categories.length!==categoryList.length){
    throw Error('Category queries must contain words and must be non-branded under the configured brand rules.');
  }
  const files=await collectAiQueryExport({period,today,timestamp:timestamp.toISOString(),rowCap:input.rowCap,property:c.gscProperty,
    profile:c.profile,terms,termsFile,categories,brandTerms:resolvedBrand},source,onPull);
  const directory=path.resolve(input.outDir??path.join(c.reportDir,'ai-query-export'));
  await fs.mkdir(directory,{recursive:true,mode:0o700});
  const staging=await fs.mkdtemp(path.join(directory,'.ai-query-export-'));
  const filenames=Object.keys(files).map(name=>[name,`${today}-${name.replace(/\.(csv|md)$/,'-v01.$1')}`] as const);
  const published:string[]=[];
  try{
    for(const [name,filename] of filenames)await fs.writeFile(path.join(staging,filename),files[name],{mode:0o600});
    for(const [,filename] of filenames){
      const staged=path.join(staging,filename),target=path.join(directory,filename);
      await fs.link(staged,target);
      published.push(target);
    }
  }catch(error){
    await Promise.all(published.map(file=>fs.unlink(file)));
    throw error;
  }finally{
    await fs.rm(staging,{recursive:true});
  }
  return {directory,files:published};
}
