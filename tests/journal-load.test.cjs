const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
const source = html.slice(html.indexOf('let journalLoadRequest=0;'), html.indexOf('const journalDeleting=new Set();'));

function mount() {
  const elements = {
    journalList: { innerHTML: '' }, journalFilterTabs: { innerHTML: '' },
    journalLoadError: { hidden: true }, journalLoadStatus: { textContent: '' },
  };
  const context = {
    document: { getElementById: id => elements[id] },
    SB_URL: 'https://example.test', sbHeaders: {}, journalFilter: 'All',
    jCatColors: {}, journalDeleting: new Set(),
    escapeHtml: value => String(value), inlineJsString: JSON.stringify,
  };
  vm.runInNewContext(source, context);
  return { context, elements };
}

for (const failure of ['HTTP', 'network', 'invalid JSON', 'non-array']) {
  test(`journal refresh preserves visible entries and filters after ${failure} failure, then retries`, async () => {
    const { context, elements } = mount();
    context.fetch = async () => ({ ok: true, json: async () => [
      { id: 'win-1', date: '2026-12-20', entry: 'Finished the book', category: 'Book' },
    ] });
    await context.renderJournal();
    assert.match(elements.journalList.innerHTML, /Finished the book/);
    const previous = elements.journalList.innerHTML;
    const tabs = elements.journalFilterTabs.innerHTML;
    context.fetch = async () => {
      if (failure === 'network') throw new Error('Offline');
      return { ok: failure !== 'HTTP', json: async () => {
        if (failure === 'invalid JSON') throw new SyntaxError('Bad JSON');
        return { error: 'Unexpected response' };
      } };
    };
    await context.renderJournal();
    assert.equal(elements.journalList.innerHTML, previous);
    assert.equal(elements.journalFilterTabs.innerHTML, tabs);
    assert.equal(elements.journalLoadError.hidden, false);
    assert.match(elements.journalLoadStatus.textContent, /Could not refresh journal/);
    context.fetch = async () => ({ ok: true, json: async () => [] });
    await context.renderJournal();
    assert.match(elements.journalList.innerHTML, /No entries yet/);
    assert.equal(elements.journalLoadError.hidden, true);
    assert.equal(elements.journalLoadStatus.textContent, '');
  });
}

test('initial journal HTTP failure does not falsely claim no entries exist', async () => {
  const { context, elements } = mount();
  context.fetch = async () => ({ ok: false });
  await context.renderJournal();
  assert.match(elements.journalList.innerHTML, /could not be loaded/);
  assert.doesNotMatch(elements.journalList.innerHTML, /No entries yet/);
  assert.equal(elements.journalLoadError.hidden, false);
  assert.match(html, /id="journalLoadStatus" role="status" aria-live="polite"/);
  assert.match(html, /onclick="renderJournal\(\)">Retry loading journal<\/button>/);
});

test('journal load is safe when the panel is not mounted', async () => {
  const { context } = mount();
  context.document.getElementById = () => null;
  context.fetch = () => { throw new Error('Should not fetch'); };
  await context.renderJournal();
});

test('removing the last entry in a selected category reveals remaining journal entries', async () => {
  const { context, elements } = mount();
  context.journalFilter = 'Book';
  context.fetch = async () => ({ ok: true, json: async () => [
    { id: 'work-1', date: '2026-12-21', entry: 'Shipped the dashboard', category: 'Work' },
  ] });
  await context.renderJournal();
  assert.equal(context.journalFilter, 'All');
  assert.match(elements.journalList.innerHTML, /Shipped the dashboard/);
  assert.match(elements.journalFilterTabs.innerHTML, /class="filter-btn active"[^>]*>All/);
  assert.doesNotMatch(elements.journalFilterTabs.innerHTML, />Book</);
});

test('empty journal clears obsolete category tabs and resets the selected filter', async () => {
  const { context, elements } = mount();
  context.journalFilter = 'Book';
  elements.journalFilterTabs.innerHTML = '<button>Book</button>';
  context.fetch = async () => ({ ok: true, json: async () => [] });
  await context.renderJournal();
  assert.equal(context.journalFilter, 'All');
  assert.doesNotMatch(elements.journalFilterTabs.innerHTML, />Book</);
  assert.match(elements.journalList.innerHTML, /No entries yet/);
});

test('refresh retains a selected category while it still has entries', async () => {
  const { context, elements } = mount();
  context.journalFilter = 'Book';
  context.fetch = async () => ({ ok: true, json: async () => [
    { id: 'book-1', date: '2026-12-21', entry: 'Edited a chapter', category: 'Book' },
    { id: 'work-1', date: '2026-12-21', entry: 'Shipped the dashboard', category: 'Work' },
  ] });
  await context.renderJournal();
  assert.equal(context.journalFilter, 'Book');
  assert.match(elements.journalList.innerHTML, /Edited a chapter/);
  assert.doesNotMatch(elements.journalList.innerHTML, /Shipped the dashboard/);
  assert.match(elements.journalFilterTabs.innerHTML, /class="filter-btn active"[^>]*>Book/);
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const response = entries => ({ ok: true, json: async () => entries });
const entry = (text, category = 'Work') => ({ id: text, date: '2026-12-22', entry: text, category });

test('older journal refresh cannot restore deleted entries or reset the latest category filter', async () => {
  const { context, elements } = mount();
  const older = deferred();
  context.fetch = () => older.promise;
  const pending = context.renderJournal();
  context.journalFilter = 'Work';
  context.fetch = async () => response([entry('Current win')]);
  await context.renderJournal();
  older.resolve(response([entry('Deleted win', 'Book')]));
  await pending;
  assert.match(elements.journalList.innerHTML, /Current win/);
  assert.doesNotMatch(elements.journalList.innerHTML, /Deleted win/);
  assert.equal(context.journalFilter, 'Work');
  assert.doesNotMatch(elements.journalFilterTabs.innerHTML, />Book</);
});

test('superseded journal JSON parsing cannot overwrite a newer result', async () => {
  const { context, elements } = mount();
  const body = deferred();
  const parsing = deferred();
  context.fetch = async () => ({ ok: true, json: () => { parsing.resolve(); return body.promise; } });
  const pending = context.renderJournal();
  await parsing.promise;
  context.fetch = async () => response([entry('Newest win')]);
  await context.renderJournal();
  body.resolve([entry('Stale win')]);
  await pending;
  assert.match(elements.journalList.innerHTML, /Newest win/);
  assert.doesNotMatch(elements.journalList.innerHTML, /Stale win/);
});

test('an older journal failure cannot show retry feedback after a newer success', async () => {
  const { context, elements } = mount();
  const older = deferred();
  context.fetch = () => older.promise;
  const pending = context.renderJournal();
  context.fetch = async () => response([entry('Current win')]);
  await context.renderJournal();
  older.reject(new Error('Offline'));
  await pending;
  assert.equal(elements.journalLoadError.hidden, true);
  assert.equal(elements.journalLoadStatus.textContent, '');
});

test('an older success cannot clear the latest journal failure feedback', async () => {
  const { context, elements } = mount();
  const older = deferred();
  context.fetch = () => older.promise;
  const pending = context.renderJournal();
  context.fetch = async () => ({ ok: false });
  await context.renderJournal();
  older.resolve(response([entry('Stale win')]));
  await pending;
  assert.equal(elements.journalLoadError.hidden, false);
  assert.match(elements.journalLoadStatus.textContent, /Could not refresh journal/);
  assert.doesNotMatch(elements.journalList.innerHTML, /Stale win/);
});
