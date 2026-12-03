// Claim references are explicitly heuristic; no legal dependency is inferred when ambiguous.
export function claimHint(text:string,fallback:number){
 const number=text.match(/^\s*(\d{1,3})\s*[.．、)]/)?.[1]??String(fallback);
 const refs=[...new Set([...text.matchAll(/\bclaims?\s+(\d{1,3})(?:\s*(?:-|to|through)\s*(\d{1,3}))?/gi)].flatMap(m=>{const a=Number(m[1]),b=Number(m[2]??a);return b>=a&&b-a<=50?Array.from({length:b-a+1},(_,i)=>a+i):[a];}))];
 const previous=/\b(?:any|one)\s+(?:of\s+the\s+)?(?:preceding|previous)\s+claims?\b/i.test(text);
 const chinese=[...text.matchAll(/(?:請求項|权利要求|權利要求)\s*(\d{1,3})/g)].map(m=>Number(m[1]));
 const depends=[...new Set([...refs,...chinese])].filter(n=>n>0&&n<Number(number));
 return {number,depends,previous,kind:depends.length||previous?'疑似附屬請求項':'未偵測到依附關係（需查核）'};
}
