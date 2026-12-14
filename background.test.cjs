const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function setup() {
  let now = 0, next = 0;
  const timers = new Map();
  const event = () => ({ addListener(fn) { this.fire = fn; } });
  const calls = [];
  let tabs = [{ id: 1, windowId: 1, groupId: -1, pinned: false }, { id: 100, windowId: 1, groupId: -1, pinned: true }];
  const groups = [];
  let savedSettings;
  const chrome = {
    storage: {
      local: {
        get: async () => ({ groupSettings: savedSettings }),
        set: async ({ groupSettings }) => {
          const oldValue = savedSettings;
          savedSettings = groupSettings;
          chrome.storage.onChanged.fire({ groupSettings: { oldValue, newValue: groupSettings } }, 'local');
        }
      },
      onChanged: event()
    },
    runtime: { onInstalled: event(), onStartup: event() },
    windows: { WINDOW_ID_NONE: -1, onRemoved: event(), getAll: async () => [{ id: 1 }] },
    tabs: {
      onCreated: event(), onUpdated: event(), onAttached: event(),
      onDetached: event(), onRemoved: event(),
      query: async ({ windowId }) => tabs.filter(t => t.windowId === windowId),
      ungroup: async ids => {
        for (const tab of tabs.filter(tab => ids.includes(tab.id))) {
          tab.groupId = -1;
          chrome.tabs.onUpdated.fire(tab.id, { groupId: -1 }, tab);
        }
      },
      group: async options => {
        calls.push(options);
        const id = options.groupId ?? 10;
        if (!groups.some(g => g.id === id)) groups.push({ id, windowId: 1 });
        tabs.filter(t => options.tabIds.includes(t.id)).forEach(t => t.groupId = id);
        return id;
      }
    },
    tabGroups: {
      onUpdated: event(),
      onRemoved: event(),
      query: async ({ windowId, title }) => groups.filter(g => g.windowId === windowId && (!title || g.title === title)),
      update: async (id, props) => Object.assign(groups.find(g => g.id === id), props)
    }
  };
  vm.runInNewContext(fs.readFileSync('settings.js', 'utf8') + '\n' + fs.readFileSync('background.js', 'utf8'), {
    importScripts() {},
    chrome, console: { warn() {} }, Date: { now: () => now },
    setTimeout(fn, delay) { timers.set(++next, { fn, at: now + delay }); return next; },
    clearTimeout(id) { timers.delete(id); }
  });
  async function flush() { for (let i = 0; i < 30; i++) await Promise.resolve(); }
  async function tick() {
    const entry = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
    if (!entry) return false;
    timers.delete(entry[0]); now = entry[1].at; entry[1].fn(); await flush(); return true;
  }
  return { chrome, calls, tabs, groups, timers, tick, flush };
}

test('bursts combine into one scan and skip pinned/grouped tabs', async () => {
  const h = setup();
  h.tabs.push({ id: 2, windowId: 1, groupId: -1, pinned: true }, { id: 3, windowId: 1, groupId: 99 });
  for (let i = 0; i < 20; i++) h.chrome.tabs.onCreated.fire({ windowId: 1 });
  assert.equal(h.timers.size, 1);
  await h.tick();
  assert.deepEqual(Array.from(h.calls[0].tabIds), [1]);
  assert.equal(h.calls.length, 1);
});

test('events during a scan cause a fresh pass', async () => {
  const h = setup();
  let release;
  const query = h.chrome.tabs.query;
  h.chrome.tabs.query = () => new Promise(resolve => { release = resolve; });
  h.chrome.tabs.onCreated.fire({ windowId: 1 });
  await h.tick();
  h.chrome.tabs.onCreated.fire({ windowId: 1 });
  h.chrome.tabs.query = query;
  release(h.tabs);
  await h.flush();
  assert.equal(h.calls.length, 0);
  await h.tick();
  assert.equal(h.calls.length, 1);
});

