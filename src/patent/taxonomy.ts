import type {Taxon} from './model';
import {validateTaxonomy} from './model';
export function mergeTaxa(nodes:Taxon[],source:string,target:string):Taxon[]{
 const a=nodes.find(n=>n.id===source),b=nodes.find(n=>n.id===target);if(!a||!b||a.id===b.id||a.dimension!==b.dimension)throw Error('請選擇兩個同維度的不同分類');
 let p:Taxon|undefined=b;while(p){if(p.id===a.id)throw Error('不能合併父節點至其子節點，請先調整層級');p=nodes.find(n=>n.id===p?.parentId);}
 return validateTaxonomy({nodes:nodes.filter(n=>n.id!==a.id).map(n=>n.parentId===a.id?{...n,parentId:b.id}:n)});
}
export function splitTaxon(nodes:Taxon[],id:string,children:{id:string;name:string}[]):Taxon[]{
 const root=nodes.find(n=>n.id===id);if(!root||children.length<2)throw Error('至少輸入兩個子分類');
 return validateTaxonomy({nodes:[...nodes,...children.map(c=>({id:c.id,name:c.name,dimension:root.dimension,parentId:id}))]});
}
