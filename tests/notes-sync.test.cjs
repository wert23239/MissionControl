const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
const syncSource = html.slice(html.indexOf('async function syncFromSupabase(){'), html.indexOf('\nsyncFromSupabase();'));
const notesSource = html.slice(html.indexOf('function getNotes(){'), html.indexOf('\nlet noteSaving='));

function mount(fetchNotes, initial) {
  let stored = JSON.stringify(initial);
  const context = {
    localStorage: {
      getItem: () => stored,
      setItem(key, value) { if (key === 'mc-notes') stored = value; },
    },
    sbGet: table => table === 'notes' ? fetchNotes() : Promise.resolve([]),
    document: { querySelector: () => null },
    console: { log() {} },
  };
  vm.runInNewContext(notesSource + '\n' + syncSource, context);
  return {
    sync: () => context.syncFromSupabase(),
    get notes() { return JSON.parse(stored); },
    set notes(value) { stored = JSON.stringify(value); },
  };
}

test('cloud refresh preserves completed Book checkboxes while updating cloud text and metadata', async () => {
  const app = mount(async () => [{ id: 'book-1', text: 'Updated chapter', cat: 'Book', created_at: 'new date' }],
    [{ id: 'book-1', text: 'Old chapter', cat: 'Book', done: true }]);
  await app.sync();
  assert.deepEqual(app.notes, [{ id: 'book-1', text: 'Updated chapter', cat: 'Book', time: 'new date', done: true }]);
  await app.sync();
  assert.equal(app.notes[0].done, true);
});

test('completion follows identity, not cloud order or matching text', async () => {
  const app = mount(async () => [
    { id: 'new', text: 'Same', cat: 'Book' },
    { id: 'unchecked', text: 'Same', cat: 'Book' },
    { id: 'checked', text: 'Renamed', cat: 'Book' },
  ], [{ id: 'checked', text: 'Same', done: true }, { id: 'unchecked', text: 'Same', done: false }]);
  await app.sync();
  assert.deepEqual(app.notes.map(n => n.done), [false, false, true]);
});

test('check and uncheck changes made while cloud refresh is pending survive', async () => {
  for (const done of [true, false]) {
    let resolve;
    const app = mount(() => new Promise(finish => { resolve = finish; }), [{ id: 'book', text: 'Chapter', done: !done }]);
    const pending = app.sync();
    app.notes = [{ id: 'book', text: 'Chapter', done }];
    resolve([{ id: 'book', text: 'Chapter', cat: 'Book' }]);
    await pending;
    assert.equal(app.notes[0].done, done);
  }
});

test('old caches without completion and malformed caches still refresh normally', async () => {
  for (const initial of [[{ id: 1, text: 'Chapter' }], { invalid: true }, null]) {
    const app = mount(async () => [{ id: 1, text: 'Chapter', cat: 'Book' }], initial);
    await app.sync();
    assert.equal(app.notes[0].done, false);
  }
});