test('failed grouping retries with fresh tabs and stops after three retries', async () => {
  const h = setup();
  let attempts = 0;
  h.chrome.tabs.group = async () => { attempts++; throw Error('busy'); };
  h.chrome.tabs.onCreated.fire({ windowId: 1 });
  while (await h.tick()) {}
  assert.equal(attempts, 4);
  assert.equal(h.timers.size, 0);
});

test('transient failure recovers and includes newly queried tab IDs', async () => {
  const h = setup();
  const group = h.chrome.tabs.group;
  h.chrome.tabs.group = async () => { throw Error('busy'); };
  h.chrome.tabs.onCreated.fire({ windowId: 1 });
  await h.tick();
  h.tabs[0].id = 7;
  h.chrome.tabs.group = group;
  await h.tick();
  assert.deepEqual(Array.from(h.calls[0].tabIds), [7]);
});

test('failed group naming retries without creating another group', async () => {
  const h = setup();
  const update = h.chrome.tabGroups.update;
  h.chrome.tabGroups.update = async () => { throw Error('busy'); };
  h.chrome.tabs.onCreated.fire({ windowId: 1 });
  await h.tick();
  h.chrome.tabGroups.update = update;
  await h.tick();
  assert.equal(h.calls.length, 1);
  assert.equal(h.groups[0].title, 'NOTAB');
});

test('closing one window cancels its pending work without affecting another', async () => {
  const h = setup();
  h.tabs.push({ id: 2, windowId: 2, groupId: -1 }, { id: 101, windowId: 2, groupId: -1, pinned: true });
  h.chrome.tabs.onCreated.fire({ windowId: 1 });
  h.chrome.tabs.onCreated.fire({ windowId: 2 });
  h.chrome.tabs.onRemoved.fire(1, { windowId: 1, isWindowClosing: true });
  h.chrome.tabs.onUpdated.fire(1, { groupId: -1 }, { windowId: 1 });
  await h.tick();
  assert.equal(h.calls.length, 1);
  assert.deepEqual(Array.from(h.calls[0].tabIds), [2]);
});

test('removing a group alone does not recreate it', async () => {
  const h = setup();
  h.chrome.tabGroups.onRemoved.fire({ windowId: 1 });
  assert.equal(h.timers.size, 0);
});

test('window closure invalidates an in-flight scan', async () => {
  const h = setup();
  let release;
  h.chrome.tabs.query = () => new Promise(resolve => { release = resolve; });
  h.chrome.tabs.onCreated.fire({ windowId: 1 });
  await h.tick();
  h.chrome.tabs.onRemoved.fire(1, { windowId: 1, isWindowClosing: true });
  release(h.tabs);
  await h.flush();
  assert.equal(h.calls.length, 0);
  assert.equal(h.timers.size, 0);
});

test('saved name and color apply to new groups', async () => {
  const h = setup();
  await h.chrome.storage.local.set({ groupSettings: { name: 'Inbox', color: 'blue' } });
  await h.flush();
  await h.tick();
  assert.equal(h.groups[0].title, 'Inbox');
  assert.equal(h.groups[0].color, 'blue');
});

test('settings update existing groups even with no ungrouped tabs', async () => {
  const h = setup();
  h.chrome.tabs.onCreated.fire({ windowId: 1 });
  await h.tick();
  h.groups[0].collapsed = true;
  h.groups.push({ id: 20, windowId: 1, title: 'Work', color: 'red' });
  await h.chrome.storage.local.set({ groupSettings: { name: 'Inbox', color: 'green' } });
  await h.flush();
  await h.tick();
  assert.equal(h.groups[0].title, 'Inbox');
  assert.equal(h.groups[0].color, 'green');
  assert.equal(h.groups[0].collapsed, true);
  assert.equal(h.groups[1].title, 'Work');
  assert.equal(h.calls.length, 1);
});

