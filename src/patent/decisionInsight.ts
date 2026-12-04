import type {Paper,Chunk,Project} from '../domain/types';
import type {AIProvider} from '../ai/types';
import {runAI} from '../services/ai';
import {locateQuote} from '../evidence/normalize';
import {publicationKey,reviewFor,type PatentWorkspaceState} from './model';
import type {Metric} from './decisionMetrics';
export interface InsightItem{title:string;observation:string;meaning:string;action:string;limits:string;metricIds:string[];evidence:{paperId:string;publication:string;chunkId:string;quote:string}[]}
export interface InsightSnapshot{at:string;model:string;signature:string;items:InsightItem[]}
const str=(x:unknown)=>typeof x==='string'?x.trim().slice(0,3000):'';
const obj=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
export function validateInsights(raw:unknown,metrics:Metric[],papers:Paper[],chunks:Chunk[]):InsightItem[]{
 const items=obj(raw).items;if(!Array.isArray(items)||items.length>15)throw Error('分析格式錯誤');
 const out:InsightItem[]=[];
 for(const x of items){const o=obj(x),title=str(o.title),observation=str(o.observation),meaning=str(o.meaning),action=str(o.action),limits=str(o.limits);
  const metricIds=Array.isArray(o.metricIds)?[...new Set(o.metricIds.filter((id):id is string=>typeof id==='string'&&metrics.some(m=>m.id===id)))]:[];
  const evidence:InsightItem['evidence']=[];
  for(const e of Array.isArray(o.evidence)?o.evidence:[]){const v=obj(e),c=chunks.find(c=>c.id===v.chunkId),p=c&&papers.find(p=>p.id===c.paperId),pos=c&&typeof v.quote==='string'?locateQuote(c.text,v.quote):null;if(c&&p&&pos)evidence.push({paperId:p.id,publication:publicationKey(p),chunkId:c.id,quote:c.text.slice(pos.start,pos.end)});}
  if(title&&observation&&meaning&&action&&limits&&(metricIds.length||evidence.length))out.push({title,observation,meaning,action,limits,metricIds,evidence:evidence.slice(0,6)});
 }
 if(!out.length)throw Error('AI 未回傳可追溯的分析依據');return out;
}
export function insightSignature(project:Project,s:PatentWorkspaceState,metrics:Metric[],papers:Paper[],chunks:Chunk[]){
 // 包含分類、原文與自身技術變動；只存摘要指紋，不存重複的全文。
 const raw=JSON.stringify([project.topic,project.aim,s.profile,s.taxonomy.version,s.taxonomy.at,metrics,papers.map(p=>[p.id,p.updatedAt,reviewFor(s,p.id).starred]),chunks.map(c=>[c.id,c.textHash])]);
 let h=2166136261;for(let i=0;i<raw.length;i++)h=Math.imul(h^raw.charCodeAt(i),16777619);return (h>>>0).toString(16);
}
export async function generateInsights(project:Project,s:PatentWorkspaceState,provider:AIProvider,focus:string,metrics:Metric[],papers:Paper[],chunks:Chunk[],signature:string):Promise<InsightSnapshot>{
 if(provider.isMock)throw Error('請先設定真實 AI 模型');
 const sample=[...papers].sort((a,b)=>Number(reviewFor(s,b.id).starred)-Number(reviewFor(s,a.id).starred)).slice(0,25);
 const passages=sample.flatMap(p=>chunks.filter(c=>c.paperId===p.id&&['abstract','claims','other'].includes(c.section)).slice(0,4).map(c=>({...c,text:c.text.slice(0,2000)})));
 const result=await runAI(provider,project.id,{task:'patent_strategy',input:{mode:'decision-insight',focus,topic:project.topic||project.name,scope:project.aim,ownTechnology:s.profile??[],metrics,sample:sample.map(p=>({publication:publicationKey(p),title:p.title,applicants:p.patent?.applicants,legal:reviewFor(s,p.id).legal??null})),passages:passages.map(c=>({chunkId:c.id,publication:publicationKey(sample.find(p=>p.id===c.paperId)!),section:c.section,text:c.text}))},validate:v=>validateInsights(v,metrics,sample,passages)});
 return {at:new Date().toISOString(),model:result.model,signature,items:result.data};
}
