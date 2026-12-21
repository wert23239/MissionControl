const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
const source = html.slice(html.indexOf('async function renderJournal('), html.indexOf('const journalDeleting=new Set();'));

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
