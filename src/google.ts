import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path'; import {google} from 'googleapis'; import type {Config,Page,Period,Query,Segment} from './core.js';
const scopes=(c:Config)=>['https://www.googleapis.com/auth/webmasters.readonly',...(c.analyticsProvider==='ga4'?['https://www.googleapis.com/auth/analytics.readonly']:[])];
export function oauth(c:Config):{client:InstanceType<typeof google.auth.OAuth2>;token:string}{const id=process.env.GOOGLE_OAUTH_CLIENT_ID,secret=process.env.GOOGLE_OAUTH_CLIENT_SECRET;if(!id||!secret)throw Error('Missing GOOGLE_OAUTH_CLIENT_ID or GOOGLE_OAUTH_CLIENT_SECRET.');const client=new google.auth.OAuth2(id,secret),token=path.join(c.dataDir,'credentials','google-token.json');if(fs.existsSync(token))client.setCredentials(JSON.parse(fs.readFileSync(token,'utf8')));return {client,token}}
export async function auth(c:Config){const {client,token}=oauth(c),server=http.createServer();await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok));const redirectUri=`http://127.0.0.1:${(server.address() as any).port}`;(client as any).redirectUri=redirectUri;console.error(client.generateAuthUrl({access_type:'offline',prompt:'consent',scope:scopes(c)}));const code=await new Promise<string>((resolve,reject)=>server.on('request',(req,res)=>{const code=new URL(req.url||'',redirectUri).searchParams.get('code');if(!code){res.statusCode=400;res.end('Authorization failed.');reject(Error('No authorization code'));return}res.end('Authorized. Return to your terminal.');resolve(code)}));const {tokens}=await client.getToken({code,redirect_uri:redirectUri});fs.mkdirSync(path.dirname(token),{recursive:true,mode:0o700});fs.writeFileSync(token,JSON.stringify(tokens),{mode:0o600});server.close()}
export async function gsc(c:Config,p:Period){const api=google.searchconsole({version:'v1',auth:oauth(c).client}),rows:Page[]=[];for(let startRow=0;startRow<c.cap;startRow+=25000){const rowLimit=Math.min(25000,c.cap-startRow),r=await api.searchanalytics.query({siteUrl:c.gscProperty,requestBody:{startDate:p.start,endDate:p.end,dimensions:['page'],aggregationType:'byPage',dataState:'final',rowLimit,startRow}}),batch=r.data.rows||[];rows.push(...batch.map(x=>({url:x.keys?.[0]||'',clicks:x.clicks||0,impressions:x.impressions||0,ctr:x.ctr||0,position:x.position||0})));if(batch.length<rowLimit)return {rows,truncated:false}}return {rows,truncated:true}}
export const QUERY_ROW_CAP=5000;
/** One request per page and period. GSC sorts by clicks and breaks ties arbitrarily, so a small rowLimit returns an arbitrary sample of zero-click queries; fetch up to the cap and rank locally. */
export async function queryRows(c:Config,p:Period,pageUrl:string){const api=google.searchconsole({version:'v1',auth:oauth(c).client}),r=await api.searchanalytics.query({siteUrl:c.gscProperty,requestBody:{startDate:p.start,endDate:p.end,dimensions:['query','page'],aggregationType:'byPage',dataState:'final',rowLimit:QUERY_ROW_CAP,dimensionFilterGroups:[{filters:[{dimension:'page',operator:'equals',expression:pageUrl}]}]}}),rows=(r.data.rows||[]).map(x=>({query:x.keys?.[0]||'',clicks:x.clicks||0,impressions:x.impressions||0,ctr:x.ctr||0,position:x.position||0} as Query));return{rows,truncated:rows.length>=QUERY_ROW_CAP};}
export type QueryPageRow=Query&{url:string};export async function queryPageRows(c:Config,p:Period,query?:string){const api=google.searchconsole({version:'v1',auth:oauth(c).client}),rows:QueryPageRow[]=[];for(let startRow=0;startRow<c.cap;startRow+=25000){const rowLimit=Math.min(25000,c.cap-startRow),r=await api.searchanalytics.query({siteUrl:c.gscProperty,requestBody:{startDate:p.start,endDate:p.end,dimensions:['query','page'],aggregationType:'byPage',dataState:'final',rowLimit,startRow,...(query!==undefined?{dimensionFilterGroups:[{filters:[{dimension:'query',operator:'equals',expression:query}]}]}:{})}}),batch=(r.data.rows||[]).map(x=>({query:x.keys?.[0]||'',url:x.keys?.[1]||'',clicks:x.clicks||0,impressions:x.impressions||0,ctr:x.ctr||0,position:x.position||0}));rows.push(...batch);if(batch.length<rowLimit)return{rows,truncated:false}}return{rows,truncated:true}}
export async function pageSegments(c:Config,p:Period,pageUrl:string,dimension:'country'|'device'|'searchAppearance',limit=10){const api=google.searchconsole({version:'v1',auth:oauth(c).client}),r=await api.searchanalytics.query({siteUrl:c.gscProperty,requestBody:{startDate:p.start,endDate:p.end,dimensions:[dimension,'page'],aggregationType:'byPage',dataState:'final',rowLimit:Math.min(Math.max(limit,1),50),dimensionFilterGroups:[{filters:[{dimension:'page',operator:'equals',expression:pageUrl}]}]}});return(r.data.rows||[]).map(x=>({value:x.keys?.[0]||'',clicks:x.clicks||0,impressions:x.impressions||0,ctr:x.ctr||0,position:x.position||0}as Segment));}

