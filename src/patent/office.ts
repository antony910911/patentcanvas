// Minimal Office Open XML package writer. All report data stays in the browser.
// ZIP uses stored (uncompressed) entries for predictable interoperability.
const enc=new TextEncoder();
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc=(b:Uint8Array)=>{let c=0xffffffff;for(const x of b)c=(c>>>8)^CRC[(c^x)&255];return (c^0xffffffff)>>>0;};
export function zip(files:Record<string,string>):Uint8Array<ArrayBuffer>{
 const pieces:Uint8Array[]=[];const central:Uint8Array[]=[];let offset=0,cdLength=0;
 for(const [name,text] of Object.entries(files)){
 const n=enc.encode(name),b=enc.encode(text),sum=crc(b);const h=new Uint8Array(30+n.length);const v=new DataView(h.buffer);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(12,33,true);v.setUint32(14,sum,true);v.setUint32(18,b.length,true);v.setUint32(22,b.length,true);v.setUint16(26,n.length,true);h.set(n,30);pieces.push(h,b);
 const c=new Uint8Array(46+n.length);const w=new DataView(c.buffer);w.setUint32(0,0x02014b50,true);w.setUint16(4,20,true);w.setUint16(6,20,true);w.setUint16(8,0x800,true);w.setUint16(14,33,true);w.setUint32(16,sum,true);w.setUint32(20,b.length,true);w.setUint32(24,b.length,true);w.setUint16(28,n.length,true);w.setUint32(42,offset,true);c.set(n,46);central.push(c);cdLength+=c.length;offset+=h.length+b.length;
 }
 const end=new Uint8Array(22);const z=new DataView(end.buffer);z.setUint32(0,0x06054b50,true);z.setUint16(8,central.length,true);z.setUint16(10,central.length,true);z.setUint32(12,cdLength,true);z.setUint32(16,offset,true);
 const out=new Uint8Array(offset+cdLength+22);let at=0;for(const p of [...pieces,...central,end]){out.set(p,at);at+=p.length;}return out;
}
const decl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export const xml=(v:unknown)=>String(v??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&apos;");
const relNs='http://schemas.openxmlformats.org/package/2006/relationships';
const office='http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const ctNs='http://schemas.openxmlformats.org/package/2006/content-types';
const rels=(r:{id:string;type:string;target:string}[])=>decl+'<Relationships xmlns="'+relNs+'">'+r.map(x=>'<Relationship Id="'+x.id+'" Type="'+office+x.type+'" Target="'+x.target+'"/>').join('')+'</Relationships>';
const types=(r:Record<string,string>)=>decl+'<Types xmlns="'+ctNs+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+Object.entries(r).map(([path,type])=>'<Override PartName="/'+path+'" ContentType="'+type+'"/>').join('')+'</Types>';
const root=(target:string)=>rels([{id:'rId1',type:'officeDocument',target}]);
export interface Sheet {name:string;rows:(string|number)[][]}
const xns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const a1=(n:number)=>{let s='';for(let k=n+1;k>0;k=Math.floor((k-1)/26))s=String.fromCharCode(65+(k-1)%26)+s;return s;};
export function xlsx(sheets:Sheet[]){
 const files:Record<string,string>={'_rels/.rels':root('xl/workbook.xml')};const content:Record<string,string>={'xl/workbook.xml':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'};
 files['xl/workbook.xml']=decl+'<workbook xmlns="'+xns+'" xmlns:r="'+office.slice(0,-1)+'"><sheets>'+sheets.map((s,i)=>'<sheet name="'+xml(s.name.slice(0,31))+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>';
 files['xl/_rels/workbook.xml.rels']=rels(sheets.map((_,i)=>({id:'rId'+(i+1),type:'worksheet',target:'worksheets/sheet'+(i+1)+'.xml'})));
 sheets.forEach((s,i)=>{const path='xl/worksheets/sheet'+(i+1)+'.xml';content[path]='application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
 files[path]=decl+'<worksheet xmlns="'+xns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>'+s.rows.map((row,y)=>'<row r="'+(y+1)+'">'+row.map((v,x)=>{const ref=a1(x)+(y+1);return typeof v==='number'&&Number.isFinite(v)?'<c r="'+ref+'"><v>'+v+'</v></c>':'<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+xml(String(v).slice(0,32767))+'</t></is></c>';}).join('')+'</row>').join('')+'</sheetData></worksheet>';});
 files['[Content_Types].xml']=types(content);return zip(files);
}
const wns='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export interface ReportSection{title:string;lines:string[]}
const wp=(v:string,head=false)=>'<w:p><w:pPr><w:spacing w:after="140"/></w:pPr><w:r><w:rPr><w:rFonts w:eastAsia="Microsoft JhengHei" w:ascii="Calibri"/>'+(head?'<w:b/><w:color w:val="17334A"/><w:sz w:val="32"/>':'<w:sz w:val="22"/>')+'</w:rPr><w:t xml:space="preserve">'+xml(v)+'</w:t></w:r></w:p>';
export function docx(title:string,sections:ReportSection[]){
 return zip({'[Content_Types].xml':types({'word/document.xml':'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'}),'_rels/.rels':root('word/document.xml'),'word/document.xml':decl+'<w:document xmlns:w="'+wns+'"><w:body>'+wp(title,true)+sections.map(s=>wp(s.title,true)+s.lines.flatMap(l=>l.split(/\r?\n/)).map(l=>wp(l)).join('')).join('')+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000"/></w:sectPr></w:body></w:document>'});
}
const pns='http://schemas.openxmlformats.org/presentationml/2006/main',ans='http://schemas.openxmlformats.org/drawingml/2006/main',rns=office.slice(0,-1);
const group='<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const pRoot=(tag:string,inner:string)=>decl+'<p:'+tag+' xmlns:p="'+pns+'" xmlns:a="'+ans+'" xmlns:r="'+rns+'">'+inner+'</p:'+tag+'>';
const shape=(id:number,text:string,y:number,h:number,size:number,bold=false)=>'<p:sp><p:nvSpPr><p:cNvPr id="'+id+'" name="Text '+id+'"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="550000" y="'+y+'"/><a:ext cx="11000000" cy="'+h+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-TW" sz="'+size+'" b="'+(bold?1:0)+'"><a:solidFill><a:srgbClr val="'+(bold?'17334A':'263746')+'"/></a:solidFill><a:latin typeface="Calibri"/><a:ea typeface="Microsoft JhengHei"/></a:rPr><a:t>'+xml(text)+'</a:t></a:r><a:endParaRPr lang="zh-TW"/></a:p></p:txBody></p:sp>';
const theme=decl+'<a:theme xmlns:a="'+ans+'" name="Patent Canvas"><a:themeElements><a:clrScheme name="Patent Canvas">'+[['dk1','000000'],['lt1','FFFFFF'],['dk2','17334A'],['lt2','EAF0F4'],['accent1','2F7CF6'],['accent2','237D78'],['accent3','E0A21A'],['accent4','7A69A5'],['accent5','5B859E'],['accent6','B85C5C'],['hlink','0563C1'],['folHlink','954F72']].map(([k,v])=>'<a:'+k+'><a:srgbClr val="'+v+'"/></a:'+k+'>').join('')+'</a:clrScheme><a:fontScheme name="Default"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface="Microsoft JhengHei"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface="Microsoft JhengHei"/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Default"><a:fillStyleLst>'+Array(3).fill('<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>').join('')+'</a:fillStyleLst><a:lnStyleLst>'+Array(3).fill('<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>').join('')+'</a:lnStyleLst><a:effectStyleLst>'+Array(3).fill('<a:effectStyle><a:effectLst/></a:effectStyle>').join('')+'</a:effectStyleLst><a:bgFillStyleLst>'+Array(3).fill('<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>').join('')+'</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>';
const colorMap='<p:clrMap accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" bg1="lt1" bg2="lt2" folHlink="folHlink" hlink="hlink" tx1="dk1" tx2="dk2"/>';
const slideTree=(shapes:string)=>'<p:cSld><p:spTree>'+group+shapes+'</p:spTree></p:cSld>';
export function pptx(title:string,sections:ReportSection[]){
 const slides:ReportSection[]=[{title,lines:['Patent Canvas / 專利布局分析報告']}];
 for(const s of sections){const lines=s.lines.flatMap(l=>l.split(/\r?\n/)).flatMap(l=>{const a=Array.from(l);const chunks:string[]=[];for(let i=0;i<a.length;i+=85)chunks.push(a.slice(i,i+85).join(''));return chunks.length?chunks:[''];});for(let i=0;i<Math.max(lines.length,1);i+=6)slides.push({title:s.title+(i?'（續）':''),lines:lines.slice(i,i+6)});}
 const files:Record<string,string>={'_rels/.rels':root('ppt/presentation.xml'),'ppt/theme/theme1.xml':theme};const content:Record<string,string>={'ppt/presentation.xml':'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml','ppt/slideMasters/slideMaster1.xml':'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml','ppt/slideLayouts/slideLayout1.xml':'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml','ppt/theme/theme1.xml':'application/vnd.openxmlformats-officedocument.theme+xml'};
 files['ppt/presentation.xml']=pRoot('presentation','<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>'+slides.map((_,i)=>'<p:sldId id="'+(256+i)+'" r:id="rId'+(i+2)+'"/>').join('')+'</p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/>');
 files['ppt/_rels/presentation.xml.rels']=rels([{id:'rId1',type:'slideMaster',target:'slideMasters/slideMaster1.xml'},...slides.map((_,i)=>({id:'rId'+(i+2),type:'slide',target:'slides/slide'+(i+1)+'.xml'}))]);
 files['ppt/slideMasters/slideMaster1.xml']=pRoot('sldMaster',slideTree('')+colorMap+'<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles>');
 files['ppt/slideMasters/_rels/slideMaster1.xml.rels']=rels([{id:'rId1',type:'slideLayout',target:'../slideLayouts/slideLayout1.xml'},{id:'rId2',type:'theme',target:'../theme/theme1.xml'}]);
 files['ppt/slideLayouts/slideLayout1.xml']=pRoot('sldLayout',slideTree('')+'<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>');
 files['ppt/slideLayouts/_rels/slideLayout1.xml.rels']=rels([{id:'rId1',type:'slideMaster',target:'../slideMasters/slideMaster1.xml'}]);
 slides.forEach((s,i)=>{const n=i+1,path='ppt/slides/slide'+n+'.xml';content[path]='application/vnd.openxmlformats-officedocument.presentationml.slide+xml';files[path]=pRoot('sld',slideTree(shape(2,s.title.slice(0,100),350000,850000,3000,true)+s.lines.map((l,j)=>shape(j+3,l,1350000+j*820000,810000,1600)).join(''))+'<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>');files['ppt/slides/_rels/slide'+n+'.xml.rels']=rels([{id:'rId1',type:'slideLayout',target:'../slideLayouts/slideLayout1.xml'}]);});
 files['[Content_Types].xml']=types(content);return zip(files);
}
export function saveOffice(name:string,bytes:Uint8Array<ArrayBuffer>,mime:string){const u=URL.createObjectURL(new Blob([bytes],{type:mime}));const a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);}
export function printReport(title:string,sections:ReportSection[]){
 const w=window.open('','_blank');if(!w)throw Error('瀏覽器阻擋列印視窗，請允許彈出視窗');
 w.document.title=title;const style=w.document.createElement('style');style.textContent='body{font-family:system-ui,sans-serif;color:#1f1e1d;background:#faf9f5;margin:28px;line-height:1.6}h1,h2{font-family:Georgia,"Noto Serif TC","Songti TC",serif;font-weight:600}h1{font-size:24px}h2{font-size:18px;border-bottom:1px solid #cfc9b9;break-after:avoid}p{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0} @page{size:A4;margin:15mm} @media print{button{display:none}}';w.document.head.append(style);
 const h=w.document.createElement('h1');h.textContent=title;w.document.body.append(h);const b=w.document.createElement('button');b.textContent='列印／另存 PDF';b.onclick=()=>w.print();w.document.body.append(b);
 for(const s of sections){const h=w.document.createElement('h2');h.textContent=s.title;w.document.body.append(h);for(const l of s.lines){const p=w.document.createElement('p');p.textContent=l;w.document.body.append(p);}}
 w.focus();
}
