const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
const source = html.slice(html.indexOf('let taskSaving=false;'), html.indexOf("document.addEventListener('keydown',e=>{if(e.key==='Enter'&&document.activeElement?.id==='taskInput')"));

function mount(fetch) {
  const elements = {
    taskInput: { value: '  Finish chapter  ' }, taskDue: { value: '2026-12-31' },
    taskTag: { value: 'book' }, taskAdd: { disabled: false },
    taskSaveStatus: { textContent: '' },
  };
  let refreshes = 0;
  const context = {
    document: { getElementById: id => elements[id] }, fetch,
    SB_URL: 'https://example.test', sbHeaders: {}, loadTasks() { refreshes++; },
  };
  vm.runInNewContext(source, context);
  return { elements, save: context.addTask, get refreshes() { return refreshes; } };
}

for (const failure of ['HTTP', 'network']) {
  test(`task draft survives ${failure} failure and can be retried`, async () => {
    let fail = true;
    const app = mount(async () => {
      if (fail && failure === 'network') throw new Error('Offline');
      return { ok: !fail };
    });
    await app.save();
    assert.equal(app.elements.taskInput.value, '  Finish chapter  ');
    assert.equal(app.elements.taskDue.value, '2026-12-31');
    assert.equal(app.elements.taskTag.value, 'book');
    assert.equal(app.elements.taskAdd.disabled, false);
    assert.match(app.elements.taskSaveStatus.textContent, /Could not save task/);
    assert.equal(app.refreshes, 0);
    fail = false;
    await app.save();
    assert.equal(app.elements.taskInput.value, '');
    assert.equal(app.elements.taskDue.value, '');
    assert.equal(app.elements.taskSaveStatus.textContent, 'Task saved.');
    assert.equal(app.refreshes, 1);
  });
}

for (const [field, value] of [['taskInput', 'Next chapter'], ['taskDue', '2027-01-01'], ['taskTag', 'design']]) {
  test(`pending task save prevents duplicates and preserves the whole draft when ${field} changes`, async () => {
    let resolve;
    const requests = [];
    const app = mount((url, options) => {
      requests.push({ url, options });
      return new Promise(done => { resolve = done; });
    });
    const pending = app.save();
    assert.equal(app.elements.taskAdd.disabled, true);
    await app.save();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://example.test/rest/v1/tasks');
    assert.equal(requests[0].options.method, 'POST');
    assert.deepEqual(JSON.parse(requests[0].options.body), {
      title: 'Finish chapter', status: 'todo', tag: 'book', due_date: '2026-12-31',
    });
    app.elements[field].value = value;
    const draft = ['taskInput', 'taskDue', 'taskTag'].map(id => app.elements[id].value);
    resolve({ ok: true });
    await pending;
    assert.deepEqual(['taskInput', 'taskDue', 'taskTag'].map(id => app.elements[id].value), draft);
    assert.equal(app.elements.taskAdd.disabled, false);
    assert.equal(app.refreshes, 1);
  });
}

test('blank tasks never submit and save feedback is accessible', async () => {
  const app = mount(() => assert.fail('Unexpected request'));
  app.elements.taskInput.value = '   ';
  await app.save();
  assert.equal(app.refreshes, 0);
  assert.match(html, /id="taskSaveStatus" role="status" aria-live="polite"/);
});

test('tasks without a due date save null and accept an empty success body', async () => {
  let saved;
  const app = mount(async (url, options) => {
    saved = JSON.parse(options.body);
    return { ok: true };
  });
  app.elements.taskDue.value = '';
  await app.save();
  assert.equal(saved.due_date, null);
  assert.equal(app.elements.taskInput.value, '');
  assert.equal(app.elements.taskAdd.disabled, false);
  assert.equal(app.refreshes, 1);
});
