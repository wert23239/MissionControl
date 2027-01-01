const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const source = html.slice(html.indexOf('function renderNotes('), html.indexOf('// Journal / Ta-da List'));

function mount(initial, filter) {
  let notes = initial;
  const tabs = { innerHTML: '' };
  const list = { innerHTML: '' };
  const search = { value: '' };
  const status = { textContent: '' };
  const context = {
    noteFilter: filter, getNotes: () => notes,
    document: { getElementById: id => ({ filterTabs: tabs, notesList: list, noteSearch: search, noteSearchStatus: status })[id] || null },
    inlineJsString: JSON.stringify, escapeHtml: text => String(text),
    catColors: {}, noteDeleting: new Set(), noteDeleteKey: note => note.text,
  };
  vm.runInNewContext(source, context);
  return { context, tabs, list, search, status, render: () => context.renderNotes(), set notes(value) { notes = value; } };
}

test('deleting the last note in a selected category falls back to All and shows remaining notes', () => {
  const app = mount([
    { text: 'Book note', cat: 'Book' },
    { text: 'Other note', cat: 'General' },
  ], 'Book');
  app.render();
  assert.match(app.list.innerHTML, /Book note/);
  assert.doesNotMatch(app.list.innerHTML, /Other note/);
  app.notes = [{ text: 'Other note', cat: 'General' }];
  app.render();
  assert.equal(app.context.noteFilter, 'All');
  assert.match(app.tabs.innerHTML, /class="filter-tab active"[^>]*>All/);
  assert.match(app.list.innerHTML, /Other note/);
  assert.doesNotMatch(app.list.innerHTML, /No notes yet/);
});

test('valid category selections persist, and deleting the final note leaves All selected', () => {
  const app = mount([{ text: 'Remaining book note', cat: 'Book' }], 'Book');
  app.render();
  assert.equal(app.context.noteFilter, 'Book');
  app.notes = [];
  app.render();
  assert.equal(app.context.noteFilter, 'All');
  assert.match(app.list.innerHTML, /No notes yet/);
});


test('search matches note text and categories case-insensitively within the active category', () => {
  const app = mount([
    { text: 'Plan the launch', cat: 'Book' },
    { text: 'Cover design', cat: 'Book' },
    { text: 'Launch website', cat: 'Website' },
  ], 'Book');
  app.search.value = '  LAUNCH  ';
  app.render();
  assert.match(app.list.innerHTML, /Plan the launch/);
  assert.doesNotMatch(app.list.innerHTML, /Cover design|Launch website/);
  assert.equal(app.status.textContent, '1 of 2 notes match.');
  app.search.value = 'book';
  app.render();
  assert.match(app.list.innerHTML, /Plan the launch/);
  assert.match(app.list.innerHTML, /Cover design/);
  assert.equal(app.status.textContent, '2 of 2 notes match.');
});

test('filtered note actions retain original storage indices rather than search-result positions', () => {
  const app = mount([
    { text: 'Other note', cat: 'General' },
    { text: 'Find this book', cat: 'Book' },
  ], 'All');
  app.search.value = 'find';
  app.render();
  assert.match(app.list.innerHTML, /deleteNote\(1,this\)/);
  assert.match(app.list.innerHTML, /toggleNote\(1,this\)/);
  assert.doesNotMatch(app.list.innerHTML, /deleteNote\(0,this\)/);
});

test('unmatched search has a recovery message without reflecting unsafe query markup', () => {
  const app = mount([{ text: 'Keep this', cat: 'General' }], 'All');
  app.search.value = '<img src=x onerror=alert(1)>';
  app.render();
  assert.match(app.list.innerHTML, /No matching notes/);
  assert.doesNotMatch(app.list.innerHTML, /<img|No notes yet/);
  assert.equal(app.status.textContent, '0 of 1 notes match.');
  assert.equal(app.context.noteFilter, 'All');
  app.search.value = '';
  app.render();
  assert.match(app.list.innerHTML, /Keep this/);
  assert.equal(app.status.textContent, '');
});
