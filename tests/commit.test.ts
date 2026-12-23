// node --test tests/*.test.ts – GitHub nur als Nachbau (fetch-Mock, Schein-Schlüssel)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, SaveError } from '../src/scripts/gestalten/commit.ts';

function mock(failPatch: number) {
  const calls: { method: string; url: string; body: any }[] = [];
  let head = 1;
  let fails = failPatch;
  (globalThis as any).window = {
    fetch: async (url: string, init: RequestInit) => {
      assert.ok(url.startsWith('https://api.github.com/repos/jeskodorner/jeskodorner.github.io/'));
      assert.equal((init.headers as any).Authorization, 'Bearer schein');
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(init.body as string) : undefined;
      const path = url.split('.github.io/')[1]!.replace(/^jeskodorner\.github\.io\//, '');
      calls.push({ method, url: path, body });
      const ok = (o: unknown) => new Response(JSON.stringify(o));
      if (url.endsWith('/git/ref/heads/main')) return ok({ object: { sha: `head${head}` } });
      if (url.includes('/git/commits/head')) return ok({ tree: { sha: `tree${head}` } });
      if (url.endsWith('/git/blobs')) return ok({ sha: 'blob' });
      if (url.endsWith('/git/trees')) return ok({ sha: 'newtree' });
      if (url.endsWith('/git/commits')) return ok({ sha: 'commit' });
      if (method === 'PATCH') {
        if (fails-- > 0) {
          head++;
          return new Response('{}', { status: 422 });
        }
        return ok({});
      }
      return new Response('{}', { status: 404 });
    },
  };
  return calls;
}

test('ein Commit; bewegt sich main, wird auf dem neuen Stand neu aufgesetzt, nie force', async () => {
  const calls = mock(1);
  const heads: string[] = [];
  await connect('schein').commit('Test', async (head) => {
    heads.push(head);
    return [{ path: 'a.txt', text: 'hallo' }, { path: 'b.jpg', sha: 'xyz' }, { path: 'c.jpg', sha: null }];
  });
  assert.deepEqual(heads, ['head1', 'head2']);
  const patches = calls.filter((c) => c.method === 'PATCH');
  assert.equal(patches.length, 2);
  assert.ok(patches.every((c) => c.body.force === false));
  const commits = calls.filter((c) => c.url.endsWith('git/commits') && c.method === 'POST');
  assert.deepEqual(commits.map((c) => c.body.parents), [['head1'], ['head2']]);
  assert.equal(calls.find((c) => c.url.endsWith('git/trees'))!.body.base_tree, 'tree1');
});

test('dauerhaft verschoben: Fehler statt force; fehlende Datei ist null', async () => {
  mock(99);
  await assert.rejects(connect('schein').commit('Test', async () => [{ path: 'a', sha: 'x' }]), (e) => e instanceof SaveError && e.kind === 'conflict');
  assert.equal(await connect('schein').read('gibt/es/nicht'), null);
  assert.deepEqual(await connect('schein').list('gibt/es/nicht'), []);
});
