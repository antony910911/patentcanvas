import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { db } from '../db/db';
import { addToPool, poolChunks, updateProject, upsertSourceResults } from '../db/repo';
import type { Project, Paper, SearchFilters, Chunk } from '../domain/types';
import { uid } from '../domain/types';
import { getActiveProvider } from '../ai/registry';
import { validateKeywords } from '../ai/validate';
import { runAI } from '../services/ai';
import { runSearch } from '../services/searchService';
import { fetchFullTextForPaper } from '../services/fulltextService';
import { epoSource, espacenetUrl } from '../sources/epo';
import { download, useToast } from '../components/ui';
import { dimensions, dimensionNames, axisNames, emptyWorkspace, reviewFor, publicationKey, familyKey, reviseTaxonomy, validateTaxonomy, validateTags, matrix, labels, csv } from './model';
import type { Axis, Dimension, Taxon, PatentWorkspaceState, PatentReview } from './model';
import { parsePatentCsv } from './importCsv';
import { getFamily,getLegal,getCitations,getCitationDocument,addDescription } from './epoExtended';
import type { PatentReference } from './epoExtended';
import PatentBoard from './PatentBoard';
import {validateOpportunities} from './strategy';
import {createQuestion} from '../db/repo';
import {docx,pptx,xlsx,saveOffice,printReport} from './office';
import {reportData} from './reportData';
import Landscape from './Landscape';
import {screenSources,validateScreen,type ScreenStage} from './screen';
import {mergeTaxa,splitTaxon} from './taxonomy';
import {readXlsxAsCsv} from './xlsxImport';
import {claimHint} from './claims';
import './workspace.css';
import {Fishbone,Trends,InsightPanel} from './DecisionPanels';

const tabs=['分析流程','專利池','分類字典','技術白板','魚骨圖','矩陣分析','競爭者與趨勢','專利地景','布局策略','報告輸出'] as const;
type Tab=typeof tabs[number];
const relevanceNames={pending:'待審',included:'納入',excluded:'排除'};
const stageNames={title:'標題初審',abstract:'摘要複審',claims:'請求項細審'};
const patentSource={...epoSource,search:(q:Parameters<typeof epoSource.search>[0])=>epoSource.search({...q,preserveDocuments:true})};
const axes=Object.keys(axisNames) as Axis[];
const md=(s:string)=>s.replace(/[\r\n]+/g,' ').replaceAll('|','\\|');

