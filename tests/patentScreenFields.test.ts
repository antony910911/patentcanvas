import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, ResearchDB, useDatabase } from '../src/db/db';
import { createProject, poolChunks } from '../src/db/repo';
import { reviewFor } from '../src/patent/model';
import { acceptSuggestions, importPatentText, removePapers } from '../src/patent/actions';
import { combinedSuggestion, fieldSources, passKey, type ScreenSuggestion } from '../src/patent/screen';

beforeEach(async () => { useDatabase(new ResearchDB('test-' + Math.random())); await db.open(); });
const load = async (id: string) => (await db.projects.get(id))!;
const CSV = 'Publication Number,Title,Title - DWPI,Abstract,Novelty - DWPI,Use - DWPI,Claims,IPC - Current\n'
  + 'EP1234567A1,Method,Biogas with biochar,Original abstract,Adds biochar to digester,Biogas plants,1. A method comprising biochar.,C02F11/04\n'
  + 'EP7654321A1,Other,,Only abstract,,,,\n';

const sug = (decision: ScreenSuggestion['decision'], at: string): ScreenSuggestion => ({ stage: 'abstract', decision, reason: decision, suggestedTitle: '', evidence: [], at, model: 'm' });

describe('依欄位多輪 AI 判讀', () => {
  it('匯入 DI 的 DWPI 摘要與請求項，並依選的欄位送給 AI', async () => {
    const p = await createProject('x');
    await importPatentText(p.id, CSV, 'DI');
    const { papers, chunks } = await poolChunks(p.id, (await load(p.id)).currentPoolVersion);
    const a = papers.find((x) => x.title === 'Method')!;
    const b = papers.find((x) => x.title === 'Other')!;
    const dwpi = fieldSources(a, chunks, ['dwpiAbstract'], undefined).sources;
    expect(dwpi).toHaveLength(1);
    expect(dwpi[0].text).toContain('Novelty: Adds biochar');
    expect(fieldSources(a, chunks, ['abstract'], undefined).sources.map((x) => x.text)).toEqual(['Original abstract']);
    expect(fieldSources(a, chunks, ['claims', 'classes'], undefined)).toMatchObject({ stage: 'claims', sources: [{ text: '1. A method comprising biochar.' }, { text: expect.stringContaining('C02F11/04') }] });
    expect(fieldSources(a, chunks, ['dwpiTitle'], 'Biogas with biochar').sources[0].text).toBe('Biogas with biochar');
    expect(fieldSources(b, chunks, ['claims', 'dwpiAbstract'], undefined).sources).toEqual([]);
    expect(passKey(['title', 'abstract'])).toBe(passKey(['abstract', 'title']));
  });
  it('多輪合併取最相關的一輪；採用後全部標為已採用', async () => {
    expect(combinedSuggestion({ a: sug('excluded', '2'), b: sug('included', '1'), c: sug('uncertain', '3') })).toMatchObject({ decision: 'included', rounds: 3 });
    expect(combinedSuggestion({})).toBeNull();
    const p = await createProject('x');
    await importPatentText(p.id, CSV, 'DI');
    const { papers } = await poolChunks(p.id, (await load(p.id)).currentPoolVersion);
    const ws = (await load(p.id)).patentWorkspace!;
    await db.projects.update(p.id, { patentWorkspace: { ...ws, reviews: { ...ws.reviews, [papers[0].id]: { ...reviewFor(ws, papers[0].id), screening: { x: sug('excluded', '1'), y: sug('uncertain', '2') } } } } });
    await acceptSuggestions(p.id, [papers[0].id]);
    const r = reviewFor((await load(p.id)).patentWorkspace!, papers[0].id);
    expect(r.grade).toBe('C');
    expect(Object.values(r.screening!).every((x) => x.accepted)).toBe(true);
  });
  it('可以把專利移出專案', async () => {
    const p = await createProject('x');
    await importPatentText(p.id, CSV, 'DI');
    const { papers } = await poolChunks(p.id, (await load(p.id)).currentPoolVersion);
    await removePapers(p.id, [papers[0].id]);
    const after = await poolChunks(p.id, (await load(p.id)).currentPoolVersion);
    expect(after.papers.map((x) => x.id)).toEqual([papers[1].id]);
    expect((await load(p.id)).patentWorkspace?.reviews[papers[0].id]).toBeUndefined();
  });
});
