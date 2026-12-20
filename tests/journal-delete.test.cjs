const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
const start = html.includes('const journalDeleting=new Set();') ? 'const journalDeleting=new Set();' : 'async function deleteJournal(';
const source = html.slice(html.indexOf(start), html.indexOf("document.addEventListener('keydown',e=>{if(e.key==='Enter'&&document.activeElement?.id==='journalInput')"));

function mount(fetch) {
  const status = { textContent: '' };
  const button = { disabled: false };
  let refreshes = 0;
  const context = {
    document: { getElementById: () => status, querySelectorAll: () => [] }, fetch,
    SB_URL: 'https://example.test', sbHeaders: {},
    renderJournal() { refreshes++; },
  };
  vm.runInNewContext(source, context);
  return { context, status, button, remove: (id = 'entry-1') => context.deleteJournal(id, button),
    get refreshes() { return refreshes; } };
}

for (const failure of ['HTTP rejection', 'network error']) {
  test(`journal deletion preserves entries and allows retry after ${failure}`, async () => {
    let fail = true;
    const app = mount(async () => {
      if (fail && failure === 'network error') throw new Error('Offline');
      return { ok: !fail };
    });
    await app.remove();
    assert.match(app.status.textContent, /Could not delete entry/);
    assert.equal(app.refreshes, 0);
    assert.equal(app.button.disabled, false);
    fail = false;
    await app.remove();
    assert.equal(app.status.textContent, 'Entry deleted.');
    assert.equal(app.refreshes, 1);
    assert.equal(app.button.disabled, false);
  });
}

test('pending deletes suppress duplicate requests for the same ID', async () => {
  let resolve;
  let requests = 0;
  const app = mount(() => { requests++; return new Promise(done => { resolve = done; }); });
  const pending = app.remove();
  assert.equal(app.button.disabled, true);
  await app.remove();
  await app.context.deleteJournal('entry-1', { disabled: false });
  assert.equal(requests, 1);
  resolve({ ok: true });
  await pending;
  assert.equal(app.button.disabled, false);
  assert.equal(app.refreshes, 1);
});

test('journal delete IDs cannot add query parameters', async () => {
  let url;
  const app = mount(async value => { url = value; return { ok: true }; });
  await app.remove('entry&other=eq.1');
  assert.equal(url, 'https://example.test/rest/v1/journal?id=eq.entry%26other%3Deq.1');
});

test('journal delete completes safely when the panel has unmounted', async () => {
  const app = mount(async () => ({ ok: true }));
  app.context.document.getElementById = () => null;
  await app.context.deleteJournal('entry-1');
  assert.equal(app.refreshes, 1);
});

test('rendered UUID deletion controls invoke the handler with a string ID and button', async () => {
  const source = html.slice(html.indexOf('async function renderJournal('), html.indexOf('\ndocument.addEventListener', html.indexOf('async function deleteJournal(')));
  const list = { innerHTML: '' };
  const context = {
    document: { getElementById: id => id === 'journalList' ? list : null },
    fetch: async () => ({ ok: true, json: async () => [{ id: 'a1b2-c3d4', entry: 'Win', date: '2026-12-19' }] }),
    SB_URL: 'https://example.test', sbHeaders: {}, journalFilter: 'All', jCatColors: {},
    escapeHtml: value => String(value), inlineJsString: value => JSON.stringify(String(value)).replace(/"/g, '&quot;'),
  };
  vm.runInNewContext(source, context);
  await context.renderJournal();
  const handler = list.innerHTML.match(/onclick="(deleteJournal\([^"]+)"/)[1].replace(/&quot;/g, '"');
  let received;
  const button = {};
  vm.runInNewContext(`(function(){${handler}}).call(button)`, { button, deleteJournal: (...args) => { received = args; } });
  assert.equal(received[0], 'a1b2-c3d4');
  assert.equal(received[1], button);
  assert.match(list.innerHTML, /aria-label="Delete journal entry"/);
  assert.match(html, /id="journalDeleteStatus" role="status" aria-live="polite"/);
});

test('controls rerendered during a pending delete recover after failure', async () => {
  let resolve;
  const app = mount(() => new Promise(done => { resolve = done; }));
  const pending = app.remove();
  const replacement = { dataset: { journalDeleteId: 'entry-1' }, disabled: true };
  const unrelated = { dataset: { journalDeleteId: 'entry-2' }, disabled: true };
  app.context.document.querySelectorAll = () => [replacement, unrelated];
  resolve({ ok: false });
  await pending;
  assert.equal(replacement.disabled, false);
  assert.equal(unrelated.disabled, true);
  assert.equal(app.refreshes, 0);
});