test('invalid saved settings fall back to defaults', async () => {
  const h = setup();
  await h.chrome.storage.local.set({ groupSettings: { name: '  ', color: 'invalid' } });
  await h.flush();
  await h.tick();
  assert.equal(h.groups[0].title, 'NOTAB');
  assert.equal(h.groups[0].color, 'grey');
});

test('dragged-out lone tab stays ungrouped; adding a second tab enables grouping', async () => {
  const h = setup();
  h.tabs.splice(1);
  h.chrome.tabs.onAttached.fire(1, { newWindowId: 1 });
  await h.tick();
  assert.equal(h.calls.length, 0);
  h.tabs.push({ id: 2, windowId: 1, groupId: -1 });
  h.chrome.tabs.onCreated.fire(h.tabs[1]);
  await h.tick();
  assert.deepEqual(Array.from(h.calls[0].tabIds), [1, 2]);
});

for (const event of ['close', 'detach']) {
  test(`last managed tab is ungrouped after another tab ${event}`, async () => {
    const h = setup();
    h.chrome.tabs.onCreated.fire(h.tabs[0]);
    await h.tick();
    h.tabs.splice(1);
    if (event === 'close') h.chrome.tabs.onRemoved.fire(100, { windowId: 1, isWindowClosing: false });
    else h.chrome.tabs.onDetached.fire(100, { oldWindowId: 1 });
    await h.tick();
    assert.equal(h.tabs[0].groupId, -1);
    await h.tick();
    assert.equal(h.calls.length, 1);
  });
}

test('a browser-created replacement lone tab is not regrouped', async () => {
  const h = setup();
  h.tabs.splice(0, h.tabs.length, { id: 9, windowId: 1, groupId: -1 });
  h.chrome.tabs.onCreated.fire(h.tabs[0]);
  h.chrome.tabGroups.onRemoved.fire({ windowId: 1 });
  await h.tick();
  assert.equal(h.calls.length, 0);
});

test('existing lone managed tabs are repaired on startup, other groups are untouched', async () => {
  for (const title of ['NOTAB', 'Work']) {
    const h = setup();
    h.tabs.splice(1);
    h.tabs[0].groupId = 10;
    h.groups.push({ id: 10, windowId: 1, title, color: 'grey' });
    h.chrome.runtime.onStartup.fire();
    await h.flush();
    await h.tick();
    assert.equal(h.tabs[0].groupId, title === 'NOTAB' ? -1 : 10);
  }
});

test('collapsed NOTAB leaves fallback tab outside and groups it after expansion', async () => {
  const h = setup();
  h.tabs[0].groupId = 10;
  h.tabs[1].pinned = false;
  h.tabs[1].active = true;
  h.groups.push({ id: 10, windowId: 1, title: 'NOTAB', color: 'grey', collapsed: true });
  h.chrome.tabs.onCreated.fire(h.tabs[1]);
  await h.tick();
  assert.equal(h.calls.length, 0);
  assert.equal(h.tabs[1].groupId, -1);
  assert.equal(h.groups[0].collapsed, true);
  h.groups[0].collapsed = false;
  h.chrome.tabGroups.onUpdated.fire(h.groups[0]);
  await h.tick();
  assert.deepEqual(Array.from(h.calls[0].tabIds), [100]);
});

test('collapse during an in-flight scan prevents grouping from a stale snapshot', async () => {
  const h = setup();
  h.groups.push({ id: 10, windowId: 1, title: 'NOTAB', color: 'grey', collapsed: false });
  let release;
  const query = h.chrome.tabs.query;
  h.chrome.tabs.query = () => new Promise(resolve => { release = resolve; });
  h.chrome.tabs.onCreated.fire(h.tabs[0]);
  await h.tick();
  h.groups[0].collapsed = true;
  h.chrome.tabGroups.onUpdated.fire(h.groups[0]);
  h.chrome.tabs.query = query;
  release(h.tabs);
  await h.flush();
  await h.tick();
  assert.equal(h.calls.length, 0);
});
