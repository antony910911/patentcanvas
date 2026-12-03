import {describe,it,expect} from 'vitest';
import {tfidf,calculateLandscape,seeded} from '../src/patent/landscape';
import type {Paper} from '../src/domain/types';
describe('landscape',()=>{
 it('produces normalized distinct lexical vectors',()=>{const v=tfidf(['anaerobic methane digestion','solar photovoltaic cells']);expect(Math.hypot(...v[0])).toBeCloseTo(1);expect(v[0]).not.toEqual(v[1]);});
 it('has reproducible seed',()=>{expect(seeded(42)()).toBe(seeded(42)());});
 it('creates one finite point per representative document',async()=>{const input=Array.from({length:8},(_,i)=>({paper:{id:'p'+i,title:'Patent '+i} as Paper,text:'test'}));const vectors=input.map((_,i)=>i<4?[1,i*.03,0]:[0,(i-4)*.03,1]);const p=await calculateLandscape(input,vectors,3,2);expect(p).toHaveLength(8);expect(p.every(x=>Number.isFinite(x.x)&&Number.isFinite(x.y))).toBe(true);},15000);
});