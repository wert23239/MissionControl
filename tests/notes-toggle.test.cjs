const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const source = html.slice(html.indexOf('function toggleNote('), html.indexOf('\nfunction renderNotes('));

function mount(done) {
  let stored = [{ id: 'book-note', text: 'Finish chapter', cat: 'Book', done }];
  let blocked = true;
  let renders = 0;
  const status = { textContent: '' };
  const checkbox = { checked: !done };
  const context = {
    getNotes: () => structuredClone(stored),
    saveNotes(notes) {
      if (blocked) throw new Error('Storage unavailable');
      stored = structuredClone(notes);
    },
    document: { getElementById: () => status },
    renderNotes() { renders++; },
  };
  vm.runInNewContext(source, context);
  return {
    toggle: (index = 0) => context.toggleNote(index, checkbox),
    unblock() { blocked = false; },
    checkbox, status,
    get notes() { return stored; },
    get renders() { return renders; },
  };
}

for (const done of [false, true]) {
  test(`failed ${done ? 'uncheck' : 'check'} restores the persisted checkbox and allows retry`, () => {
    const app = mount(done);
    assert.doesNotThrow(() => app.toggle());
    assert.equal(app.checkbox.checked, done);
    assert.equal(app.notes[0].done, done);
    assert.equal(app.renders, 0, 'keep the focused checkbox mounted on failure');
    assert.match(app.status.textContent, /Could not save checklist change/);
    app.unblock();
    app.checkbox.checked = !done;
    app.toggle();
    assert.equal(app.notes[0].done, !done);
    assert.equal(app.renders, 1);
    assert.match(app.status.textContent, /saved in this browser/);
  });
}

test('missing notes do not crash checklist changes or overwrite save feedback', () => {
  const app = mount(false);
  app.status.textContent = 'Existing feedback';
  assert.doesNotThrow(() => app.toggle(20));
  assert.equal(app.renders, 0);
  assert.equal(app.status.textContent, 'Existing feedback');
});

test('rendered checkboxes supply the control for rollback and use the live save status', () => {
  assert.ok(html.includes('onchange="toggleNote(${idx},this)"'));
  assert.match(html, /id="noteSaveStatus" role="status" aria-live="polite"/);
});
