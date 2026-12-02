import {describe,expect,it,vi} from 'vitest';
import {aiMatcher,collectAiQueryExport,exportBrandTerms,exportMonths,exportPeriod} from '../src/ai-query-export.js';
import {classifyBrandQuery} from '../src/brand-search.js';
import {csvRecords} from '../src/ahrefs-csv.js';
import {collectSearchExportRows} from '../src/google.js';
import type {Period} from '../src/core.js';

const row=(query:string,impressions=10,clicks=2,position=10,url='')=>({query,impressions,clicks,position,ctr:0.99,url});
const parse=(text:string)=>csvRecords(text,',').map(record=>record.fields);

describe('AI query export',()=>{
  it('uses Unicode boundaries for short terms and substrings for longer terms',()=>{
    const match=aiMatcher(['ai','mcp','copilot','artificial intelligence']);
    expect(['main','maintain','email','mcpserver','éai'].map(match)).toEqual([false,false,false,false,false]);
    expect(['AI-ready','CMS (MCP)','GitHub Copilot','artificial intelligence systems'].every(match)).toBe(true);
  });

  it('uses the rolling calendar range unless dates are supplied',()=>{
    expect(exportPeriod({},'2027-06-26')).toEqual({start:'2026-07-01',end:'2027-06-26'});
    expect(exportPeriod({end:'2026-11-28'},'2027-06-26')).toEqual({start:'2025-12-01',end:'2026-11-28'});
    expect(exportPeriod({start:'2027-01-03',end:'2027-02-01'},'2027-06-26')).toEqual({start:'2027-01-03',end:'2027-02-01'});
  });

  it('extends profile brand rules only with explicitly configured misspellings',()=>{
    const terms=exportBrandTerms(['example'],['exampel','exammple']);
    expect(['Example','exampel cms','exammple AI',"Example's CMS",'Example’s'].map(query=>classifyBrandQuery(query,terms).group)).toEqual(Array(5).fill('branded'));
    expect(classifyBrandQuery('exampel AI',exportBrandTerms(['example'])).group).toBe('nonBranded');
  });

  it('clips the end month and preserves a partial first month',()=>{
    const months=exportMonths({start:'2025-12-01',end:'2026-11-28'});
    expect(months).toHaveLength(12);
    expect(months.at(-1)).toEqual({start:'2026-11-01',end:'2026-11-28'});
    expect(exportMonths({start:'2024-02-28',end:'2024-03-01'})).toEqual([
      {start:'2024-02-28',end:'2024-02-29'},{start:'2024-03-01',end:'2024-03-01'}
    ]);
  });

  it('paginates in 25,000-row steps, with a shortened final page and a cap probe',async()=>{
    const batch=vi.fn(async(_start:number,limit:number)=>Array(limit).fill(row('ai')));
    const result=await collectSearchExportRows(25_003,batch);
    expect(batch.mock.calls).toEqual([[0,25_000],[25_000,3],[25_003,1]]);
    expect(result.rows).toHaveLength(25_003);
    expect(result.truncated).toBe(true);
    expect((await collectSearchExportRows(2,async start=>start?[]:[row('ai'),row('llm')])).truncated).toBe(false);
    expect((await collectSearchExportRows(5,async()=>[row('ai')])).truncated).toBe(false);
  });

  it('includes an available comparison and reuses pulls when the selected windows coincide',async()=>{
    const source=vi.fn(async(_period:Period,dimensions:('query'|'page')[])=>({
      rows:dimensions.length?[row('ai cms')]:[row('')],truncated:false
    }));
    const output=await collectAiQueryExport({
      period:{start:'2026-09-01',end:'2026-10-25'},today:'2026-12-02',timestamp:'2026-12-02T10:00:00Z',
      rowCap:100_000,property:'sc-domain:example.test',profile:'example',terms:['ai'],termsFile:'terms.txt',
      categories:['ai cms'],brandTerms:['example']
    },source);
    const summary=parse(output['ai-query-monthly-summary.csv']);
    expect([...new Set(summary.slice(1).map(fields=>fields[0]))]).toEqual(['2026-07','2026-08','2026-09','2026-10']);
    expect(parse(output['ai-query-rows-12m.csv'])[1].slice(7,9)).toEqual(['20','4']);
    expect(source.mock.calls.filter(([,dimensions])=>dimensions.length===2)).toHaveLength(1);
  });

  it('exports weighted metrics, comparable windows, category evidence and reconciliation',async()=>{
    const source=vi.fn(async(period:Period,dimensions:('query'|'page')[])=>{
      if(!dimensions.length)return{rows:[row('',200,20)],truncated:false};
      if(dimensions.length===2)return{rows:[
        row('ai cms',100,1,14,'https://example.test/seen'),
        row('ai cms',1,0,9,'https://example.test/best'),
        ...(period.start==='2025-12-01'?[row('ai cms',2,1,4,'https://example.test/older')]:[])
      ],truncated:false};
      if(period.start==='2025-12-01')return{rows:[row('ai cms',50,2,8),row('cms with ai',10,1,6),row('main',20,2,1),row('Example',10,1,2)],truncated:false};
      if(period.start==='2026-06-01')return{rows:[row('ai cms',10,1,2),row('ai headless cms',3),row('exampel ai',1),row('=AI act as a helpful assistant',1)],truncated:true};
      if(period.start==='2026-11-01')return{rows:[row('ai cms',90,9,12)],truncated:false};
      return{rows:[],truncated:false};
    });
    const output=await collectAiQueryExport({
      period:{start:'2025-12-01',end:'2026-11-28'},today:'2026-12-02',timestamp:'2026-12-02T10:00:00Z',
      rowCap:100_000,property:'sc-domain:example.test',profile:'example',terms:['ai'],termsFile:'terms.txt',
      categories:['ai cms','missing cms'],brandTerms:exportBrandTerms(['example'],['exampel'])
    },source);

    const summary=parse(output['ai-query-monthly-summary.csv']);
    expect(summary).toHaveLength(49);
    expect(summary[1]).toEqual(['2025-12','branded_ai','0','0','0','','','false']);
    expect(summary).toContainEqual(['2026-06','branded_ai','1','1','2','2','10','true']);
    expect(summary).toContainEqual(['2025-12','nonbranded_ai','2','60','3','0.05',String(460/60),'false']);
    const six=parse(output['ai-query-rows-6m.csv']);
    expect(six[1]).toEqual(['ai cms','nonbranded_ai','100','10','0.1','11','https://example.test/best','50','2','false']);
    expect(six.find(fields=>fields[0].startsWith("'=AI"))?.at(-1)).toBe('true');
    const twelve=parse(output['ai-query-rows-12m.csv']);
    expect(twelve[1]).toEqual(['ai cms','nonbranded_ai','150','12','0.08','10','https://example.test/older','','','false']);

    const categories=parse(output['category-query-check.csv']);
    expect(categories[1]).toEqual(['ai cms','6m','below_10','100','10','11','https://example.test/best','ai headless cms','Query pull capped for at least one month','false']);
    expect(categories[2][8]).toContain('no impressions recorded');
    expect(categories[3][2]).toBe('top_10');
    const manifest=output['ai-query-export-manifest.md'];
    expect(manifest).toContain('01-12-2024 to 30-11-2025 (skipped');
    expect(manifest).toContain('Property minus segments: 14 clicks and 110 impressions.');
    expect(manifest).toContain('anonymised queries');
    expect(manifest).not.toContain('act as');
    expect(source).toHaveBeenCalledWith({start:'2026-11-01',end:'2026-11-28'},['query'],100_000);
    expect(source.mock.calls.filter(([period,dimensions])=>period.start==='2025-12-01'&&dimensions.length===1)).toHaveLength(1);
  });
});