/** Query-only property aggregation avoids counting the same query once per page. */
export async function siteQueryRows(c:Config,p:Period){
  const api=google.searchconsole({version:'v1',auth:oauth(c).client}),rows:Query[]=[];
  if(!Number.isInteger(c.cap)||c.cap<1)throw Error('GSC_ROW_CAP must be a positive integer.');
  const metric=(value:unknown)=>{if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw Error('GSC query report returned missing or invalid numeric evidence.');return value};
  for(let startRow=0;startRow<c.cap;startRow+=25000){
    const rowLimit=Math.min(25000,c.cap-startRow),r=await api.searchanalytics.query({siteUrl:c.gscProperty,requestBody:{startDate:p.start,endDate:p.end,dimensions:['query'],aggregationType:'byProperty',dataState:'final',type:'web',rowLimit,startRow}});
    if(r.data.responseAggregationType&&r.data.responseAggregationType!=='byProperty')throw Error('GSC query report returned an unexpected aggregation type.');
    const batch=r.data.rows??[];
    rows.push(...batch.map(row=>({query:row.keys?.[0]??'',clicks:metric(row.clicks),impressions:metric(row.impressions),ctr:metric(row.ctr),position:metric(row.position)})));
    if(batch.length<rowLimit)return{rows,truncated:false};
  }
  return{rows,truncated:true};
}

type ExportDimension='query'|'page';
type ExportRow=QueryPageRow;
type ExportBatch=(startRow:number,rowLimit:number)=>Promise<ExportRow[]>;

/** Probe one more row at the cap to distinguish an exact fit from truncation. */
export async function collectSearchExportRows(cap:number,batch:ExportBatch){
  const rows:ExportRow[]=[];
  while(rows.length<cap){
    const rowLimit=Math.min(25000,cap-rows.length),page=await batch(rows.length,rowLimit);
    rows.push(...page);
    if(page.length<rowLimit)return{rows,truncated:false};
  }
  return{rows,truncated:(await batch(cap,1)).length>0};
}

export function searchExportSource(c:Config){
  if(!c.gscProperty)throw Error('Set GSC_PROPERTY in the private Page Evidence profile before running the export.');
  const tokenPath=path.join(c.dataDir,'credentials','google-token.json');
  if(!fs.existsSync(tokenPath))throw Error('Search Console authorization is missing. Run npm run auth for this Page Evidence profile.');
  if(!process.env.GOOGLE_OAUTH_CLIENT_ID||!process.env.GOOGLE_OAUTH_CLIENT_SECRET)throw Error('Set the Google OAuth client configuration for this Page Evidence profile.');
  let credentials:ReturnType<typeof oauth>;
  try{credentials=oauth(c)}catch{throw Error('Search Console authorization could not be loaded. Run npm run auth for this Page Evidence profile.')}
  const api=google.searchconsole({version:'v1',auth:credentials.client});
  return async(p:Period,dimensions:ExportDimension[],cap:number)=>{
    const aggregationType=dimensions.includes('page')?'byPage':'byProperty';
    const batch:ExportBatch=async(startRow,rowLimit)=>{
      const r=await api.searchanalytics.query({siteUrl:c.gscProperty,requestBody:{
        startDate:p.start,endDate:p.end,dimensions,aggregationType,dataState:'final',type:'web',rowLimit,startRow
      }},{timeout:120_000}).catch((error:unknown)=>{
        const status=(error as {response?:{status?:unknown}}|null)?.response?.status;
        const code=typeof status==='number'?` (HTTP ${status})`:'';
        throw Error(`Search Console export request failed${code}. Check the profile authorization, property access, network and quota.`);
      });
      if(r.data.responseAggregationType&&r.data.responseAggregationType!==aggregationType)throw Error('Search Console returned unexpected export aggregation.');
      return (r.data.rows??[]).map(row=>{
        const metric=(value:unknown)=>{
          if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw Error('Search Console export returned missing or invalid numeric evidence.');
          return value;
        };
        if((dimensions.length&&!row.keys?.[0])||(dimensions.includes('page')&&!row.keys?.[1]))throw Error('Search Console export returned a row without its dimension key.');
        return{query:row.keys?.[0]??'',url:row.keys?.[1]??'',clicks:metric(row.clicks),impressions:metric(row.impressions),ctr:metric(row.ctr),position:metric(row.position)};
      });
    };
    return dimensions.length?collectSearchExportRows(cap,batch):{rows:await batch(0,1),truncated:false};
  };
}
