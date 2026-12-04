import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { expect, it } from 'vitest';
import { ResearchDB } from '../src/db/db';

it('保留 v1 專案並升級至 v5，後續新增的 cards 表不阻擋 v3 遷移', async () => {
  const name = 'pc-v1-migration-' + crypto.randomUUID();
  const old = new Dexie(name);
  old.version(1).stores({
    projects: 'id, updatedAt',
    searchRuns: 'id, projectId',
    papers: 'id, source, externalIds.pmid, externalIds.doi',
    chunks: 'id, paperId',
    poolEntries: 'id, projectId, [projectId+poolVersion], [projectId+paperId]',
    questions: 'id, projectId',
    answers: 'id, questionId',
    edges: 'id, projectId',
    modelRuns: 'id, projectId, at',
  });
  const current = new ResearchDB(name);
  try {
    await old.open();
    await old.table('projects').put({ id: 'keep', name: '既有專案', updatedAt: 1 });
    old.close();
    await current.open();
    const project = await current.projects.get('keep');
    expect(project).toMatchObject({ id: 'keep', name: '既有專案', _mt: expect.any(Number) });
    expect(await current.cards.count()).toBe(0);
  } finally {
    old.close();
    current.close();
    await Dexie.delete(name);
  }
});
