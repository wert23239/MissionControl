const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
const source = 'const taskMoving=new Set();\n' +
  html.slice(html.indexOf('async function sbUpdate('), html.indexOf('\n', html.indexOf('async function sbUpdate('))) +
  html.slice(html.indexOf('async function advanceTask('), html.indexOf('async function deleteTask('));
function mount(status = 'todo', id = 'task-1') {
  const feedback = { textContent: '' };
  const task = { id, status };
  let reloads = 0;
  const pendingRenders = [];
  const context = {
    tasksCache: [task], document: { getElementById: () => feedback },
    SB_URL: 'https://example.test', sbHeaders: {},
    fetch: async () => ({ ok: true }),
    loadTasks: async () => { reloads++; },
    renderTasks: () => pendingRenders.push(vm.runInNewContext('taskMoving.size', context)),
  };
  vm.runInNewContext(source, context);
  return { context, task, feedback, pendingRenders, get reloads() { return reloads; } };
}
for (const failure of ['HTTP', 'network']) {
  for (const action of ['advanceTask', 'revertTask']) {
    test(`${action} preserves status on ${failure} failure and permits retry`, async () => {
      const app = mount('in_progress');
      app.context.fetch = async () => {
        if (failure === 'network') throw new Error('Offline');
        return { ok: false };
      };
      await app.context[action]('task-1');
      assert.equal(app.task.status, 'in_progress');
      assert.equal(app.reloads, 0);
      assert.match(app.feedback.textContent, /Could not move task.*unchanged.*try again/);
      assert.deepEqual(app.pendingRenders, [1, 0]);
      app.context.fetch = async () => ({ ok: true });
      await app.context[action]('task-1');
      assert.equal(app.reloads, 1);
      assert.equal(app.feedback.textContent, 'Task updated.');
    });
  }
}
test('pending movement blocks both directions and ID aliases until refresh finishes', async () => {
  const app = mount('in_progress', 12);
  let resolve, finishRefresh, requests = 0;
  app.context.fetch = () => { requests++; return new Promise(done => { resolve = done; }); };
  app.context.loadTasks = () => new Promise(done => { finishRefresh = done; });
  const pending = app.context.advanceTask(12);
  await app.context.revertTask('12');
  await app.context.advanceTask('12');
  assert.equal(requests, 1);
  resolve({ ok: true });
  await Promise.resolve();
  await Promise.resolve();
  await app.context.revertTask(12);
  assert.equal(requests, 1);
  finishRefresh();
  await pending;
  assert.deepEqual(app.pendingRenders, [1, 0]);
});
test('transitions encode IDs and set or clear completion timestamps', async () => {
  for (const [status, action, expected] of [
    ['todo', 'advanceTask', 'in_progress'], ['in_progress', 'advanceTask', 'done'],
    ['done', 'revertTask', 'in_progress'], ['in_progress', 'revertTask', 'todo'],
  ]) {
    const id = 'uuid&other=eq.1';
    const app = mount(status, id);
    let request;
    app.context.fetch = async (url, options) => { request = { url, options }; return { ok: true }; };
    await app.context[action](id);
    assert.equal(request.url, 'https://example.test/rest/v1/tasks?id=eq.uuid%26other%3Deq.1');
    const patch = JSON.parse(request.options.body);
    assert.equal(patch.status, expected);
    if (expected === 'done') assert.ok(Number.isFinite(Date.parse(patch.completed_at)));
    else assert.equal(patch.completed_at, null);
  }
});
test('boundary, unknown, and missing tasks do not send updates', async () => {
  for (const [status, action, id] of [
    ['todo', 'revertTask', 'task-1'], ['done', 'advanceTask', 'task-1'],
    ['unknown', 'advanceTask', 'task-1'], ['todo', 'advanceTask', 'missing'],
  ]) {
    const app = mount(status);
    app.context.fetch = () => { throw new Error('Must not send'); };
    await app.context[action](id);
    assert.equal(app.reloads, 0);
    assert.deepEqual(app.pendingRenders, []);
  }
});
test('task movement uses keyboard-accessible buttons and live feedback', () => {
  assert.match(html, /id="taskMoveStatus" role="status" aria-live="polite"/);
  assert.equal((html.match(/<button aria-label="Advance task"/g) || []).length, 2);
  assert.match(html, /<button aria-label="Move task back"/);
  assert.equal((html.match(/taskMoving.has\(String\(t.id\)\)/g) || []).length, 3);
});
