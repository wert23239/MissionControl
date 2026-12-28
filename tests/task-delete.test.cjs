const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
const source = 'const taskDeleting=new Set();\n' +
  html.slice(html.indexOf('async function sbDelete('), html.indexOf('async function sbUpdate(')) +
  html.slice(html.indexOf('async function deleteTask('), html.indexOf('function renderTasks(){'));
function mount(fetch) {
  const status = { textContent: '' };
  const button = { disabled: false };
  const replacement = { disabled: true, dataset: { taskDeleteId: 'task-1' } };
  const other = { disabled: true, dataset: { taskDeleteId: 'task-2' } };
  let reloads = 0, confirmations = 0;
  const context = {
    document: { getElementById: () => status, querySelectorAll: () => [replacement, other] },
    fetch, SB_URL: 'https://example.test', sbHeaders: {},
    confirm: () => { confirmations++; return true; },
    loadTasks: () => { reloads++; },
  };
  vm.runInNewContext(source, context);
  return { context, status, button, replacement, other,
    remove: (id = 'task-1') => context.deleteTask(id, button),
    get reloads() { return reloads; }, get confirmations() { return confirmations; } };
}
for (const failure of ['HTTP rejection', 'network error']) {
  test(`task deletion preserves board on ${failure} and allows retry`, async () => {
    let fail = true;
    const app = mount(async () => {
      if (!fail) return { ok: true };
      if (failure === 'network error') throw new Error('Offline');
      return { ok: false, status: 403 };
    });
    await app.remove();
    assert.match(app.status.textContent, /Could not delete task.*task is kept/);
    assert.equal(app.reloads, 0);
    assert.equal(app.button.disabled, false);
    fail = false;
    await app.remove();
    assert.equal(app.status.textContent, 'Task deleted.');
    assert.equal(app.reloads, 1);
  });
}
test('pending duplicate deletion prompts and sends only once, including string/numeric aliases', async () => {
  let resolve, requests = 0;
  const app = mount(() => { requests++; return new Promise(done => { resolve = done; }); });
  const pending = app.remove(12);
  assert.equal(app.button.disabled, true);
  await app.remove('12');
  assert.equal(requests, 1);
  assert.equal(app.confirmations, 1);
  resolve({ ok: true });
  await pending;
  assert.equal(app.button.disabled, false);
  assert.equal(app.reloads, 1);
});
test('cancelling confirmation leaves board and feedback unchanged', async () => {
  const app = mount(() => { throw new Error('Must not send'); });
  app.context.confirm = () => false;
  await app.remove();
  assert.equal(app.status.textContent, '');
  assert.equal(app.reloads, 0);
  assert.equal(app.button.disabled, false);
});
test('UUID and reserved characters remain a single encoded ID query value', async () => {
  let url;
  const app = mount(async value => { url = value; return { ok: true }; });
  await app.remove('123e4567-e89b-12d3-a456-426614174000&other=eq.1');
  assert.equal(url, 'https://example.test/rest/v1/tasks?id=eq.123e4567-e89b-12d3-a456-426614174000%26other%3Deq.1');
});
test('completion re-enables replacement controls without touching another task', async () => {
  const app = mount(async () => ({ ok: true }));
  await app.remove();
  assert.equal(app.replacement.disabled, false);
  assert.equal(app.other.disabled, true);
  assert.match(html, /id="taskDeleteStatus" role="status" aria-live="polite"/);
  assert.match(html, /<button aria-label="Delete task" data-task-delete-id=/);
  assert.match(html, /taskDeleting.has\(String\(t.id\)\)/);
});
test('deletion remains safe without mounted status or originating button', async () => {
  const app = mount(async () => ({ ok: true }));
  app.context.document.getElementById = () => null;
  await app.context.deleteTask('task-1');
  assert.equal(app.reloads, 1);
});
