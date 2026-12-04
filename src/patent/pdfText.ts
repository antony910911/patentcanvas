// 本機 PDF 文字擷取；不使用 OCR、不把 PDF 自動上傳第三方。
import { db } from '../db/db';
import { uid, type Chunk, type Paper } from '../domain/types';
import { sha256Hex } from '../sources/text';
import { itemsToLines } from '../import/pdf';

export async function attachPatentPdf(paper:Paper,bytes:ArrayBuffer){
 if(!paper.patent)throw Error('不是專利');
 if(bytes.byteLength>30_000_000)throw Error('PDF 超過 30 MB，請分批');
 if(!new TextDecoder().decode(bytes.slice(0,1024)).includes('%PDF-'))throw Error('網址未回傳 PDF（可能需要登入），請下載後手動匯入');
 const pdf=await import('pdfjs-dist');
 pdf.GlobalWorkerOptions.workerSrc=(await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
 const doc=await pdf.getDocument({data:new Uint8Array(bytes.slice(0))}).promise;
 const extracted:{page:number;text:string}[]=[];
 try{
  for(let i=1;i<=doc.numPages;i++){
   const page=await doc.getPage(i);
   const content=await page.getTextContent();
   const text=itemsToLines(i,content.items.filter((x):x is typeof x & {str:string;transform:number[];height:number}=>'str' in x)).map(x=>x.text).join('\n').trim();
   if(text)extracted.push({page:i,text});
   page.cleanup();
  }
 }finally{await doc.destroy();}
 if(!extracted.length)throw Error('PDF 沒有可擷取的文字，可能是掃描影像，需要先做 OCR');
 const hashes=await Promise.all(extracted.map(x=>sha256Hex(x.text)));
 await db.transaction('rw',db.chunks,db.papers,async()=>{
  const old=await db.chunks.where('paperId').equals(paper.id).toArray();
  let ordinal=old.reduce((n,c)=>Math.max(n,c.ordinal+1),0);
  const fresh:Chunk[]=[];
  for(let i=0;i<extracted.length;i++){
   const {page,text}=extracted[i],marker='patent-pdf-page-'+page;
   if(old.some(c=>c.xmlParagraphId===marker&&c.textHash===hashes[i]))continue;
   fresh.push({id:uid(),paperId:paper.id,section:'other',ordinal:ordinal++,page,text,xmlParagraphId:marker,textHash:hashes[i]});
  }
  await db.chunks.bulkAdd(fresh);
  await db.papers.update(paper.id,{updatedAt:Date.now()});
 });
 return extracted.length;
}

/** 只嘗試從瀏覽器直接抓公開 PDF；跨域登入、CORS、HTML 轉址失敗時改用本機檔。 */
export async function fetchPatentPdf(paper:Paper){
 const url=new URL(paper.patent?.pdfUrl??'');
 if(url.protocol!=='https:')throw Error('僅支援 HTTPS PDF 網址');
 let response:Response;
 try{response=await fetch(url.href,{credentials:'omit',signal:AbortSignal.timeout(45000)});}
 catch{throw Error('來源不允許跨域下載或需要登入。請開啟 PDF 連結，下載後匯入本機 PDF。');}
 if(!response.ok)throw Error('PDF 下載失敗 '+response.status+'；請下載後手動匯入');
 const reader=response.body?.getReader();if(!reader)throw Error('無法讀取 PDF');
 const parts:Uint8Array[]=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>30_000_000)throw Error('PDF 超過 30 MB');parts.push(value);}}finally{await reader.cancel().catch(()=>{});}
 const bytes=new Uint8Array(n);let at=0;for(const part of parts){bytes.set(part,at);at+=part.length;}
 return attachPatentPdf(paper,bytes.buffer);
}
