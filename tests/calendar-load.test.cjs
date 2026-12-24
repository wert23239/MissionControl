const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const loadSource = html.slice(html.indexOf('let calCache=[];'), html.indexOf('let calSaving=false;'));
const renderSource = html.slice(html.indexOf('function renderCal(){'), html.indexOf('// Month Grid Calendar'));
const gridSource = html.slice(html.indexOf('let calGridMonth='), html.indexOf('function calGridClickDay('));
function mount() {
  const elements = { calLoadStatus: { textContent: '' }, calList: { innerHTML: '' }, calMonthGrid: { innerHTML: '' } };
  const context = {
    document: { getElementById: id => elements[id] },
    SB_URL: 'https://example.test', sbHeaders: {},
    fetch: async () => ({ ok: true, json: async () => [] }),
    escapeHtml: value => String(value), inlineActionArg: JSON.stringify,
    localDateKey: () => '2026-11-11',
  };
  vm.runInNewContext(loadSource + renderSource + gridSource + '\ncalGridMonth=10;calGridYear=2026;', context);
  return { context, elements, cache: () => JSON.parse(vm.runInNewContext('JSON.stringify(calCache)', context)) };
}

for (const failure of ['HTTP', 'network', 'invalid JSON', 'non-array']) {
  test(`calendar refresh retains loaded events after ${failure} failure, then recovers`, async () => {
    const app = mount();
    const dinner = [{ id: 'event-1', date: '2026-11-10', event: 'Dinner' }];
    app.context.fetch = async () => ({ ok: true, json: async () => dinner });
    await app.context.loadCalFromSupabase();
    app.context.fetch = async () => {
      if (failure === 'network') throw new Error('offline');
      return { ok: failure !== 'HTTP', status: 503, json: async () => {
        if (failure === 'invalid JSON') throw new SyntaxError('bad JSON');
        return { error: 'unexpected payload' };
      } };
    };
    await app.context.loadCalFromSupabase();
    app.context.renderCal();
    assert.deepEqual(app.cache(), dinner);
    assert.match(app.elements.calList.innerHTML, /Dinner/);
    assert.match(app.elements.calLoadStatus.textContent, /Could not refresh/);
    app.context.fetch = async () => ({ ok: true, json: async () => [] });
    await app.context.loadCalFromSupabase();
    app.context.renderCal();
    assert.deepEqual(app.cache(), []);
    assert.equal(app.elements.calLoadStatus.textContent, '');
    assert.match(app.elements.calList.innerHTML, /No events yet/);
  });
}

test('initial offline load does not falsely report an empty calendar', async () => {
  const app = mount();
  app.context.fetch = async () => { throw new Error('offline'); };
  await app.context.loadCalFromSupabase();
  app.context.renderCal();
  assert.match(app.elements.calList.innerHTML, /Events could not be loaded/);
  assert.doesNotMatch(app.elements.calList.innerHTML, /No events yet/);
});

test('load completion is safe when Calendar is not mounted', async () => {
  const app = mount();
  app.context.document.getElementById = () => null;
  await app.context.loadCalFromSupabase();
  assert.deepEqual(app.cache(), []);
});

test('calendar refresh updates month-grid markers and same-day counts without changing the viewed month', async () => {
  const app = mount();
  const events = [
    { id: 'one', date: '2026-11-12', event: 'Lunch' },
    { id: 'two', date: '2026-11-12', event: 'Dinner' },
  ];
  app.context.fetch = async () => ({ ok: true, json: async () => events });
  await app.context.loadCalFromSupabase();
  app.context.renderCal();
  assert.match(app.elements.calMonthGrid.innerHTML, /calGridClickDay\('2026-11-12'\)/);
  assert.match(app.elements.calMonthGrid.innerHTML, />2<\/div>/);
  assert.match(app.elements.calMonthGrid.innerHTML, /November 2026/);
});

test('deleting the last event clears its month-grid marker as well as the list', async () => {
  const app = mount();
  let events = [{ id: 'one', date: '2026-11-12', event: 'Lunch' }];
  app.context.fetch = async () => ({ ok: true, json: async () => events });
  await app.context.loadCalFromSupabase();
  app.context.renderCal();
  assert.match(app.elements.calMonthGrid.innerHTML, /calGridClickDay/);
  events = [];
  await app.context.loadCalFromSupabase();
  app.context.renderCal();
  assert.doesNotMatch(app.elements.calMonthGrid.innerHTML, /calGridClickDay/);
  assert.match(app.elements.calList.innerHTML, /No events yet/);
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const response = events => ({ ok: true, json: async () => events });
const currentEvents = [{ id: 'current', date: '2026-11-12', event: 'Current event' }];
const staleEvents = [{ id: 'deleted', date: '2026-11-13', event: 'Deleted event' }];

test('older calendar refresh cannot restore deleted events or grid markers', async () => {
  const app = mount();
  const older = deferred();
  app.context.fetch = () => older.promise;
  const pending = app.context.loadCalFromSupabase();
  app.context.fetch = async () => response(currentEvents);
  await app.context.loadCalFromSupabase();
  older.resolve(response(staleEvents));
  await pending;
  app.context.renderCal();
  assert.deepEqual(app.cache(), currentEvents);
  assert.match(app.elements.calList.innerHTML, /Current event/);
  assert.doesNotMatch(app.elements.calList.innerHTML, /Deleted event/);
  assert.doesNotMatch(app.elements.calMonthGrid.innerHTML, /calGridClickDay\('2026-11-13'\)/);
});

test('superseded calendar JSON parsing cannot overwrite the latest events', async () => {
  const app = mount();
  const body = deferred();
  const parsing = deferred();
  app.context.fetch = async () => ({ ok: true, json: () => { parsing.resolve(); return body.promise; } });
  const pending = app.context.loadCalFromSupabase();
  await parsing.promise;
  app.context.fetch = async () => response(currentEvents);
  await app.context.loadCalFromSupabase();
  body.resolve(staleEvents);
  await pending;
  assert.deepEqual(app.cache(), currentEvents);
});

test('older calendar failure cannot show retry feedback after a newer success', async () => {
  const app = mount();
  const older = deferred();
  app.context.fetch = () => older.promise;
  const pending = app.context.loadCalFromSupabase();
  app.context.fetch = async () => response(currentEvents);
  await app.context.loadCalFromSupabase();
  older.reject(new Error('Offline'));
  await pending;
  assert.deepEqual(app.cache(), currentEvents);
  assert.equal(app.elements.calLoadStatus.textContent, '');
});

test('older calendar success cannot clear the latest failure feedback', async () => {
  const app = mount();
  const older = deferred();
  app.context.fetch = () => older.promise;
  const pending = app.context.loadCalFromSupabase();
  app.context.fetch = async () => ({ ok: false, status: 503 });
  await app.context.loadCalFromSupabase();
  older.resolve(response(staleEvents));
  await pending;
  assert.deepEqual(app.cache(), []);
  assert.match(app.elements.calLoadStatus.textContent, /Could not refresh events/);
  app.context.renderCal();
  assert.match(app.elements.calList.innerHTML, /Events could not be loaded/);
});
