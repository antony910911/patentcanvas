import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, ResearchDB, useDatabase } from '../src/db/db';
import { createProject, poolChunks } from '../src/db/repo';
import { emptyReview, laneOf, reviewFor, labels } from '../src/patent/model';
import { acceptSuggestions, addBranch, importPatentText, moveTag, setGrade, toggleTag } from '../src/patent/actions';
import { SAMPLE_SOURCE, sampleCsv } from '../src/patent/sample';

beforeEach(async () => {
  useDatabase(new ResearchDB('test-' + Math.random()));
  await db.open();
});

const load = async (id: string) => (await db.projects.get(id))!;
const setup = async () => {
  const p = await createProject('專利白板');
  await importPatentText(p.id, sampleCsv(), SAMPLE_SOURCE);
  const project = await load(p.id);
  const { papers } = await poolChunks(p.id, project.currentPoolVersion);
  return { id: p.id, papers };
};

describe('專利白板', () => {
  it('lane follows grade, and falls back to relevance when the table changed it', () => {
    expect(laneOf(emptyReview())).toBe('pending');
    expect(laneOf({ ...emptyReview(), grade: 'A', relevance: 'included' })).toBe('A');
    expect(laneOf({ ...emptyReview(), grade: 'C', relevance: 'pending' })).toBe('C');
    // 在表格把 A 改成排除：卡片應該跑到 D
    expect(laneOf({ ...emptyReview(), grade: 'A', relevance: 'excluded' })).toBe('D');
    expect(laneOf({ ...emptyReview(), relevance: 'included' })).toBe('B');
  });

  it('imports the fictional sample with reviewed titles', async () => {
    const { id, papers } = await setup();
    expect(papers).toHaveLength(12);
    expect(papers.every((p) => p.patent?.country === 'ZZ')).toBe(true);
    const s = (await load(id)).patentWorkspace!;
    expect(papers.every((p) => !!reviewFor(s, p.id).normalizedTitle)).toBe(true);
  });

  it('dragging to a lane sets grade and relevance; back to 待審 clears it', async () => {
    const { id, papers } = await setup();
    await setGrade(id, [papers[0].id], 'A');
    await setGrade(id, [papers[1].id], 'D');
    let s = (await load(id)).patentWorkspace!;
    expect(reviewFor(s, papers[0].id)).toMatchObject({ grade: 'A', relevance: 'included' });
    expect(reviewFor(s, papers[1].id)).toMatchObject({ grade: 'D', relevance: 'excluded' });
    await setGrade(id, [papers[0].id], 'pending');
    s = (await load(id)).patentWorkspace!;
    expect(laneOf(reviewFor(s, papers[0].id))).toBe('pending');
  });

  it('growing a branch keeps existing tags, and moving a card re-tags it', async () => {
    const { id, papers } = await setup();
    const p = papers[0];
    await setGrade(id, [p.id], 'A');
    await addBranch(id, 'technology', '導電碳材料', null);
    let s = (await load(id)).patentWorkspace!;
    const carbon = s.taxonomy.nodes[0].id;
    await moveTag(id, p.id, 'technology', null, carbon);
    await addBranch(id, 'technology', '微生物', null);
    s = (await load(id)).patentWorkspace!;
    expect(s.taxonomy.version).toBe(1);
    expect(labels(p, s, 'technology')).toEqual(['導電碳材料']);
    const microbe = s.taxonomy.nodes.find((n) => n.name === '微生物')!.id;
    await moveTag(id, p.id, 'technology', carbon, microbe);
    s = (await load(id)).patentWorkspace!;
    expect(labels(p, s, 'technology')).toEqual(['微生物']);
    await toggleTag(id, p.id, carbon);
    s = (await load(id)).patentWorkspace!;
    expect(labels(p, s, 'technology').sort()).toEqual(['微生物', '導電碳材料'].sort());
    await moveTag(id, p.id, 'technology', microbe, null);
    s = (await load(id)).patentWorkspace!;
    expect(labels(p, s, 'technology')).toEqual([]);
    await expect(addBranch(id, 'technology', '微生物', null)).rejects.toThrow();
  });

  it('accepting an AI suggestion maps it to a grade without overwriting an existing title', async () => {
    const { id, papers } = await setup();
    const p = papers[0];
    await db.projects.update(id, { patentWorkspace: { ...(await load(id)).patentWorkspace!, reviews: { ...(await load(id)).patentWorkspace!.reviews, [p.id]: { ...reviewFor((await load(id)).patentWorkspace!, p.id), screening: { abstract: { stage: 'abstract', decision: 'excluded', reason: '無關', suggestedTitle: 'AI 標題', evidence: [], at: '', model: 'm' } } } } } });
    const before = reviewFor((await load(id)).patentWorkspace!, p.id).normalizedTitle;
    await acceptSuggestions(id, [p.id]);
    const r = reviewFor((await load(id)).patentWorkspace!, p.id);
    expect(r).toMatchObject({ grade: 'D', relevance: 'excluded', normalizedTitle: before });
    expect(r.screening?.abstract?.accepted).toBe(true);
  });
});
