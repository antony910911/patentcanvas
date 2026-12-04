import type { SourceResult } from '../sources/types';
import type { PatentInfo } from '../domain/types';

export interface ImportedPatent { result:SourceResult; reviewedTitle:string }
function readRows(raw:string,separator:string):string[][]{
  const s=raw.replace(/^\uFEFF/,''); const rows:string[][]=[]; let row:string[]=[],cell='',quoted=false;
  for(let i=0;i<s.length;i++){
    const c=s[i];
    if(c==='"'){if(quoted&&s[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
    else if(!quoted&&c===separator){row.push(cell);cell='';}
    else if(!quoted&&(c==='\r'||c==='\n')){if(c==='\r'&&s[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x.trim()))rows.push(row);row=[];cell='';}
    else cell+=c;
  }
  if(quoted)throw Error('CSV 引號未閉合');
  row.push(cell);if(row.some(x=>x.trim()))rows.push(row);
  return rows;
}
const normalize=(s:string)=>s.toLowerCase().replace(/[\s_\-／/()（）]+/g,'');
const date=(s:string)=>{const m=s.match(/^(\d{4})[-/]?(\d{2})[-/]?(\d{2})$/);if(!m)return null;const d=m[1]+'-'+m[2]+'-'+m[3];return Number.isNaN(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d?null:d;};
const split=(s:string)=>s.split(/[;；|\n]+/).map(x=>x.trim()).filter(Boolean);
// Derwent Innovation 的申請人會帶國別尾碼（例如「XX University,IN」）
const assignees=(s:string)=>split(s).map(x=>x.replace(/,\s*[A-Z]{2}$/,'').trim()).filter(Boolean);
// DI 的 IPC/CPC 去掉斜線並補零（C12M0001107 → C12M1/107、C02F001104 → C02F11/04）
export const classCode=(c:string)=>{const x=c.replace(/\s+/g,'').toUpperCase();const m=/^([A-HY]\d{2}[A-Z])(\d{4})(\d{2,6})$/.exec(x);return m?m[1]+Number(m[2])+'/'+m[3]:x;};
const classes=(s:string)=>[...new Set(split(s).map(classCode))];
const PUB_HEADERS=new Set(['publication','publicationnumber','publicationno','publicationnumberoriginal','公開號','公開編號','專利公開號','公告號','專利號']);
export function parsePatentCsv(raw:string,sourceName:string):ImportedPatent[]{
  if(!sourceName.trim())throw Error('請填資料來源名稱');
  if(raw.length>10_000_000)throw Error('檔案太大，請分批匯入（每次最多 10 MB）');
  const head=raw.slice(0,5000);
  const delimiter=(head.match(/\t/g)?.length??0)>(head.match(/,/g)?.length??0)?'\t':',';
  return parsePatentRows(readRows(raw,delimiter),sourceName);
}
/** XLSX 已解析為列/欄，不經 CSV 重組或分隔符猜測。 */
export function parsePatentRows(all:string[][],sourceName:string):ImportedPatent[]{
  if(!sourceName.trim())throw Error('請填資料來源名稱');
  // 有些匯出檔（例如 Derwent Innovation）第一列是「Patent Export, 日期」說明，真正的欄名在後面幾列
  const start=Math.max(0,all.slice(0,10).findIndex(r=>r.some(c=>PUB_HEADERS.has(normalize(c)))));
  const [headers,...rows]=all.slice(start);
  if(!headers||!rows.length)throw Error('CSV 無資料');
  const hs=headers.map(normalize);
  // 依名稱的優先順序找欄位（不是依欄位在表格中的順序）
  const aliases=(...names:string[])=>{for(const n of names){const i=hs.indexOf(normalize(n));if(i>=0)return i;}return -1;};
  const pub=aliases('Publication','Publication number','Publication no','Publication Number - Original','公開號','公開編號','專利公開號','公告號','專利號');
  const title=aliases('Title','Original title','Title - Original','Title (Original)','Title - English','原始標題','標題','發明名稱');
  const reviewed=aliases('Reviewed title','DWPI Title','Title - DWPI','Title (DWPI)','DWPI 標題','整理標題');
  if(pub<0||(title<0&&reviewed<0))throw Error('至少需 Publication／公開號及 Title／標題（或 DWPI Title）欄位');
  if(rows.length>5000)throw Error('每次最多匯入 5000 筆，請分批');
  // 取第一個有值的欄位：同一份檔可能同時有原始與 DWPI 版本，前面的空白就往後找
  const field=(row:string[],...names:string[])=>{for(const n of names){const v=row[aliases(n)]?.trim();if(v)return v;}return '';};
  return rows.map((r,i)=>{
    const pn=(r[pub]??'').trim().split(/[;|\n]/)[0].replace(/[\s.\-/,]/g,'').toUpperCase();
    const m=/^([A-Z]{2})([A-Z]?\d[A-Z0-9]*?)([A-Z]\d{0,2})?$/.exec(pn);
    if(!m)throw Error('第 '+(i+start+2)+' 列公開號「'+pn+'」格式不支援；每列請僅放一件公開文件（例如 EP1234567A1）');
    const original=r[title]?.trim()??'',reviewedTitle=r[reviewed]?.trim()??'';
    if(!original&&!reviewedTitle)throw Error('第 '+(i+start+2)+' 列沒有標題');
    const original_abstract=field(r,'Abstract','Abstract - Original','Abstract (Original)','摘要');
    // DWPI 摘要：可能是一欄，也可能拆成 Novelty／Use／Advantage 等欄
    const dwpi=field(r,'Abstract - DWPI','Abstract (DWPI)','DWPI Abstract','DWPI 摘要')||[['Novelty','Novelty - DWPI','DWPI Novelty'],['Use','Use - DWPI','DWPI Use'],['Advantage','Advantage - DWPI','DWPI Advantage'],['Detailed Description','Detailed Description - DWPI']].map(([k,...n])=>{const v=field(r,...n);return v?k+': '+v:'';}).filter(Boolean).join('\n');
    const abstract=original_abstract||dwpi;
    const claims=field(r,'Claims','Claims - Original','Claims - English','Independent Claims','First Claim','First Claim - Original','請求項','申請專利範圍','獨立項');
    const pdf=field(r,'PDF Copy','PDF','PDF Link','PDF URL','Link to PDF','PDF 連結','PDF連結','原文連結','Link','URL');
    // xlsx 公開號儲存格本身的超連結（DI 會連回該件專利的頁面）
    const link=field(r,'Publication Number Link','Publication Link','Publication Number - Original Link','公開號 Link');
    const family=field(r,'Family ID','Family','DWPI Family ID','INPADOC Family ID','家族ID','專利家族');
    const owners=assignees(field(r,'Current Assignee','Assignee - Current','Current Owner','Current Patent Owner','Patent Owner','現權利人','目前專利權人'));
    const patent:PatentInfo={country:m[1],number:m[2],kind:m[3]??'',familyId:family?'import:'+sourceName.trim()+':'+family:null,applicants:assignees(field(r,'Applicant','Applicants','Assignee - Standardized','Optimized Assignee','Assignee/Applicant','Assignee - Original','Assignee','Ultimate Parent','專利權人','申請人')),...(owners.length?{reportedOwners:owners}:{}),inventors:split(field(r,'Inventor','Inventors','發明人')),pubDate:date(field(r,'Publication date','公開日','公告日')),applicationDate:date(field(r,'Application date','申請日')),priorityDate:date(field(r,'Priority date','Priority Date - Earliest','Earliest Priority Date','優先權日')),ipc:classes(field(r,'IPC','IPC - Current','IPC Current','IPC - Current - DWPI','IPC - Original')),cpc:classes(field(r,'CPC','CPC - Current','CPC Current','CPC - Current - DWPI')),...(/^https?:\/\//i.test(pdf)?{pdfUrl:pdf}:{}),...(/^https?:\/\//i.test(link)?{sourceUrl:link}:{}),importSource:sourceName.trim()};
    const result:SourceResult={score:1000-i,paper:{source:'patent-import',externalIds:{pmid:null,pmcid:null,doi:null},title:original||'（僅匯入整理標題，原始標題未提供）',authors:patent.inventors,journal:'CSV 匯入 · '+sourceName.trim(),year:patent.pubDate?Number(patent.pubDate.slice(0,4)):null,abstract,fullTextStatus:abstract?'abstract_only':'none',isMock:false,patent},chunks:[
      ...(abstract?[{section:'abstract' as const,ordinal:0,text:abstract,page:null,xmlParagraphId:original_abstract?'imported-abstract':'imported-dwpi',textHash:''}]:[]),
      ...(original_abstract&&dwpi?[{section:'abstract' as const,ordinal:1,text:dwpi,page:null,xmlParagraphId:'imported-dwpi',textHash:''}]:[]),
      ...(claims?[{section:'claims' as const,ordinal:2,text:claims,page:null,xmlParagraphId:'imported-claims',textHash:''}]:[]),
    ]};
    return {result,reviewedTitle};
  });
}
