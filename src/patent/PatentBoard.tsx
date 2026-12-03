import { useEffect,useMemo,useState } from 'react';
import { ReactFlow,Background,BackgroundVariant,Controls,MiniMap,applyNodeChanges,applyEdgeChanges,addEdge,type Node,type Edge,type NodeChange,type EdgeChange,type Connection } from '@xyflow/react';
import type { Paper } from '../domain/types';
import { uid } from '../domain/types';
import {useLook,NOTE_COLORS,isDark} from '../look/look';
import { dimensions,dimensionNames,labels,publicationKey,reviewFor,type PatentWorkspaceState,type PatentBoardState } from './model';
type Props={papers:Paper[];state:PatentWorkspaceState;onSave:(b:PatentBoardState)=>Promise<void>;onOpen:(id:string)=>void;disabled:boolean};
export default function PatentBoard({papers,state,onSave,onOpen,disabled}:Props){
 const look=useLook();
 const pattern=look.boardPattern==='dots'?{variant:BackgroundVariant.Dots,gap:24,size:2}:look.boardPattern==='grid'?{variant:BackgroundVariant.Lines,gap:32,size:1}:look.boardPattern==='lines'?{variant:BackgroundVariant.Lines,gap:[100000,32] as [number,number],size:1}:null;
 const saved=state.board??{positions:{},edges:[],groups:{}};
 const [group,setGroup]=useState(''); const [selected,setSelected]=useState<string[]>([]);
 const [showAll,setShowAll]=useState(false);
 const visible=useMemo(()=>showAll?papers:papers.slice(0,100),[papers,showAll]);
 const nodeList=useMemo(()=>visible.map((p,i):Node=>{const key=saved.groups[p.id]||labels(p,state,'technology',true)[0]||p.id;const index=Array.from(key).reduce((a,c)=>(Math.imul(a,31)+c.charCodeAt(0))>>>0,0)%(NOTE_COLORS.length-1);const color=look.noteColor==='rainbow'?NOTE_COLORS[index].color:look.noteColor;return {id:p.id,position:saved.positions[p.id]??{x:(i%4)*280,y:Math.floor(i/4)*155},data:{label:<div style={{textAlign:'left'}}><small>{publicationKey(p)} {saved.groups[p.id]?' · '+saved.groups[p.id]:''}</small><strong style={{display:'block',fontSize:13,margin:'5px 0'}}>{(reviewFor(state,p.id).normalizedTitle||p.title).slice(0,100)}</strong><div>{dimensions.flatMap(d=>labels(p,state,d,false).slice(0,2).map(l=>dimensionNames[d]+': '+l)).slice(0,4).join(' · ')}</div></div>},className:'pc-patent-node',style:{width:245,minHeight:100,background:color,color:isDark(color)?'#fff':'#171a20',border:'1px solid rgba(255,255,255,.15)',borderRadius:12,padding:14},draggable:!disabled};}),[visible,state,disabled,look.noteColor]);
 const edgeList=saved.edges.filter(e=>visible.some(p=>p.id===e.source)&&visible.some(p=>p.id===e.target));
 const [nodes,setNodes]=useState<Node[]>(nodeList);
 const [edges,setEdges]=useState<Edge[]>(edgeList);
 useEffect(()=>setNodes(nodeList),[nodeList]);
 useEffect(()=>setEdges(edgeList),[state.board,visible]);
 const persist=(patch:Partial<PatentBoardState>)=>void onSave({...saved,...patch});
 const changeNodes=(changes:NodeChange[])=>setNodes(n=>applyNodeChanges(changes.filter(c=>c.type!=='remove'),n));
 const changeEdges=(changes:EdgeChange[])=>{setEdges(e=>applyEdgeChanges(changes,e));const removed=changes.filter(c=>c.type==='remove').map(c=>c.id);if(removed.length&&!disabled)persist({edges:saved.edges.filter(e=>!removed.includes(e.id))});};
 const connect=(c:Connection)=>{if(disabled||c.source===c.target)return;const e={id:uid(),source:c.source,target:c.target};setEdges(v=>addEdge(e,v));persist({edges:[...saved.edges.filter(x=>!(x.source===e.source&&x.target===e.target)),e]});};
 return <><p className="muted">拖曳卡片、從連接點拉線；雙擊開啟原文。框選卡片後可設定群組標籤，位置與連線隨專案儲存。預設最多顯示前 100 件。</p><div className="pc-formline"><input value={group} onChange={e=>setGroup(e.target.value)} placeholder="群組名稱"/><button className="btn" disabled={disabled||!selected.length} onClick={()=>{const groups={...saved.groups};for(const id of selected){if(group.trim())groups[id]=group.trim();else delete groups[id];}persist({groups});}}>套用群組（{selected.length}）</button><button className="btn" onClick={()=>setShowAll(v=>!v)}>{showAll?'只顯示前 100 件':'顯示全部'}</button><button className="btn" disabled={disabled} onClick={()=>{if(window.confirm('重設卡片位置？保留連線與群組。'))persist({positions:{}});}}>重設位置</button></div><div className="pc-board" style={{height:570,border:'1px solid var(--border)',borderRadius:12,marginTop:12,background:look.boardColor}}><ReactFlow nodes={nodes} edges={edges} onNodesChange={changeNodes} onEdgesChange={changeEdges} onConnect={connect} onNodeDoubleClick={(_,n)=>onOpen(n.id)} onNodeDragStop={(_,n,dragged)=>{const positions={...saved.positions};for(const item of dragged.length?dragged:[n])positions[item.id]=item.position;persist({positions});}} onSelectionChange={({nodes:n})=>setSelected(n.map(x=>x.id))} nodesConnectable={!disabled} nodesDraggable={!disabled} edgesReconnectable={false} colorMode={isDark(look.boardColor)?'dark':'light'} fitView>{pattern&&<Background {...pattern} color="var(--board-ink)"/>}<Controls/><MiniMap pannable zoomable position="top-right" bgColor="var(--board)" nodeColor={n=>String(n.style?.background??'#2b5fae')}/></ReactFlow></div></>;
}