export default function PatentWorkspace({project,onSettings,onResearch,onCanvas,initialTab,embedded,tab:controlled,onNavigate}:{project:Project;onSettings:()=>void;onResearch:()=>void;onCanvas?:()=>void;initialTab?:string;embedded?:boolean;tab?:string;onNavigate?:(t:string)=>void}){
  const toast=useToast();
  const provider=getActiveProvider();
  const s=project.patentWorkspace??emptyWorkspace();
  const data=useLiveQuery(()=>poolChunks(project.id,project.currentPoolVersion),[project.id,project.currentPoolVersion]);
  const runs=useLiveQuery(()=>db.searchRuns.where('projectId').equals(project.id).toArray(),[project.id])??[];
  const papers=(data?.papers??[]).filter(p=>!!p.patent);
  const included=papers.filter(p=>reviewFor(s,p.id).relevance==='included');
  const [ownTab,setOwnTab]=useState<Tab>(tabs.includes(initialTab as Tab)?initialTab as Tab:'分析流程');
  // 嵌入專利首頁時，分頁由外層控制（白板與準備步驟在外層）
  const tab:Tab=embedded&&tabs.includes(controlled as Tab)?controlled as Tab:ownTab;
  const setTab=(t:Tab)=>embedded&&onNavigate?onNavigate(t==='技術白板'?'board':t):setOwnTab(t);
  const [topic,setTopic]=useState(project.topic||project.name);
  const [query,setQuery]=useState('');
  const [rawCql,setRawCql]=useState(false);
  const [screenStage,setScreenStage]=useState<ScreenStage>('title');
  const [screenFilter,setScreenFilter]=useState<'all'|'included'|'excluded'|'uncertain'>('all');
  const [scopeNotes,setScopeNotes]=useState(project.aim??'');
  const [mergeFrom,setMergeFrom]=useState('');const [mergeTo,setMergeTo]=useState('');const [splitNames,setSplitNames]=useState('');
  const [limit,setLimit]=useState(100);
  const [yearFrom,setYearFrom]=useState('');
  const [yearTo,setYearTo]=useState('');
  const [busy,setBusy]=useState('');
  const [importSource,setImportSource]=useState('');
  const [sheetName,setSheetName]=useState('');
  const [filter,setFilter]=useState('');
  const [relevance,setRelevance]=useState<'all'|PatentReview['relevance']>('all');
  const [selected,setSelected]=useState<string|null>(null);
  const [row,setRow]=useState<Axis>('technology');
  const [col,setCol]=useState<Axis>('effect');
  const [unit,setUnit]=useState<'family'|'document'>('family');
  const [confirmed,setConfirmed]=useState(true);
  const [cell,setCell]=useState<{title:string;ids:string[]}|null>(null);
  const [newName,setNewName]=useState('');
  const [newDim,setNewDim]=useState<Dimension>('technology');
  const [parent,setParent]=useState('');
  const [newTaxonEdit,setNewTaxonEdit]=useState<string|null>(null);
  const [compare,setCompare]=useState<string[]>([]);
  const [legalStatus,setLegalStatus]=useState('');
  const [legalSource,setLegalSource]=useState('');
  const selectedPaper=papers.find(p=>p.id===selected);
  const current=selectedPaper?reviewFor(s,selectedPaper.id):null;
  useEffect(()=>{setLegalStatus(current?.legal?.status??'');setLegalSource(current?.legal?.source??'');},[selected,current?.legal?.status,current?.legal?.source]);
  const chunks=(id:string)=>data?.chunks.filter(c=>c.paperId===id)??[];
  const filtered=papers.filter(p=>{
    const r=reviewFor(s,p.id);
    return (screenFilter==='all'||r.screening?.[screenStage]?.decision===screenFilter)&&(relevance==='all'||r.relevance===relevance)&&(!filter||[publicationKey(p),p.title,r.normalizedTitle,p.abstract,...(p.patent?.applicants??[])].join(' ').toLowerCase().includes(filter.toLowerCase()));
  });
  const stats=matrix(included,s,row,col,unit,confirmed);
  const show=(title:string,list:Paper[])=>{setCell({title,ids:list.map(p=>p.id)});};
  const save=async(fn:(v:PatentWorkspaceState)=>PatentWorkspaceState)=>{
    await db.transaction('rw',db.projects,async()=>{
      const latest=await db.projects.get(project.id);if(!latest)throw Error('專案不存在');
      await db.projects.update(project.id,{patentWorkspace:fn(latest.patentWorkspace??emptyWorkspace()),updatedAt:Date.now()});
    });
  };
  const patchReview=(id:string,patch:Partial<PatentReview>)=>save(v=>({...v,reviews:{...v.reviews,[id]:{...reviewFor(v,id),...patch}}}));
  const doTask=async(label:string,fn:()=>Promise<void>)=>{
    if(busy)return;
    setBusy(label);
    try{await fn();}catch(e){toast((e as Error).message,true);}finally{setBusy('');}
  };
  const suggest=()=>doTask('產生檢索式',async()=>{
    const r=await runAI(provider,project.id,{task:'patent_keywords',input:{topic},validate:validateKeywords});
    setQuery(r.data.booleanQuery);setRawCql(false);await updateProject(project.id,{topic});toast('請人工確認布林檢索式後執行');
  });
  const search=()=>doTask('EPO 檢索中',async()=>{
    if(!query.trim())throw Error('請輸入英文布林檢索式');
    const from=yearFrom?Number(yearFrom):null,to=yearTo?Number(yearTo):null;
    if((from!==null&&(!Number.isInteger(from)||from<1800))||(to!==null&&(!Number.isInteger(to)||to<1800))||(from!==null&&to!==null&&from>to))throw Error('年份範圍錯誤');
    const filters:SearchFilters={yearFrom:from,yearTo:to,studyTypes:[],include:'',exclude:'',...(rawCql?{patentCql:query.trim()+(from||to?' and pd within "'+(from??1900)+' '+(to??new Date().getFullYear())+'"':'')}: {})};
    await updateProject(project.id,{topic,aim:scopeNotes});
    const result=await runSearch(patentSource,project.id,topic,{booleanQuery:query,concepts:[],synonyms:[],mesh:[]},filters,Math.max(1,Math.min(2000,Math.floor(limit)||100)));
    await addToPool(project.id,result.paperIds);
    toast('本次取得 '+result.paperIds.length+' 筆公開文件；EPO 命中 '+(result.totals.epo??'未知')+' 筆，家族成員可能不完整');
  });
  const importCsv=(file:File)=>doTask('匯入專利清單',async()=>{
    const workbook=file.name.toLowerCase().endsWith('.xlsx')?await readXlsxAsCsv(await file.arrayBuffer(),sheetName):null;
    const records=parsePatentCsv(workbook?.csv??await file.text(),importSource);
    const ids=await upsertSourceResults(records.map(x=>x.result));
    await addToPool(project.id,ids);
    await save(v=>{
      const reviews={...v.reviews};
      records.forEach((r,i)=>{if(r.reviewedTitle){const old=reviewFor(v,ids[i]);if(!old.normalizedTitle)reviews[ids[i]]={...old,normalizedTitle:r.reviewedTitle};}});
      return {...v,reviews};
    });
    toast('已匯入 '+records.length+' 筆資料，依公開號合併；未提供的家族與法律狀態不推測');
  });
  const runScreen=()=>doTask('AI 逐輪審閱建議',async()=>{
    if(provider.isMock)throw Error('請選擇真實 AI 或轉交模式');
    const targets=filtered.filter(p=>!reviewFor(s,p.id).screening?.[screenStage]&&(screenStage==='title'||reviewFor(s,p.id).relevance==='included')&&(screenStage!=='claims'||chunks(p.id).some(c=>c.section==='claims'))&&(screenStage!=='abstract'||chunks(p.id).some(c=>c.section==='abstract'))).slice(0,30);
    if(!targets.length)throw Error('沒有符合目前篩選且尚未完成此階段 AI 建議的文件；摘要／細審只處理已納入且有原文的文件');
    for(let i=0;i<targets.length;i+=5){
      const inputs=targets.slice(i,i+5).map(p=>screenSources(p,chunks(p.id),screenStage));
      setBusy('AI 審閱 '+(i+1)+' / '+targets.length);
      const result=await runAI(provider,project.id,{task:'patent_screen',input:{topic,scope:scopeNotes,documents:inputs},validate:v=>validateScreen(v,inputs)});
      await save(v=>{const reviews={...v.reviews};for(const item of result.data){const old=reviewFor(v,item.paperId);reviews[item.paperId]={...old,screening:{...old.screening,[screenStage]:{...item.suggestion,at:new Date().toISOString(),model:result.model}}};}return {...v,reviews};});
    }
    toast('已建立審閱建議；未自動納入或排除');
  });
  const acceptScreen=(targets:Paper[],decision:'included'|'excluded')=>doTask('確認審閱建議',async()=>{
    const selected=targets.filter(p=>{const x=reviewFor(s,p.id).screening?.[screenStage];return x?.decision===decision&&!x.accepted;});
    if(!selected.length)throw Error('沒有待確認的 '+decision+' 建議');
    if(!window.confirm('確認 '+selected.length+' 筆 '+(decision==='included'?'納入':'排除')+' 建議？可逐筆調整。'))return;
    await save(v=>{const reviews={...v.reviews};for(const p of selected){const r=reviewFor(v,p.id),x=r.screening?.[screenStage];if(!x||x.decision!==decision||x.accepted)continue;reviews[p.id]={...r,relevance:decision,stage:screenStage,screening:{...r.screening,[screenStage]:{...x,accepted:true}}};}return {...v,reviews};});
  });
  const propose=()=>doTask('建立分類字典',async()=>{
    if(!papers.length)throw Error('請先建立專利池');
    const sample=(included.length?included:papers).slice(0,30);
    const result=await runAI(provider,project.id,{task:'patent_taxonomy',input:{topic,patents:sample.map(p=>({publication:publicationKey(p),title:p.title,abstract:p.abstract.slice(0,1500),ipc:p.patent?.ipc??[],claims:chunks(p.id).filter(c=>c.section==='claims').slice(0,2).map(c=>c.text.slice(0,1200))}))},validate:validateTaxonomy});
    await save(v=>reviseTaxonomy(v,result.data));toast('分類草案已建立，確認後才會批次分類');
  });
  const editTaxonomy=async(nodes:Taxon[])=>{await save(v=>reviseTaxonomy(v,nodes));};
  const addNode=async()=>{
    if(!newName.trim())return;
    if(s.taxonomy.nodes.some(n=>n.dimension===newDim&&n.name===newName.trim()))return toast('同維度名稱已存在',true);
    await editTaxonomy([...s.taxonomy.nodes,{id:uid(),dimension:newDim,name:newName.trim(),parentId:parent||null}]);
    setNewName('');
  };
  const classify=(targets:Paper[])=>doTask('批次分類中',async()=>{
    if(!s.taxonomy.approved)throw Error('請先核准分類字典');
    if(provider.isMock)throw Error('請使用真實 AI 或轉交模式');
    if(!targets.length)throw Error('沒有待分類專利；先納入相關專利');
    const taxonomy=s.taxonomy;
    let done=0;
    for(const p of targets){
      setBusy('分類 '+(done+1)+' / '+targets.length);
      const cs=await db.chunks.where('paperId').equals(p.id).toArray();
      if(!cs.length){done++;continue;}
      const chosen=cs.filter(c=>c.section==='claims'||c.section==='abstract'||c.section==='other').slice(0,35);
      const passages=chosen.map(c=>({chunkId:c.id,section:c.section,text:c.text.slice(0,4000)}));
      const result=await runAI(provider,project.id,{task:'patent_classify',input:{topic,publication:publicationKey(p),title:p.title,taxonomy:taxonomy.nodes,passages},validate:(v)=>validateTags(v,taxonomy,chosen.map(c=>({...c,text:c.text.slice(0,4000)})))});
      await save(v=>{
        if(v.taxonomy.version!==taxonomy.version||!v.taxonomy.approved)throw Error('分類字典已變更，停止批次分類');
        const old=reviewFor(v,p.id),keep=old.classificationVersion===taxonomy.version?old.tags.filter(t=>t.source==='manual'||t.confirmed):[];
        return {...v,reviews:{...v.reviews,[p.id]:{...old,classificationVersion:taxonomy.version,tags:[...keep,...result.data.filter(t=>!keep.some(k=>k.taxonId===t.taxonId))]}}};
      });
      done++;
    }
    toast('已處理 '+done+' 筆；AI 建議仍需人工確認');
  });
  const manualTag=async(p:Paper,taxonId:string)=>{
    if(!s.taxonomy.approved)return toast('請先核准分類字典',true);
    await save(v=>{
      const r=reviewFor(v,p.id);
      const tags=r.classificationVersion===v.taxonomy.version?r.tags:[];
      const old=tags.find(t=>t.taxonId===taxonId);
      const next=old?(old.confirmed?tags.filter(t=>t.taxonId!==taxonId):tags.map(t=>t.taxonId===taxonId?{...t,confirmed:true}:t)):[...tags,{taxonId,chunkId:null,quote:'',confirmed:true,source:'manual' as const}];
      return {...v,reviews:{...v.reviews,[p.id]:{...r,classificationVersion:v.taxonomy.version,tags:next}}};
    });
  };
  const claims=(p:Paper)=>doTask('取得請求項',async()=>{const r=await fetchFullTextForPaper(p.id);toast(r.note);});
  const expandFamily=(p:Paper)=>doTask('擴充 INPADOC 家族',async()=>{
    const result=await getFamily(p.patent!);
    const ids=await upsertSourceResults(result.docs);
    await addToPool(project.id,ids);
    await patchReview(p.id,{familySnapshot:result.snapshot});
    toast('取得 '+result.snapshot.members.length+' 個公開文件參照；新增文件仍須審閱，DOCDB 簡單家族不與 INPADOC 擴展家族混算');
  });
  const legalEvents=(p:Paper)=>doTask('取得法律事件',async()=>{const result=await getLegal(p.patent!);await patchReview(p.id,{legalEvents:result});toast('取得 '+result.events.length+' 筆事件；不等同當前權利狀態');});
  const citations=(p:Paper)=>doTask('取得引證',async()=>{const refs=await getCitations(p.patent!);await patchReview(p.id,{citations:{checkedAt:new Date().toISOString(),refs}});toast('取得 '+refs.length+' 筆專利引證');});
  const importCitation=(r:PatentReference)=>doTask('匯入引證文件',async()=>{const d=await getCitationDocument(r);await addToPool(project.id,await upsertSourceResults([d]));toast('引證文件已加入專利池');});
  const description=(p:Paper)=>doTask('取得說明書',async()=>{const result=await addDescription(p.id,p.patent!);toast(result.available?'取得 '+result.available+' 段，新增 '+result.added+' 段':'來源未提供可解析的說明書');});
  const strategy=()=>doTask('AI 布局策略分析',async()=>{
    if(!s.taxonomy.approved||!included.length)throw Error('先完成專利納入與分類字典核准');
    if(provider.isMock)throw Error('請選擇真實 AI 或轉交模式');
    const m=matrix(included,s,'technology','effect','family',true);
    const sample=[...included].sort((a,b)=>Number(reviewFor(s,b.id).starred)-Number(reviewFor(s,a.id).starred)).slice(0,25);
    const cs=sample.flatMap(p=>chunks(p.id).filter(c=>c.section==='claims'||c.section==='abstract'||c.section==='other').slice(0,5)).map(c=>({...c,text:c.text.slice(0,1500)}));
    if(!cs.length)throw Error('缺少可供分析的原文');
    const r=await runAI(provider,project.id,{task:'patent_strategy',input:{topic,taxonomyVersion:s.taxonomy.version,scope:{included:included.length,sample:sample.length,unit:'DOCDB family; unknown as separate documents'},matrix:{rows:m.rows,cols:m.cols,counts:m.rows.map(a=>m.cols.map(b=>m.count(a,b)))},passages:cs.map(c=>({chunkId:c.id,publication:publicationKey(sample.find(p=>p.id===c.paperId)!),section:c.section,text:c.text}))},validate:v=>validateOpportunities(v,sample,cs)});
    await save(v=>({...v,strategy:{at:new Date().toISOString(),taxonomyVersion:s.taxonomy.version,poolVersion:project.currentPoolVersion,provider:r.provider,model:r.model,opportunities:r.data,sampleIds:sample.map(p=>p.id)}}));
    toast('布局假說已建立，須人工確認');
  });
  const renderRows=(list:Paper[])=> <div className="pc-table-wrap"><table className="pc-table"><thead><tr><th>關鍵</th><th>公開號／原始標題</th><th>申請人</th><th>審閱階段</th><th>相關性</th><th>AI 審閱建議</th><th>分類</th></tr></thead><tbody>{list.map(p=>{
    const r=reviewFor(s,p.id);return <tr key={p.id} className={selected===p.id?'pc-selected':''}><td><button className="btn ghost" disabled={!!busy} onClick={()=>void patchReview(p.id,{starred:!r.starred})}>{r.starred?'★':'☆'}</button></td><td><button className="linklike" onClick={()=>{setSelected(p.id);setLegalStatus(r.legal?.status??'');setLegalSource(r.legal?.source??'');}}>{publicationKey(p)}</button><div>{r.normalizedTitle||p.title}</div><small>{p.patent?.pubDate||'日期未知'} · {p.patent?.familyId?'家族 '+p.patent.familyId:'家族未知'}{p.patent?.pdfUrl&&<> · <a href={p.patent.pdfUrl} target="_blank" rel="noreferrer">📄 PDF</a></>}</small></td><td>{p.patent?.applicants.join('、')||'未知'}</td><td><select value={r.stage} disabled={!!busy} onChange={e=>void patchReview(p.id,{stage:e.target.value as PatentReview['stage']})}>{Object.entries(stageNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></td><td><select value={r.relevance} disabled={!!busy} onChange={e=>void patchReview(p.id,{relevance:e.target.value as PatentReview['relevance']})}>{Object.entries(relevanceNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></td><td>{r.screening?.[screenStage]?<><strong>{r.screening[screenStage]?.decision==='uncertain'?'待確認':r.screening[screenStage]?.decision==='included'?'建議納入':'建議排除'}</strong><div style={{maxWidth:220}}>{r.screening[screenStage]?.reason}</div>{r.screening[screenStage]?.accepted&&<small>已確認</small>}</>:<span className="muted">尚未分析</span>}</td><td>{r.classificationVersion===s.taxonomy.version?r.tags.filter(t=>t.confirmed).length+' 確認 / '+r.tags.length+' 建議':'未分類／待更新'}</td></tr>;
  })}</tbody></table>{!list.length&&<p className="muted">沒有符合條件的專利。</p>}</div>;
  const nodePapers=(n:Taxon)=>included.filter(p=>labels(p,s,n.dimension,confirmed).includes(n.name));
  const renderTree=(nodes:Taxon[],parentId:string|null,depth=0):React.ReactNode=>nodes.filter(n=>n.parentId===parentId).map(n=><div key={n.id} style={{marginLeft:depth?14:0}} className="pc-tree-node"><button className="linklike" onClick={()=>show(n.name,nodePapers(n))}>{n.name} · {new Set(nodePapers(n).map(unit==='family'?familyKey:publicationKey)).size}</button> {tab==='分類字典'&&<><button className="btn ghost" disabled={!!busy} onClick={()=>{setNewTaxonEdit(n.id);setNewName(n.name);setNewDim(n.dimension);setParent(n.parentId??'');}}>編輯</button><button className="btn ghost" disabled={!!busy} onClick={()=>{if(window.confirm('移除此節點？子節點移到上一層；舊分類將保留在歷史版本。'))void editTaxonomy(s.taxonomy.nodes.filter(x=>x.id!==n.id).map(x=>x.parentId===n.id?{...x,parentId:n.parentId}:x));}}>移除</button></>}{renderTree(nodes,n.id,depth+1)}</div>);
  const exportRows=()=>download('patent-pool.csv',csv([['Publication','Family ID','Title','Reviewed title','Applicant','Country','Publication date','Application date','Priority date','IPC','CPC','Review','Stage','Legal status','Legal source','Legal checked date','Taxonomy version','Confirmed labels','Evidence','Note'],...papers.map(p=>{const r=reviewFor(s,p.id);return [publicationKey(p),p.patent?.familyId??'',p.title,r.normalizedTitle??'',p.patent?.applicants.join('; ')??'',p.patent?.country??'',p.patent?.pubDate??'',p.patent?.applicationDate??'',p.patent?.priorityDate??'',p.patent?.ipc?.join('; ')??'',p.patent?.cpc?.join('; ')??'',relevanceNames[r.relevance],stageNames[r.stage],r.legal?.status??'未查核',r.legal?.source??'',r.legal?.checkedAt??'',r.classificationVersion??'',r.tags.filter(t=>t.confirmed).map(t=>s.taxonomy.nodes.find(n=>n.id===t.taxonId)?.name??t.taxonId).join('; '),r.tags.filter(t=>t.confirmed).map(t=>t.quote).join('; '),r.note];})]),'text/csv;charset=utf-8');
  const exportMatrix=()=>download('patent-matrix.csv',csv([[axisNames[row]+' × '+axisNames[col]+' ('+unit+')',...stats.cols],...stats.rows.map(r=>[r,...stats.cols.map(c=>stats.count(r,c))])]),'text/csv;charset=utf-8');
  const report=()=>download('patent-landscape.md',['# '+project.name,'','分析主題：'+topic,'','專利池 '+papers.length+' 份文件；納入 '+included.length+' 份文件；已知來源家族加未知家族單份暫計 '+new Set(included.map(familyKey)).size+'。','分類字典 v'+s.taxonomy.version+'；'+(s.taxonomy.approved?'已核准':'未核准')+'；'+(confirmed?'僅人工確認標籤':'包含 AI 待確認標籤'),'','## 檢索策略',...runs.filter(r=>r.source==='epo').map(r=>'- '+new Date(r.ranAt).toISOString()+'：'+r.booleanQuery+'；'+r.resultPaperIds.length+' 筆；年份 '+(r.filters.yearFrom??'不限')+'–'+(r.filters.yearTo??'不限')),'','## '+axisNames[row]+' × '+axisNames[col],'統計單位：'+unit,'| '+['分類',...stats.cols.map(md)].join(' | ')+' |','| '+Array(stats.cols.length+1).fill('---').join(' | ')+' |',...stats.rows.map(r=>'| '+[md(r),...stats.cols.map(c=>stats.count(r,c))].join(' | ')+' |'),'','## 關鍵專利',...included.filter(p=>reviewFor(s,p.id).starred).map(p=>'- ['+publicationKey(p)+']('+espacenetUrl(p.patent!)+') '+p.title+'；'+reviewFor(s,p.id).note),'','## 分類字典',...s.taxonomy.nodes.map(n=>'- '+dimensionNames[n.dimension]+'：'+n.name),'','## 限制','搜尋僅涵蓋取得的公開文件，家族擴充依 EPO 回傳，仍可能不完整；未知家族按公開文件暫計，CSV 家族與 EPO 家族分開識別。多標籤可跨多格，不可相加當總量。標題、摘要及請求項中的聲稱不等於實驗證明。法律狀態須回官方登記簿查核，低密度不等於可專利性或不侵權。近期申請可能未公開。'].join('\n'),'text/markdown;charset=utf-8');
  const officeReport=(kind:'docx'|'pptx'|'xlsx'|'pdf')=>doTask('生成報告',async()=>{const r=reportData({...project,topic},s,papers,runs,row,col,unit,confirmed);if(kind==='pdf'){printReport(project.name,r.sections);return;}const data=kind==='xlsx'?xlsx(r.sheets):kind==='docx'?docx(project.name,r.sections):pptx(project.name,r.sections);const mime=kind==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':kind==='docx'?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/vnd.openxmlformats-officedocument.presentationml.presentation';saveOffice('patent-landscape.'+kind,data,mime);});
  const insight=(focus:string,extra?:{rows:string[];cols:string[];counts:number[][];row:string;col:string})=><InsightPanel project={project} state={s} papers={included} chunks={(data?.chunks??[]).filter(c=>included.some(p=>p.id===c.paperId))} unit={unit} confirmed={confirmed} provider={provider} focus={focus} extra={extra} onOpen={setSelected} onSave={snapshot=>save(v=>({...v,insights:{...v.insights,[focus]:snapshot}}))}/>;
  const selectedChunks=selectedPaper?chunks(selectedPaper.id):[];
  const validTags=current?.classificationVersion===s.taxonomy.version?current.tags:[];
  return <div className={'pc-workspace'+(embedded?' embedded':'')}>
    {!embedded&&<><header className="pc-header"><div><div className="pc-kicker">PATENT CANVAS / 專利布局分析</div><h1>{project.name}</h1><p className="muted">{topic} · EPO / CSV 公開文件 · 人工審閱與證據追溯</p></div><div className="pc-header-actions">{onCanvas&&<button className="btn primary" onClick={onCanvas}>← 回到專利白板</button>}<button className="btn" onClick={onResearch}>進入 RC 研究白板</button><button className="btn" onClick={onSettings}>AI／EPO 設定</button></div></header>
    <div className="pc-kpis">{[['公開文件',papers.length],['家族（暫計）',new Set(papers.map(familyKey)).size],['納入',included.length],['待初審',papers.filter(p=>reviewFor(s,p.id).relevance==='pending').length],['分類字典','v'+s.taxonomy.version+' / '+s.taxonomy.nodes.length]].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>
    <nav className="pc-tabs" aria-label="專利工作區">{tabs.map((t,i)=><button key={t} aria-current={tab===t?'page':undefined} className={tab===t?'active':''} onClick={()=>{setTab(t);setCell(null);}}><span className="pc-nav-index">{String(i+1).padStart(2,'0')}</span>{t}</button>)}</nav></>}
    <div className="pc-info">分析以納入專利為準；未知家族按文件暫計。DOCDB 家族統計不混入 INPADOC 擴展家族；低密度不是可申請或不侵權的法律判斷。{busy&&<strong role="status">　{busy}</strong>}</div>
    {tab==='分析流程'&&<section className="pc-panel"><h2>專利分析 Agent / 進度與人工核准</h2><label>分析範圍／核心技術、場域、競爭者及排除條件<textarea value={scopeNotes} onChange={e=>setScopeNotes(e.target.value)} rows={4}/></label><button className="btn" onClick={()=>void updateProject(project.id,{topic,aim:scopeNotes})}>保存分析範圍</button><div className="pc-cards pc-flow-cards">{([{title:'01 定義範圍與檢索',detail:papers.length+' 文件',t:'專利池'},{title:'02 標題／摘要／請求項審閱',detail:included.length+' 納入',t:'專利池'},{title:'03 建立與核准分類字典',detail:s.taxonomy.approved?'已核准':'需核准',t:'分類字典'},{title:'04 批次特徵分類及原文查核',detail:included.filter(p=>reviewFor(s,p.id).classificationVersion===s.taxonomy.version).length+' 筆已分類',t:'分類字典'},{title:'05 程式統計與可視化',detail:'矩陣、魚骨圖及管理分析',t:'矩陣分析'},{title:'06 語意地景',detail:s.landscape?s.landscape.points.length+' 家族':'未執行',t:'專利地景'},{title:'07 AI 布局策略',detail:s.strategy?s.strategy.opportunities.length+' 假說':'未執行',t:'布局策略'},{title:'08 報告生成',detail:'Office、CSV、Markdown、PDF 列印',t:'報告輸出'}] as {title:string;detail:string;t:Tab}[]).map(x=><article key={x.title}><h3>{x.title}</h3><p>{x.detail}</p><button className="btn" onClick={()=>setTab(x.t)}>進入步驟</button></article>)}</div><p className="muted">各階段可重複、可修改。AI 不會自動核准分類或排除文件；確認後再繼續，避免大量誤分類。</p></section>}
    {tab==='專利池'&&<>{!embedded&&<><section className="pc-panel"><h2>01 / 定義範圍與檢索</h2><label>研究標的<input value={topic} onChange={e=>setTopic(e.target.value)} disabled={!!busy}/></label><label><input type="checkbox" checked={rawCql} onChange={e=>setRawCql(e.target.checked)}/> 直接輸入 EPO CQL（支援 ic、cpc、pa、pn、ct 等欄位）</label><label>{rawCql?'EPO CQL':'英文布林檢索式'}<textarea rows={3} value={query} onChange={e=>setQuery(e.target.value)} placeholder={'("anaerobic digestion" OR biogas) AND ("activated carbon" OR biochar)'} disabled={!!busy}/></label><div className="pc-formline"><label>公開年起<input type="number" value={yearFrom} onChange={e=>setYearFrom(e.target.value)} placeholder="不限"/></label><label>公開年迄<input type="number" value={yearTo} onChange={e=>setYearTo(e.target.value)} placeholder="不限"/></label><label>最多文件<input type="number" min={1} max={2000} value={limit} onChange={e=>setLimit(Number(e.target.value))}/></label><button className="btn" disabled={!!busy||!topic.trim()} onClick={()=>void suggest()}>AI 產生檢索式</button><button className="btn primary" disabled={!!busy||!query.trim()} onClick={()=>void search()}>搜尋 EPO 並加入專利池</button></div><p className="muted">使用 RC 的 EPO OPS 轉送服務；請先設定個人金鑰。最多取回 2,000 筆，需分段檢索與查核覆蓋率。</p><details><summary>檢索紀錄（{runs.filter(r=>r.source==='epo').length}）</summary>{runs.filter(r=>r.source==='epo').map(r=><p key={r.id}>{new Date(r.ranAt).toLocaleString()} · {r.booleanQuery} · {r.resultPaperIds.length} 筆</p>)}</details></section>
      <section className="pc-panel"><h2>匯入外部專利清單</h2><p className="muted">匯入合法取得的 Excel XLSX、UTF-8 CSV 或 TSV；XLSX 預設讀取第一張工作表，可指定名稱。支援公開號、標題、整理標題、申請人、摘要、家族、公開日及 IPC/CPC；不自動取得 DWPI 授權內容。每列一件公開文件。</p><div className="pc-formline"><label>資料來源<input value={importSource} onChange={e=>setImportSource(e.target.value)} placeholder="例如：自行匯出的 DWPI"/></label><label>工作表名稱（XLSX 選填）<input value={sheetName} onChange={e=>setSheetName(e.target.value)} placeholder="預設第一張"/></label><label>XLSX／CSV／TSV 檔案<input type="file" accept=".xlsx,.csv,.tsv,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={!!busy||!importSource.trim()} onChange={e=>{const f=e.target.files?.[0];if(f)void importCsv(f);e.target.value='';}}/></label><button className="btn" onClick={()=>download('patent-import-template.csv',csv([['Publication','Title','DWPI Title','Applicant','Abstract','Family ID','Publication date','Application date','Priority date','IPC','CPC']]),'text/csv;charset=utf-8')}>下載空白範本</button></div></section></>}<section className="pc-panel"><h2>{embedded?'專利清單 / 逐筆審閱':'02 / 專利池逐輪審閱'}</h2><p className="muted">這裡是資料稽核與逐件複審：搜尋公開號、核對原文、更新相關性、確認法律狀態、比較請求項。拖拉分類在白板進行；清單不必重新匯入。</p><div className="pc-formline"><input value={filter} onChange={e=>setFilter(e.target.value)} placeholder="搜尋標題、公開號、申請人"/><select value={relevance} onChange={e=>setRelevance(e.target.value as typeof relevance)}><option value="all">所有相關性</option>{Object.entries(relevanceNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select><button className="btn" onClick={exportRows}>匯出 CSV</button></div><div className="pc-formline"><select value={screenStage} disabled={!!busy} onChange={e=>setScreenStage(e.target.value as ScreenStage)}>{Object.entries(stageNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select><select value={screenFilter} onChange={e=>setScreenFilter(e.target.value as typeof screenFilter)}><option value="all">所有 AI 建議</option><option value="included">建議納入</option><option value="excluded">建議排除</option><option value="uncertain">待確認</option></select><button className="btn" disabled={!!busy} onClick={()=>void runScreen()}>AI 下一批（30 筆）</button><button className="btn" disabled={!!busy} onClick={()=>void acceptScreen(filtered,'included')}>確認篩選內納入建議</button><button className="btn" disabled={!!busy} onClick={()=>void acceptScreen(filtered,'excluded')}>確認篩選內排除建議</button></div>{renderRows(filtered)}</section></>}
    {tab==='分類字典'&&<section className="pc-panel"><h2>03 / 分類字典 v{s.taxonomy.version}</h2><p className="muted">分類字典是白板、魚骨及矩陣共用的標準詞彙。先建草案、核准、批次分類，再針對未分類新增缺少的分支；同義項可合併、過廣項可拆分。此頁編輯會建立新版本，舊標籤需重新審閱；若只新增分支可在白板新增以保留原標籤。</p><div className="pc-formline"><button className="btn" disabled={!!busy||!papers.length} onClick={()=>void propose()}>AI 建立分類草案</button><button className="btn primary" disabled={!!busy||!s.taxonomy.nodes.length||s.taxonomy.approved} onClick={()=>void save(v=>({...v,taxonomy:{...v.taxonomy,approved:true}}))}>{s.taxonomy.approved?'已核准':'核准目前分類'}</button><button className="btn" disabled={!!busy||!s.taxonomy.approved} onClick={()=>void classify(included.filter(p=>reviewFor(s,p.id).classificationVersion!==s.taxonomy.version).slice(0,20))}>批次分類下一批（最多 20 筆）</button></div><div className="pc-formline"><select value={newDim} onChange={e=>{setNewDim(e.target.value as Dimension);setParent('');}} disabled={!!busy||!!newTaxonEdit}>{dimensions.map(d=><option key={d} value={d}>{dimensionNames[d]}</option>)}</select><input value={newName} onChange={e=>setNewName(e.target.value)} placeholder="分類名稱"/><select value={parent} onChange={e=>setParent(e.target.value)} disabled={!!newTaxonEdit}><option value="">根節點</option>{s.taxonomy.nodes.filter(n=>n.dimension===newDim).map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select><button className="btn" disabled={!!busy||!newName.trim()} onClick={()=>void(newTaxonEdit?(async()=>{if(s.taxonomy.nodes.some(n=>n.id!==newTaxonEdit&&n.dimension===newDim&&n.name===newName.trim()))return toast('分類名稱重複',true);await editTaxonomy(s.taxonomy.nodes.map(n=>n.id===newTaxonEdit?{...n,name:newName.trim()}:n));setNewTaxonEdit(null);setNewName('');})():addNode())}>{newTaxonEdit?'儲存名稱':'新增節點'}</button>{newTaxonEdit&&<button className="btn" onClick={()=>{setNewTaxonEdit(null);setNewName('');}}>取消</button>}</div><div className="pc-dim-grid">{dimensions.map(d=><article key={d}><h3>{dimensionNames[d]}</h3>{renderTree(s.taxonomy.nodes.filter(n=>n.dimension===d),null)}</article>)}</div><div className="pc-formline" style={{marginTop:12}}><label>來源分類<select value={mergeFrom} onChange={e=>{setMergeFrom(e.target.value);setMergeTo('');}}><option value="">選擇分類</option>{s.taxonomy.nodes.map(n=><option key={n.id} value={n.id}>{dimensionNames[n.dimension]}／{n.name}</option>)}</select></label><label>合併至<select value={mergeTo} onChange={e=>setMergeTo(e.target.value)}><option value="">選擇目標</option>{s.taxonomy.nodes.filter(n=>n.id!==mergeFrom&&n.dimension===s.taxonomy.nodes.find(x=>x.id===mergeFrom)?.dimension).map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select></label><button className="btn" disabled={!!busy||!mergeFrom||!mergeTo} onClick={()=>void doTask('合併分類',async()=>{await editTaxonomy(mergeTaxa(s.taxonomy.nodes,mergeFrom,mergeTo));setMergeFrom('');setMergeTo('');})}>合併</button><label>拆分來源分類（新增子節點）<input value={splitNames} onChange={e=>setSplitNames(e.target.value)} placeholder="子分類 A, 子分類 B"/></label><button className="btn" disabled={!!busy||!mergeFrom||!splitNames.trim()} onClick={()=>void doTask('拆分分類',async()=>{const names=splitNames.split(/[,，;；]+/).map(x=>x.trim()).filter(Boolean);await editTaxonomy(splitTaxon(s.taxonomy.nodes,mergeFrom,names.map(name=>({id:uid(),name}))));setSplitNames('');})}>拆分</button></div><details><summary>分類歷史（{s.history.length} 個版本）</summary>{s.history.map(v=><p key={v.version}>v{v.version} · {v.nodes.length} 節點 · {new Date(v.at).toLocaleString()}</p>)}</details></section>}
    {tab==='技術白板'&&<section className="pc-panel"><h2>04 / 專利技術特徵白板</h2><div className="pc-formline"><button className="btn" onClick={onResearch}>開啟 RC 研究問題白板</button><button className="btn" disabled={!!busy||!s.taxonomy.approved} onClick={()=>void classify(included.filter(p=>reviewFor(s,p.id).classificationVersion!==s.taxonomy.version).slice(0,20))}>AI 分類下一批</button></div><PatentBoard papers={included} state={s} onSave={board=>save(v=>({...v,board}))} onOpen={setSelected} disabled={!!busy}/></section>}
    {tab==='魚骨圖'&&<section className="pc-panel"><h2>分類魚骨／領域技術全貌</h2><div className="pc-formline"><label>統計單位<select value={unit} onChange={e=>setUnit(e.target.value as typeof unit)}><option value="family">家族暫計</option><option value="document">公開文件</option></select></label><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>僅確認標籤</label></div><Fishbone papers={included} state={s} unit={unit} confirmed={confirmed} onShow={show}/>{insight('魚骨與分類')}</section>}
    {tab==='矩陣分析'&&<section className="pc-panel"><h2>技術交叉矩陣／布局密度</h2><div className="pc-formline">{([['technology','effect','技術 × 功效'],['technology','application','技術 × 應用'],['applicant','technology','競爭者 × 技術'],['country','technology','國別 × 技術'],['priorityYear','technology','年度 × 技術']] as [Axis,Axis,string][]).map(([a,b,label])=><button className="btn small" key={label} onClick={()=>{setRow(a);setCol(b);setCell(null);}}>{label}</button>)}</div><p>高密度是目前樣本集中處，不等於紅海；低密度是待調查方向，不等於藍海。點擊格子查原始專利。</p><div className="pc-formline"><label>列<select value={row} onChange={e=>{setRow(e.target.value as Axis);setCell(null);}}>{axes.map(a=><option key={a} value={a}>{axisNames[a]}</option>)}</select></label><label>欄<select value={col} onChange={e=>{setCol(e.target.value as Axis);setCell(null);}}>{axes.map(a=><option key={a} value={a}>{axisNames[a]}</option>)}</select></label><label>統計單位<select value={unit} onChange={e=>setUnit(e.target.value as typeof unit)}><option value="family">專利家族（暫計）</option><option value="document">公開文件</option></select></label><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> 僅人工確認標籤</label><button className="btn" onClick={exportMatrix}>匯出矩陣 CSV</button></div><div className="pc-table-wrap"><table className="pc-table pc-matrix"><thead><tr><th>{axisNames[row]} ＼ {axisNames[col]}</th>{stats.cols.map(c=><th key={c}>{c}</th>)}</tr></thead><tbody>{stats.rows.map(r=><tr key={r}><th>{r}</th>{stats.cols.map(c=>{const count=stats.count(r,c);return <td key={c}><button className="pc-cell" style={{background:count?'rgba(47,124,246,'+Math.min(.85,.12+Math.log2(count+1)/10)+')':'transparent'}} onClick={()=>show(r+' × '+c,stats.docs(r,c))}>{count}</button></td>;})}</tr>)}</tbody></table></div>{(!stats.rows.length||!stats.cols.length)&&<p className="muted">先建立並核准分類字典、納入相關專利並確認分類。</p>}{insight('矩陣分析',{rows:stats.rows,cols:stats.cols,counts:stats.rows.map(r=>stats.cols.map(c=>stats.count(r,c))),row:axisNames[row],col:axisNames[col]})}</section>}
    {tab==='競爭者與趨勢'&&<section className="pc-panel"><h2>競爭情報與技術趨勢</h2><p className="muted">以已納入樣本為基礎，辨識可能競爭者與研發方向；不等同全產業普查。</p><label>統計單位<select value={unit} onChange={e=>setUnit(e.target.value as typeof unit)}><option value="family">家族暫計</option><option value="document">公開文件</option></select></label><Trends papers={included} state={s} unit={unit} confirmed={confirmed} onShow={show}/>{insight('競爭者與趨勢')}</section>}
    {tab==='專利地景'&&<section className="pc-panel"><h2>專利地景圖 / UMAP + HDBSCAN</h2><Landscape papers={included} chunks={data?.chunks??[]} poolVersion={project.currentPoolVersion} snapshot={s.landscape} onSave={landscape=>save(v=>({...v,landscape}))} onOpen={setSelected}/>{insight('專利地景')}</section>}
    {tab==='布局策略'&&<section className="pc-panel"><h2>布局決策／研發方向與迴避假說</h2><p>先填自身技術輪廓，再綜合競爭者、技術趨勢、密度與原文，提出可查核的布局策略。設計迴避須核對目標國有效獨立請求項及其全部必要要件。</p><button className="btn" onClick={()=>setTab('技術白板')}>返回白板設定自身技術輪廓</button>{insight('整體布局策略：紅海藍海、競爭者、技術差異及迴避假說')}<p>以下只是目前樣本中技術 × 功效的低密度組合，不能判斷新穎性、進步性或侵權。</p><div className="pc-cards">{(()=>{if(!included.length||!s.taxonomy.approved||!included.some(p=>labels(p,s,'technology',true).length&&labels(p,s,'effect',true).length))return <p className="muted">需先取得並確認足夠的技術與功效分類。</p>;const m=matrix(included,s,'technology','effect','family',true);return m.rows.flatMap(r=>m.cols.map(c=>({r,c,n:m.count(r,c)}))).sort((a,b)=>a.n-b.n).slice(0,12).map(x=><article key={x.r+'-'+x.c}><small>待調查機會 · {x.n} 家族（暫計）</small><h3>{x.r} × {x.c}</h3><p>確認同義詞、IPC/CPC、引證及檢索完整度；檢閱請求項與法律狀態；驗證技術差異和產業需求。</p><button className="btn" onClick={()=>show(x.r+' × '+x.c,m.docs(x.r,x.c))}>查看相關證據</button></article>);})()}</div><h3>AI 布局策略 Agent</h3><button className="btn primary" disabled={!!busy||!included.length||!s.taxonomy.approved} onClick={()=>void strategy()}>生成證據導向布局假說</button>{s.strategy&&<><p className="muted">{s.strategy.at.slice(0,10)} · {s.strategy.model} · 分類 v{s.strategy.taxonomyVersion} · 樣本 {s.strategy.sampleIds.length} 筆{(s.strategy.taxonomyVersion!==s.taxonomy.version||s.strategy.poolVersion!==project.currentPoolVersion)?' · 資料版本已變更，請重新分析':''}。以下非法律意見。</p><div className="pc-cards">{s.strategy.opportunities.map((o,i)=><article key={i}><h3>{o.title}</h3><strong>觀察</strong><p>{o.observation}</p><strong>待驗證假說</strong><p>{o.proposal}</p><ul>{o.checks.map((c,j)=><li key={j}>{c}</li>)}</ul>{o.evidence.map((e,j)=><p key={j}><button className="linklike" onClick={()=>setSelected(e.paperId)}>{e.publication}</button> · {e.quote}</p>)}<button className="btn" disabled={!!busy} onClick={()=>void doTask('轉入研究白板',async()=>{await createQuestion(project.id,o.title+'：'+o.proposal,80+(i%3)*280,80+Math.floor(i/3)*180);toast('已新增待驗證研究問題');})}>轉入 RC 研究假說</button></article>)}</div></>}{s.strategy&&<button className="btn" onClick={()=>download('projectdeck-task-handoff.json',JSON.stringify({format:'patent-canvas-task-handoff-v1',project:{id:project.id,name:project.name},generatedAt:new Date().toISOString(),tasks:s.strategy!.opportunities.map(o=>({title:o.title,description:o.proposal,checklist:o.checks,evidence:o.evidence,status:'todo',labels:['專利布局','待驗證']}))},null,2),'application/json')}>匯出研發任務交接 JSON（ProjectDeck 串接預留）</button>}<h3>關鍵專利</h3>{renderRows(included.filter(p=>reviewFor(s,p.id).starred))}<h3>請求項對照</h3><p className="muted">從專利詳情加入最多兩件比較；不自動推斷權利範圍。</p><div className="pc-dim-grid">{compare.map(id=>{const p=papers.find(p=>p.id===id);return p?<article key={id}><button className="btn ghost" onClick={()=>setCompare(v=>v.filter(x=>x!==id))}>移除</button><h3>{publicationKey(p)}</h3>{chunks(id).filter(c=>c.section==='claims').map((c,i)=>{const hint=claimHint(c.text,i+1);return <div key={c.id} style={{borderBottom:'1px solid var(--border)',padding:'8px 0'}}><strong>Claim {hint.number} · {hint.kind}</strong>{hint.depends.length>0&&<small> · 依附線索：{hint.depends.join(', ')}</small>}<p>{c.text}</p></div>;})}{!chunks(id).some(c=>c.section==='claims')&&<p>尚無請求項資料</p>}</article>:null;})}</div></section>}
    {tab==='報告輸出'&&<section className="pc-panel"><h2>09 / 報告與資料匯出</h2><p>匯出實際專利池、分類、審閱紀錄與選定矩陣。CSV 可使用 Excel 開啟；Markdown 可供後續編輯與報告撰寫。完整 JSON 備份使用上方選單。</p><div className="pc-formline"><button className="btn primary" onClick={report}>下載專利分析 Markdown</button><button className="btn" onClick={exportRows}>專利池 CSV</button><button className="btn" onClick={exportMatrix}>矩陣 CSV</button></div><div className="pc-formline" style={{marginTop:12}}>{(['xlsx','docx','pptx','pdf'] as const).map(k=><button key={k} className="btn primary" disabled={!!busy} onClick={()=>void officeReport(k)}>{k==='pdf'?'列印／另存 PDF':'下載 '+k.toUpperCase()}</button>)}</div><p className="muted">Office 檔案在本機產生、可編輯；PDF 透過瀏覽器列印另存，不上傳資料。報告包含實際統計、分類證據（Excel）、關鍵專利與策略快照。</p></section>}
    {cell&&<section className="pc-panel pc-drill"><div className="pc-formline"><h2>{cell.title} · {cell.ids.length} 文件</h2><button className="btn" onClick={()=>setCell(null)}>關閉清單</button></div>{renderRows(papers.filter(p=>cell.ids.includes(p.id)))}</section>}
    {selectedPaper&&current&&<div className="pc-detail-backdrop" onClick={()=>setSelected(null)}><aside className="pc-detail" onClick={e=>e.stopPropagation()}><div className="pc-formline"><strong>{publicationKey(selectedPaper)}</strong><button className="btn" onClick={()=>setSelected(null)}>關閉</button></div><h2>{selectedPaper.title}</h2>{selectedPaper.patent?.pdfUrl&&<><a href={selectedPaper.patent.pdfUrl} target="_blank" rel="noreferrer">📄 PDF 全文 ↗</a>　</>}{selectedPaper.patent?.sourceUrl&&<><a href={selectedPaper.patent.sourceUrl} target="_blank" rel="noreferrer">Derwent Innovation ↗</a>　</>}<a href={espacenetUrl(selectedPaper.patent!)} target="_blank" rel="noreferrer">Espacenet 原始專利 ↗</a><p>{selectedPaper.patent?.applicants.join('、')||'申請人未知'} · {selectedPaper.patent?.pubDate??'公開日未知'} · 家族 {selectedPaper.patent?.familyId??'未知'}</p><p>來源：{selectedPaper.patent?.importSource??'EPO OPS'}；IPC：{selectedPaper.patent?.ipc?.join('、')||'未取得'}；CPC：{selectedPaper.patent?.cpc?.join('、')||'未取得'}</p><label>人工／DWPI 整理標題（僅自行取得合法內容）<input key={selectedPaper.id+'title'} defaultValue={current.normalizedTitle??''} onBlur={e=>void patchReview(selectedPaper.id,{normalizedTitle:e.target.value})} disabled={!!busy}/></label><label>人工審閱備註<textarea key={selectedPaper.id+'note'} defaultValue={current.note} onBlur={e=>void patchReview(selectedPaper.id,{note:e.target.value})} rows={3} disabled={!!busy}/></label><div className="pc-formline"><button className="btn" disabled={!!busy} onClick={()=>void claims(selectedPaper)}>取得 EPO 請求項</button><button className="btn" disabled={!!busy||!s.taxonomy.approved} onClick={()=>void classify([selectedPaper])}>AI 分類此專利</button><button className="btn" onClick={()=>{setCompare(v=>[...v.filter(x=>x!==selectedPaper.id),selectedPaper.id].slice(-2));toast('已加入請求項比較');}}>加入比較</button></div><h3>EPO 家族、引證與說明書</h3><div className="pc-formline"><button className="btn" disabled={!!busy} onClick={()=>void expandFamily(selectedPaper)}>擴充 INPADOC 家族</button><button className="btn" disabled={!!busy} onClick={()=>void citations(selectedPaper)}>取得引證</button><button className="btn" disabled={!!busy} onClick={()=>void description(selectedPaper)}>取得說明書</button></div>{current.familySnapshot&&<details><summary>INPADOC 擴展家族 · {current.familySnapshot.members.length} 個公開文件參照 · {current.familySnapshot.checkedAt.slice(0,10)}</summary><p className="muted">不代表完整或同一 DOCDB 簡單家族。新增成員為待審。</p>{current.familySnapshot.members.map(r=><p key={r.country+r.number+r.kind}>{r.country}{r.number}{r.kind}　{r.date}</p>)}</details>}{current.citations&&<details><summary>向後專利引證 · {current.citations.refs.length} 筆 · {current.citations.checkedAt.slice(0,10)}</summary>{current.citations.refs.map(r=><div className="pc-formline" key={r.country+r.number+r.kind}><span>{r.country}{r.number}{r.kind}　{r.category}</span><button className="btn" disabled={!!busy||!r.kind} onClick={()=>void importCitation(r)}>加入專利池</button></div>)}</details>}<h3>法律事件與官方狀態</h3><button className="btn" disabled={!!busy} onClick={()=>void legalEvents(selectedPaper)}>取得 EPO 法律事件</button>{current.legalEvents&&<details open><summary>查詢日期 {current.legalEvents.checkedAt.slice(0,10)} · {current.legalEvents.events.length} 筆</summary><p className="muted">事件並非當前有效權利結論，須回各國登記簿查核。</p>{current.legalEvents.events.map((e,i)=><details key={i}><summary>{e.date} {e.country} {e.code} {e.description.slice(0,140)}</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(e.raw,null,2)}</pre></details>)}</details>}<h3>法律狀態（手動查核，不從種類碼推測）</h3><p className="muted">已記錄：{current.legal?.status??'未查核'} {current.legal?.checkedAt??''} {current.legal?.source??''}</p><label>官方查核結果<input value={legalStatus} onChange={e=>setLegalStatus(e.target.value)} placeholder="例如：已核准／失效（以官方為準）"/></label><label>官方登記簿連結或查核出處<input value={legalSource} onChange={e=>setLegalSource(e.target.value)} /></label><button className="btn" disabled={!!busy||!legalStatus.trim()||!legalSource.trim()} onClick={()=>void patchReview(selectedPaper.id,{legal:{status:legalStatus.trim(),source:legalSource.trim(),checkedAt:new Date().toISOString().slice(0,10)}})}>儲存查核結果</button><h3>原文段落</h3>{selectedChunks.map((c:Chunk)=><details key={c.id} open={c.section==='abstract'}><summary>{c.section==='claims'?'請求項 '+(c.xmlParagraphId??''):c.section}</summary><p className="pc-source-text">{c.text}</p></details>)}{!selectedChunks.length&&<p>尚無原文</p>}<h3>AI 審閱建議／整理標題</h3>{Object.entries(current.screening??{}).map(([stage,x])=><details key={stage}><summary>{stageNames[stage as ScreenStage]} · {x.decision} · {x.model}</summary><p>{x.reason}</p><p>AI 整理標題（非 DWPI）：{x.suggestedTitle}</p>{x.evidence.map((e,i)=><p key={i}>{e.sourceId}：{e.quote}</p>)}{x.suggestedTitle&&<button className="btn" disabled={!!busy} onClick={()=>void patchReview(selectedPaper.id,{normalizedTitle:x.suggestedTitle})}>採用 AI 整理標題</button>}</details>)}<h3>分類與證據</h3><p className="muted">AI 引文已逐字比對；人工仍須判斷語意支持。手動新增標籤沒有原文引用，需自行查證。</p>{dimensions.map(d=><div className="pc-detail-group" key={d}><strong>{dimensionNames[d]}</strong>{s.taxonomy.nodes.filter(n=>n.dimension===d).map(n=>{const t=validTags.find(t=>t.taxonId===n.id);return <div key={n.id} className="pc-tagrow"><button className={'btn '+(t?.confirmed?'primary':'')} disabled={!!busy} onClick={()=>void manualTag(selectedPaper,n.id)}>{t?.confirmed?'✓ ':t?'待確認 · ':'＋ '}{n.name}</button>{t?.quote&&<p className="pc-source-text">{t.quote} <small>（{selectedChunks.find(c=>c.id===t.chunkId)?.xmlParagraphId??t.chunkId}）</small></p>}</div>;})}</div>)}</aside></div>}
  </div>;
}
