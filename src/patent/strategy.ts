import type { Chunk,Paper } from '../domain/types';
import { locateQuote } from '../evidence/normalize';
import { publicationKey } from './model';
export interface OpportunityEvidence{paperId:string;publication:string;chunkId:string;quote:string}
export interface Opportunity{title:string;observation:string;proposal:string;checks:string[];evidence:OpportunityEvidence[]}
export interface StrategySnapshot{at:string;taxonomyVersion:number;poolVersion:number;provider:string;model:string;opportunities:Opportunity[];sampleIds:string[]}
const obj=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
const str=(v:unknown)=>typeof v==='string'?v.trim().slice(0,2000):'';
export function validateOpportunities(value:unknown,papers:Paper[],chunks:Chunk[]):Opportunity[]{
 const items=obj(value).opportunities;if(!Array.isArray(items)||items.length>12)throw Error('布局分析格式錯誤');
 const out:Opportunity[]=[];
 for(const x of items){const o=obj(x);const title=str(o.title),observation=str(o.observation),proposal=str(o.proposal);const checks=Array.isArray(o.checks)?o.checks.map(str).filter(Boolean).slice(0,8):[];if(!title||!observation||!proposal||!checks.length)continue;
 const evidence:OpportunityEvidence[]=[];
 for(const ev of Array.isArray(o.evidence)?o.evidence:[]){const e=obj(ev);const c=chunks.find(c=>c.id===e.chunkId);const p=c&&papers.find(p=>p.id===c.paperId);const pos=c&&typeof e.quote==='string'?locateQuote(c.text,e.quote):null;if(c&&p&&pos&&!evidence.some(x=>x.chunkId===c.id&&x.quote===c.text.slice(pos.start,pos.end)))evidence.push({paperId:p.id,publication:publicationKey(p),chunkId:c.id,quote:c.text.slice(pos.start,pos.end)});}
 if(evidence.length)out.push({title,observation,proposal,checks,evidence:evidence.slice(0,8)});
 }
 if(!out.length&&items.length)throw Error('沒有通過原文引用驗證的布局機會');return out;
}
