const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
const source = html.slice(html.indexOf('const taskDeleting=new Set();'), html.indexOf('let taskSaving=false;')) +
  html.slice(html.indexOf('function renderTasks(){'), html.indexOf('// Book Progress Tracker'));
const tasks = [{ id: 'one', title: 'Finish chapter', status: 'todo', tag: 'book', due_date: '2026-12-26' }];
const response = value => ({ ok: true, json: async () => value });
function mount() {
  const elements = Object.fromEntries(['taskLoadStatus', 'taskLoadRetry', 'taskKanban', 'taskDailyTodo', 'taskStats']
    .map(id => [id, { textContent: '', innerHTML: '', hidden: true }]));
  const context = {
    document: { getElementById: id => elements[id] },
    fetch: async () => response(tasks), SB_URL: 'https://example.test', sbHeaders: {},
    localDateKey: () => '2026-12-26', stat: (label, count) => `${label}: ${count}`,
    inlineActionArg: JSON.stringify, escapeHtml: String, safeTagClass: String,
  };
  vm.runInNewContext(source, context);
  return { context, elements, cache: () => JSON.parse(vm.runInNewContext('JSON.stringify(tasksCache)', context)) };
}
for (const failure of ['HTTP', 'network', 'invalid JSON', 'non-array']) {
  test(`task board survives ${failure} refresh failure and retry recovers`, async () => {
    const app = mount();
    await app.context.loadTasks();
    const board = app.elements.taskKanban.innerHTML;
    const stats = app.elements.taskStats.innerHTML;
    const daily = app.elements.taskDailyTodo.innerHTML;
    app.context.fetch = async () => {
      if (failure === 'network') throw new Error('Offline');
      return { ok: failure !== 'HTTP', json: async () => {
        if (failure === 'invalid JSON') throw new SyntaxError('Invalid JSON');
        return { error: 'Unexpected response' };
      } };
    };
    await app.context.loadTasks();
    assert.deepEqual(app.cache(), tasks);
    assert.equal(app.elements.taskKanban.innerHTML, board);
    assert.equal(app.elements.taskStats.innerHTML, stats);
    assert.equal(app.elements.taskDailyTodo.innerHTML, daily);
    assert.match(app.elements.taskLoadStatus.textContent, /Showing the last loaded tasks/);
    assert.equal(app.elements.taskLoadRetry.hidden, false);
    app.context.fetch = async () => response([]);
    await app.context.loadTasks();
    assert.deepEqual(app.cache(), []);
    assert.equal(app.elements.taskLoadStatus.textContent, '');
    assert.equal(app.elements.taskLoadRetry.hidden, true);
    assert.match(app.elements.taskKanban.innerHTML, /Todo \(0\)/);
    assert.equal(app.elements.taskDailyTodo.innerHTML, '');
  });
}
test('initial offline load does not claim there are zero tasks', async () => {
  const app = mount();
  app.context.fetch = async () => { throw new Error('Offline'); };
  await app.context.loadTasks();
  assert.match(app.elements.taskKanban.innerHTML, /Tasks could not be loaded/);
  assert.equal(app.elements.taskStats.innerHTML, '');
  assert.match(html, /id="taskLoadStatus" role="status" aria-live="polite"/);
  assert.match(html, /id="taskLoadRetry" onclick="loadTasks\(\)"/);
});
test('older response cannot replace newer tasks after asynchronous JSON parsing', async () => {
  const app = mount();
  let resolveBody, parsing;
  const started = new Promise(resolve => { parsing = resolve; });
  app.context.fetch = async () => ({ ok: true, json: () => {
    parsing();
    return new Promise(resolve => { resolveBody = resolve; });
  } });
  const older = app.context.loadTasks();
  await started;
  app.context.fetch = async () => response(tasks);
  await app.context.loadTasks();
  resolveBody([]);
  await older;
  assert.deepEqual(app.cache(), tasks);
});
test('superseded failures cannot overwrite current successful board feedback', async () => {
  const app = mount();
  let reject;
  app.context.fetch = () => new Promise((resolve, fail) => { reject = fail; });
  const older = app.context.loadTasks();
  app.context.fetch = async () => response(tasks);
  await app.context.loadTasks();
  reject(new Error('Offline'));
  await older;
  assert.deepEqual(app.cache(), tasks);
  assert.equal(app.elements.taskLoadStatus.textContent, '');
  assert.equal(app.elements.taskLoadRetry.hidden, true);
});
