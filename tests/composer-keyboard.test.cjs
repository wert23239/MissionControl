const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
for (const [id, action] of [
  ['noteInput', 'addNote'], ['journalInput', 'addJournalEntry'],
  ['taskInput', 'addTask'], ['calEvent', 'addCal'],
]) {
  function mount() {
    let handler;
    let calls = 0;
    const document = {
      activeElement: { id },
      addEventListener(type, listener) { handler = listener; },
    };
    const source = html.split('\n').find(line => line.startsWith("document.addEventListener('keydown'") && line.includes(`id==='${id}'`));
    assert.ok(source, `${id} keyboard handler exists`);
    vm.runInNewContext(source, { document, [action]: () => calls++ });
    return { handler, document, get calls() { return calls; } };
  }

  test(`${id}: IME confirmation Enter never saves an unfinished draft`, () => {
    const app = mount();
    app.handler({ key: 'Enter', isComposing: true });
    app.handler({ key: 'Enter', isComposing: false, keyCode: 229 });
    assert.equal(app.calls, 0);
    // A subsequent intentional Enter still submits exactly once.
    app.handler({ key: 'Enter', isComposing: false, keyCode: 13 });
    assert.equal(app.calls, 1);
  });

  test(`${id}: unrelated keys and unfocused composers never submit`, () => {
    const app = mount();
    app.handler({ key: 'a' });
    app.document.activeElement = { id: 'otherInput' };
    app.handler({ key: 'Enter' });
    app.document.activeElement = null;
    app.handler({ key: 'Enter' });
    assert.equal(app.calls, 0);
  });
}
