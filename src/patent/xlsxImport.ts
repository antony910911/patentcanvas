// Read-only XLSX import. Never evaluates formulas or follows external relationships.
const dec=new TextDecoder();
const MAX_ENTRY=30_000_000,MAX_ARCHIVE=25_000_000;
function safeName(s:string){return !s.startsWith('/')&&!s.split('/').includes('..')&&!s.includes('\\');}
export async function unzipXlsx(buffer:ArrayBuffer):Promise<Map<string,string>>{
 if(buffer.byteLength>MAX_ARCHIVE)throw Error('XLSX 太大，請分批（25 MB）');
 const data=new Uint8Array(buffer),v=new DataView(buffer);let end=-1;
 for(let i=data.length-22;i>=Math.max(0,data.length-65557);i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===data.length){end=i;break;}
 if(end<0)throw Error('不是支援的 XLSX ZIP 檔案');
 const count=v.getUint16(end+10,true),cd=v.getUint32(end+16,true);if(count>5000||cd>end)throw Error('不支援此 ZIP 結構');
 const out=new Map<string,string>();let pos=cd,total=0;
 for(let i=0;i<count;i++){
  if(pos+46>end||v.getUint32(pos,true)!==0x02014b50)throw Error('XLSX 目錄損毀');
  const flags=v.getUint16(pos+8,true),method=v.getUint16(pos+10,true),size=v.getUint32(pos+20,true),plain=v.getUint32(pos+24,true),n=v.getUint16(pos+28,true),extra=v.getUint16(pos+30,true),comment=v.getUint16(pos+32,true),offset=v.getUint32(pos+42,true);
  if(pos+46+n+extra+comment>end)throw Error('XLSX 目錄損毀');
  const name=dec.decode(data.subarray(pos+46,pos+46+n));pos+=46+n+extra+comment;
  if(!safeName(name)||!(name.endsWith('.xml')||name.endsWith('.rels')))continue;
  if(flags&1)throw Error('不支援加密 XLSX');if(plain>MAX_ENTRY||total+plain>60_000_000)throw Error('XLSX 解壓縮資料過大');
  if(offset+30>cd||v.getUint32(offset,true)!==0x04034b50)throw Error('XLSX 檔案標頭損毀');
  const start=offset+30+v.getUint16(offset+26,true)+v.getUint16(offset+28,true);if(start+size>cd)throw Error('XLSX 檔案資料損毀');
  const bytes=data.slice(start,start+size);let result:Uint8Array;
  if(method===0)result=bytes;
  else if(method===8){
   if(typeof DecompressionStream==='undefined')throw Error('瀏覽器不支援 XLSX 解壓縮；請更新或改用 CSV');
   const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
   const reader=stream.getReader(),parts:Uint8Array[]=[];let length=0;
   try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>plain||length>MAX_ENTRY)throw Error('XLSX 解壓縮超出宣告長度');parts.push(value);}}finally{await reader.cancel().catch(()=>{});}
   result=new Uint8Array(length);let at=0;for(const p of parts){result.set(p,at);at+=p.length;}
  }else throw Error('不支援的 XLSX 壓縮格式');
  if(result.length!==plain)throw Error('XLSX 解壓縮長度錯誤');total+=plain;out.set(name,dec.decode(result));
 }
 return out;
}
function doc(text:string|undefined){if(!text)throw Error('XLSX 缺少必要 XML');if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('不支援 XML DTD');const d=new DOMParser().parseFromString(text,'application/xml');if(d.getElementsByTagName('parsererror').length)throw Error('XLSX XML 格式錯誤');return d;}
const els=(parent:Document|Element,name:string):Element[]=>Array.from(parent.getElementsByTagName('*')).filter(e=>(e.localName||e.tagName.split(':').pop()||'').toLowerCase()===name.toLowerCase()||e.tagName.split(':').pop()?.toLowerCase()===name.toLowerCase());
const texts=(e:Element)=>els(e,'t').map(x=>x.textContent??'').join('');
const col=(ref:string)=>{const m=/^([A-Z]+)[0-9]+$/.exec(ref);if(!m)return -1;return [...m[1]].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;};
const relationshipId=(e:Element)=>e.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')??e.getAttribute('r:id');
const relPath=(path:string)=>path.replace(/([^/]+)$/,'_rels/$1.rels');
function internalTarget(path:string,target:string):string {
 try {
  if(!target||/^[a-z][a-z0-9+.-]*:|^\/\/|\\/i.test(target))return '';
  const u=new URL(target,'https://xlsx.invalid/'+path);
  if(u.origin!=='https://xlsx.invalid'||u.search||u.hash)return '';
  const p=u.pathname.slice(1);return safeName(p)?p:'';
 }catch{return '';}
}
// DI PDF Copy 是帶 hlinkClick 的 DrawingML 圖片，而不是儲存格 hyperlink。
// 依 anchor 的零起始列/欄對應原始儲存格；只讀關聯網址，不下載圖片或外部內容。
function drawingLinks(files:Map<string,string>,ws:Document,path:string,rd:Document):Map<string,string>{
 const out=new Map<string,string>();
 for(const drawing of els(ws,'drawing')){
  const rel=els(rd,'Relationship').find(e=>e.getAttribute('Id')===relationshipId(drawing)&&e.getAttribute('TargetMode')!=='External');
  const dp=internalTarget(path,rel?.getAttribute('Target')??'');
  if(!dp||!files.has(dp)||!files.has(relPath(dp)))continue;
  const dr=doc(files.get(relPath(dp))),drawingDoc=doc(files.get(dp));
  for(const anchor of [...els(drawingDoc,'twoCellAnchor'),...els(drawingDoc,'oneCellAnchor')]){
   const from=els(anchor,'from')[0],click=els(anchor,'hlinkClick')[0];if(!from||!click)continue;
   const row=Number(els(from,'row')[0]?.textContent??NaN),col=Number(els(from,'col')[0]?.textContent??NaN);
   if(!Number.isInteger(row)||row<0||!Number.isInteger(col)||col<0||col>=256)continue;
   const hr=els(dr,'Relationship').find(e=>e.getAttribute('Id')===relationshipId(click)&&e.getAttribute('TargetMode')==='External'&&e.getAttribute('Type')?.endsWith('/hyperlink'));
   const url=httpUrl(hr?.getAttribute('Target'));
   if(url)out.set(row+':'+col,url);
  }
 }
 return out;
}
const normalize=(v:string)=>v.toLowerCase().replace(/[\s_\-／/()（）]+/g,'');
const dateHeaders=new Set(['publicationdate','applicationdate','prioritydate','prioritydateearliest','earliestprioritydate','公開日','申請日','優先權日','公告日']);
// 這些欄位的儲存格若帶有超連結（例如 Derwent Innovation 的 PDF Copy 欄只顯示「PDF」），改用連結網址
const linkHeader=(h:string)=>/pdf|link|url|連結/i.test(h);
const httpUrl=(u:string|null|undefined)=>u&&/^https?:\/\/[^\s"]+$/i.test(u.trim())?u.trim():'';
function excelDate(value:string,year1904:boolean){if(!/^\d+(?:\.\d+)?$/.test(value))return value;const n=Number(value);if(n<1||n>100000||(!year1904&&n===60))return value;const base=year1904?Date.UTC(1904,0,1):Date.UTC(1899,11,n<60?31:30);return new Date(base+Math.floor(n)*86400000).toISOString().slice(0,10);}
export function worksheetRows(files:Map<string,string>,wantedSheet=''):{sheet:string;rows:string[][]}{
 const wb=doc(files.get('xl/workbook.xml')),rels=doc(files.get('xl/_rels/workbook.xml.rels'));const sheets=els(wb,'sheet');
 const sheet=wantedSheet.trim()?sheets.find(s=>s.getAttribute('name')===wantedSheet.trim()):sheets[0];if(!sheet)throw Error('找不到工作表；可用工作表：'+sheets.map(s=>s.getAttribute('name')).join('、'));
 const rid=sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')??sheet.getAttribute('r:id');
 const rel=els(rels,'Relationship').find(e=>e.getAttribute('Id')===rid);const target=rel?.getAttribute('Target')??'';
 if(!target||rel?.getAttribute('TargetMode')==='External')throw Error('不支援外部工作表');
 const path=target.startsWith('/')?target.slice(1):'xl/'+target;if(!safeName(path))throw Error('不支援工作表路徑');
 const ws=doc(files.get(path));const ss=files.get('xl/sharedStrings.xml');const shared=ss?els(doc(ss),'si').map(texts):[];
 // 工作表超連結：<hyperlink ref="H2" r:id="rId3"/> → 工作表 rels 的外部網址；不讀取任何連結內容
 const links=new Map<string,string>();
 const relsPath=path.replace(/([^/]+)$/,'_rels/$1.rels');const wsRels=files.get(relsPath);
 if(wsRels){const rd=doc(wsRels);for(const h of els(ws,'hyperlink')){const id=h.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')??h.getAttribute('r:id');const t=els(rd,'Relationship').find(e=>e.getAttribute('Id')===id);const url=httpUrl(t?.getAttribute('Target'));const ref=h.getAttribute('ref')?.split(':')[0];if(url&&ref)links.set(ref,url);}}
 const imageLinks=wsRels?drawingLinks(files,ws,path,doc(wsRels)):new Map<string,string>();
 const rows:string[][]=[];const source=els(ws,'row');if(source.length>5001)throw Error('每次最多匯入 5000 筆，請分批');
 const hl:string[][]=[];
 const year1904=['1','true'].includes(els(wb,'workbookPr')[0]?.getAttribute('date1904')??'');
 for(const [ri,r] of source.entries()){
  const row:string[]=[];let next=0;
  const rowNumber=Number(r.getAttribute('r')??ri+1)-1;
  // 圖片可以覆蓋空白儲存格，先把超連結位置記下來。
  for(const [key,url] of imageLinks){const [y,x]=key.split(':').map(Number);if(y===rowNumber){row[x]='';(hl[rows.length]??=[])[x]=url;}}
  for(const cell of els(r,'c')){
   const idx=col(cell.getAttribute('r')??'');const j=idx<0?next:idx;next=j+1;if(j>=256)continue;
   const typ=cell.getAttribute('t'),value=els(cell,'v')[0]?.textContent??'';
   row[j]=typ==='s'?shared[Number(value)]??'':typ==='inlineStr'?texts(cell):typ==='e'?'':value;
   const formula=els(cell,'f')[0]?.textContent??'';const fUrl=httpUrl(/^\s*HYPERLINK\(\s*"([^"]+)"/i.exec(formula)?.[1]);
   const url=links.get(cell.getAttribute('r')??'')||fUrl;if(url)(hl[rows.length]??=[])[j]=url;
  }
  const dense=Array.from({length:row.length},(_,i)=>row[i]??'');
  if(dense.some(v=>v.trim()))rows.push(dense);
 }
 // 跳過說明列（DI 第一列是「Patent Export, 日期」），從含公開號欄名的那一列開始
 const start=Math.max(0,rows.slice(0,10).findIndex(r=>r.some(c=>/^(publication(number|no)?(original)?|公開號|公開編號|專利公開號|公告號|專利號)$/.test(normalize(c)))));
 if(start>0){rows.splice(0,start);hl.splice(0,start);}
 const header=rows[0]??[];
 // 一般欄位（例如公開號）的儲存格超連結：另外加一欄「欄名 Link」，不覆蓋原本的值
 const extra=header.map((h,j)=>!linkHeader(h??'')&&hl.some((x,ri)=>ri>0&&x?.[j])?j:-1).filter(j=>j>=0);
 for(const j of extra){const n=header.length;header[n]=header[j].trim()+' Link';rows.forEach((r,ri)=>{if(ri)r[n]=hl[ri]?.[j]??'';});}
 rows.forEach((r,ri)=>{if(!ri)return;for(let i=0;i<header.length;i++){if(dateHeaders.has(normalize(header[i])))r[i]=excelDate(r[i]??'',year1904);if(linkHeader(header[i]??'')&&hl[ri]?.[i]&&!httpUrl(r[i]))r[i]=hl[ri][i];}});
 return {sheet:sheet.getAttribute('name')??'',rows};
}
export async function readXlsxRows(buffer:ArrayBuffer,sheetName=''):Promise<{sheet:string;rows:string[][]}>{
 return worksheetRows(await unzipXlsx(buffer),sheetName);
}
export async function readXlsxAsCsv(buffer:ArrayBuffer,sheetName=''):Promise<{sheet:string;csv:string}>{
 const {sheet,rows}=await readXlsxRows(buffer,sheetName);
 return {sheet,csv:rows.map(row=>row.map(v=>'"'+v.replaceAll('"','""')+'"').join(',')).join('\r\n')};
}
