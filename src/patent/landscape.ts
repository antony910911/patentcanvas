import {UMAP} from 'umap-js';
import {HDBSCAN} from 'hdbscan-ts';
import type {Paper,Chunk} from '../domain/types';
import {familyKey,publicationKey} from './model';
import {ensureChunkEmbeddings,EMBED_MODEL} from '../evidence/embeddings';
import {sha256Hex,tokenize} from '../sources/text';
import {getAISettings} from '../ai/settings';
export type LandscapeMethod='gemini'|'ollama'|'tfidf';
export interface LandscapePoint{paperId:string;family:string;publication:string;x:number;y:number;cluster:number;title:string}
export interface LandscapeSnapshot{at:string;poolVersion:number;method:LandscapeMethod;model:string;points:LandscapePoint[];scope:number;neighbors:number;minClusterSize:number;seed:number}
export interface LandscapeInput{paper:Paper;text:string}
export function representativeInputs(papers:Paper[],chunks:Chunk[]):LandscapeInput[]{
 const m=new Map<string,LandscapeInput>();
 for(const p of papers){const cs=chunks.filter(c=>c.paperId===p.id&&c.section==='claims').slice(0,2).map(c=>c.text);const text=[p.title,p.abstract,...cs].filter(Boolean).join('\n');if(!p.abstract&&!cs.length)continue;const key=familyKey(p);if(!m.has(key)||text.length>m.get(key)!.text.length)m.set(key,{paper:p,text});}
 return [...m.values()];
}
const normalize=(v:number[])=>{const n=Math.hypot(...v);if(!n||!Number.isFinite(n))throw Error('向量為空或含無效數字');return v.map(x=>x/n);};
export function tfidf(texts:string[]):number[][]{
 const counts=texts.map(t=>{const m=new Map<string,number>();for(const x of tokenize(t.toLowerCase())){m.set(x,(m.get(x)??0)+1);}return m;});
 const df=new Map<string,number>();for(const m of counts)for(const k of m.keys())df.set(k,(df.get(k)??0)+1);
 const vocab=[...df].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,1500).map(([x])=>x);
 if(!vocab.length)throw Error('無足夠詞彙');
 return counts.map(m=>normalize(vocab.map(k=>{const n=m.get(k)??0;return n?(1+Math.log(n))*(Math.log((texts.length+1)/((df.get(k)??0)+1))+1):0;})));
}
export async function vectorsFor(inputs:LandscapeInput[],method:LandscapeMethod,ollamaModel:string,onProgress:(s:string)=>void):Promise<{vectors:number[][];model:string}>{
 const texts=inputs.map(i=>i.text.slice(0,2000));
 if(method==='tfidf')return {vectors:tfidf(texts),model:'TF-IDF (local, lexical)'};
 if(method==='gemini'){
  if(!getAISettings().gemini.apiKey.trim())throw Error('請先設定 Gemini 金鑰');
  const synthetic:Chunk[]=await Promise.all(texts.map(async(text,i)=>({id:'pc-landscape-'+inputs[i].paper.id,paperId:inputs[i].paper.id,text,ordinal:0,section:'abstract' as const,page:null,xmlParagraphId:null,textHash:await sha256Hex(text)})));
  const result=await ensureChunkEmbeddings(synthetic,()=>1,synthetic.length);
  if(result.missing||result.error)throw Error(result.error??'部分語意向量未取得，請重試');
  return {vectors:synthetic.map(c=>Array.from(result.vectors.get(c.id)!)),model:EMBED_MODEL};
 }
 const base=getAISettings().ollama.baseUrl.trim().replace(/\/+$/,'');
 if(!base||!ollamaModel.trim())throw Error('請設定 Ollama 服務網址與 embedding 模型（例如 nomic-embed-text）');
 const out:number[][]=[];
 for(let i=0;i<texts.length;i+=16){onProgress('Ollama 向量 '+i+' / '+texts.length);const res=await fetch(base+'/api/embed',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:ollamaModel,input:texts.slice(i,i+16)}),signal:AbortSignal.timeout(120000)});if(!res.ok)throw Error('Ollama embedding '+res.status+'；確認模型已安裝及 CORS 設定');const j=await res.json() as {embeddings?:number[][]};if(j.embeddings?.length!==Math.min(16,texts.length-i))throw Error('Ollama 向量筆數錯誤');out.push(...j.embeddings);}
 return {vectors:out.map(normalize),model:ollamaModel};
}
export function seeded(seed:number){let n=seed>>>0;return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};}
export async function calculateLandscape(inputs:LandscapeInput[],vectors:number[][],neighbors:number,minClusterSize:number,seed=42):Promise<LandscapePoint[]>{
 if(inputs.length<5||vectors.length!==inputs.length)throw Error('至少需要五個有文字的代表家族');
 const n=inputs.length,d=vectors[0]?.length??0;
 if(!d||vectors.some(v=>v.length!==d||v.some(x=>!Number.isFinite(x))))throw Error('向量維度不一致');
 const vec=vectors.map(normalize);
 const k=Math.max(2,Math.min(n-1,Math.floor(neighbors))),min=Math.max(2,Math.min(n-1,Math.floor(minClusterSize)));
 // HDBSCAN on original normalized vectors; UMAP 2D is visualization only.
 const cluster=new HDBSCAN({minClusterSize:min,minSamples:Math.min(min,5)}).fit(vec);
 const umap=new UMAP({nComponents:2,nNeighbors:k,minDist:.15,random:seeded(seed),nEpochs:200});
 const coords=await umap.fitAsync(vec);
 if(coords.length!==n||cluster.length!==n||coords.some(p=>p.length!==2||p.some(v=>!Number.isFinite(v))))throw Error('地景計算未取得有效結果');
 return inputs.map(({paper},i)=>({paperId:paper.id,family:familyKey(paper),publication:publicationKey(paper),title:paper.title,x:coords[i][0],y:coords[i][1],cluster:cluster[i]}));
}
