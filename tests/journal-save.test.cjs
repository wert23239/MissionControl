const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
const source = html.slice(html.indexOf('let journalSaving=false;'), html.indexOf('async function renderJournal('));

function mount(fetch) {
  const elements = {
    journalInput: { value: 'Finished my chapter' }, journalCat: { value: 'Book' },
    journalAdd: { disabled: false }, journalSaveStatus: { textContent: '' },
  };
  let refreshes = 0;
  const context = {
    document: { getElementById: id => elements[id] }, fetch,
    SB_URL: 'https://example.test', sbHeaders: {}, localDateKey: () => '2026-12-18',
    renderJournal() { refreshes++; },
  };
  vm.runInNewContext(source, context);
  return { elements, save: context.addJournalEntry, get refreshes() { return refreshes; } };
}

for (const failure of ['HTTP rejection', 'network error']) {
  test(`journal preserves failed drafts and supports retry after ${failure}`, async () => {
    let fail = true;
    const app = mount(async () => {
      if (fail && failure === 'network error') throw new Error('Offline');
      return { ok: !fail };
    });
    await app.save();
    assert.equal(app.elements.journalInput.value, 'Finished my chapter');
    assert.match(app.elements.journalSaveStatus.textContent, /Could not save/);
    assert.equal(app.elements.journalAdd.disabled, false);
    assert.equal(app.refreshes, 0);
    fail = false;
    await app.save();
    assert.equal(app.elements.journalInput.value, '');
    assert.equal(app.elements.journalSaveStatus.textContent, 'Entry saved.');
    assert.equal(app.refreshes, 1);
  });
}

test('pending journal submissions suppress duplicates and preserve newer drafts and categories', async () => {
  let resolve;
  const requests = [];
  const app = mount((url, options) => {
    requests.push(JSON.parse(options.body));
    return new Promise(done => { resolve = done; });
  });
  const pending = app.save();
  assert.equal(app.elements.journalAdd.disabled, true);
  assert.equal(app.elements.journalInput.value, 'Finished my chapter');
  await app.save();
  assert.equal(requests.length, 1);
  app.elements.journalInput.value = 'Next win';
  app.elements.journalCat.value = 'Work';
  resolve({ ok: true });
  await pending;
  assert.deepEqual(requests[0], { entry: 'Finished my chapter', date: '2026-12-18', category: 'Book' });
  assert.equal(app.elements.journalInput.value, 'Next win');
  assert.equal(app.elements.journalCat.value, 'Work');
  assert.equal(app.elements.journalAdd.disabled, false);
  assert.equal(app.refreshes, 1);
});

test('empty journal drafts do not submit and feedback is accessible', async () => {
  const app = mount(() => assert.fail('Unexpected request'));
  app.elements.journalInput.value = '   ';
  await app.save();
  assert.equal(app.refreshes, 0);
  assert.match(html, /id="journalSaveStatus" role="status" aria-live="polite"/);
});
