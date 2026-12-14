importScripts("settings.js");
const previousTitles = new Set();
const SCAN_DELAY = 150;
const CLOSE_DELAY = 600;
const RETRY_DELAYS = [250, 500, 1000];

// Each window has one timer and at most one running scan.
const windows = new Map();
const closingWindows = new Set();

function stateFor(windowId) {
  if (windowId === undefined || windowId === chrome.windows.WINDOW_ID_NONE ||
      closingWindows.has(windowId)) return null;
  if (!windows.has(windowId)) {
    windows.set(windowId, {
      timer: null, running: false, dirty: false, revision: 0,
      retries: 0, quietUntil: 0, pendingGroup: null
    });
  }
  return windows.get(windowId);
}

function arm(windowId, state, delay = SCAN_DELAY) {
  clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    state.timer = null;
    void scan(windowId, state);
  }, Math.max(delay, state.quietUntil - Date.now()));
}

function schedule(windowId) {
  const state = stateFor(windowId);
  if (!state) return;
  state.dirty = true;
  state.revision++;
  state.retries = 0;
  if (!state.running) arm(windowId, state);
}

function isGroupable(tab) {
  return tab.id !== undefined && tab.groupId === -1 && !tab.pinned;
}

async function scan(windowId, state) {
  if (windows.get(windowId) !== state || closingWindows.has(windowId)) return;
  state.running = true;
  state.dirty = false;
  const revision = state.revision;
  const current = () => windows.get(windowId) === state &&
    !closingWindows.has(windowId) && state.revision === revision;
  let retryDelay = SCAN_DELAY;
  try {
    const stored = await chrome.storage.local.get("groupSettings");
    const settings = normalizeSettings(stored.groupSettings);
    if (!current()) return;
    // Retry naming a group if creation succeeded but its update failed.
    if (state.pendingGroup !== null) {
      const groups = await chrome.tabGroups.query({ windowId });
      if (!current()) return;
      if (groups.some(group => group.id === state.pendingGroup)) {
        await chrome.tabGroups.update(state.pendingGroup, {
          title: settings.name, color: settings.color
        });
      }
      state.pendingGroup = null;
      if (!current()) return;
    }
    const allGroups = await chrome.tabGroups.query({ windowId });
    if (!current()) return;
    const groups = allGroups.filter(group =>
      group.title === settings.name || previousTitles.has(group.title));
    for (const group of groups) {
      if (group.title !== settings.name || group.color !== settings.color) {
        await chrome.tabGroups.update(group.id, { title: settings.name, color: settings.color });
        if (!current()) return;
      }
    }
    if (!current()) return;
    // Read tabs immediately before mutation, rather than retrying stale tab IDs.
    const tabs = await chrome.tabs.query({ windowId, windowType: "normal" });
    if (!current()) return;
    // Keep the last tab outside our group so its close button can close the window.
    // Never ungroup a lone tab belonging to a user-created group.
    if (tabs.length <= 1) {
      const tab = tabs[0];
      if (tab && tab.id !== undefined && groups.some(group => group.id === tab.groupId)) {
        await chrome.tabs.ungroup([tab.id]);
      }
      return;
    }
    // Adding an active tab to a collapsed group can expand it again. Leave
    // tabs outside until the user expands the destination group, including
    // the browser's fallback new tab when every group is collapsed.
    if (groups.length && groups[0].collapsed) return;
    const tabIds = tabs.filter(isGroupable).map(tab => tab.id);
    if (!tabIds.length) return;
    if (groups.length) {
      await chrome.tabs.group({ tabIds, groupId: groups[0].id });
    } else {
      const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
      state.pendingGroup = groupId;
      if (!current()) return;
      await chrome.tabGroups.update(groupId, {
        title: settings.name, color: settings.color
      });
      state.pendingGroup = null;
    }
    state.retries = 0;
  } catch (error) {
    if (current()) {
      if (state.retries < RETRY_DELAYS.length) {
        retryDelay = RETRY_DELAYS[state.retries++];
        state.dirty = true;
      } else {
        console.warn("NOTAB Auto Group: retries exhausted", error);
      }
    }
  } finally {
    state.running = false;
    if (windows.get(windowId) === state && state.dirty) {
      arm(windowId, state, retryDelay);
    }
  }
}

function stopWindow(windowId) {
  closingWindows.add(windowId);
  const state = windows.get(windowId);
  if (state) clearTimeout(state.timer);
  windows.delete(windowId);
}

function pauseForRemoval(windowId) {
  const state = windows.get(windowId);
  if (!state) return;
  // Invalidate snapshots and let a close-tabs burst finish before pending work.
  state.revision++;
  state.quietUntil = Date.now() + CLOSE_DELAY;
  if (state.running) state.dirty = true;
  if (state.timer !== null) arm(windowId, state, CLOSE_DELAY);
}

async function scheduleAllWindows(attempt = 0) {
  try {
    const all = await chrome.windows.getAll({ windowTypes: ["normal"] });
    for (const win of all) schedule(win.id);
  } catch (error) {
    if (attempt < RETRY_DELAYS.length) {
      setTimeout(() => void scheduleAllWindows(attempt + 1), RETRY_DELAYS[attempt]);
    } else {
      console.warn("NOTAB Auto Group: could not enumerate windows", error);
    }
  }
}

chrome.runtime.onInstalled.addListener(() => void scheduleAllWindows());
chrome.runtime.onStartup.addListener(() => void scheduleAllWindows());
chrome.tabs.onCreated.addListener(tab => schedule(tab.windowId));
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  // Grouping our own tabs, navigation, and cosmetic group updates need no scan.
  if (changeInfo.groupId === -1 || changeInfo.pinned === false) schedule(tab.windowId);
});
chrome.tabs.onAttached.addListener((tabId, info) => schedule(info.newWindowId));
chrome.tabs.onDetached.addListener((tabId, info) => {
  schedule(info.oldWindowId);
  pauseForRemoval(info.oldWindowId);
});
chrome.tabs.onRemoved.addListener((tabId, info) => {
  if (info.isWindowClosing) stopWindow(info.windowId);
  else {
    schedule(info.windowId);
    pauseForRemoval(info.windowId);
  }
});
// Removal is not a request to recreate a group. Manual ungrouping is covered
// by tabs.onUpdated; closure only postpones already queued work.
chrome.tabGroups.onRemoved.addListener(group => pauseForRemoval(group.windowId));
// Invalidate scans when collapse state changes and pick up deferred tabs
// when the group is expanded. Metadata updates also settle through the queue.
chrome.tabGroups.onUpdated.addListener(group => schedule(group.windowId));
chrome.windows.onRemoved.addListener(stopWindow);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.groupSettings) return;
  previousTitles.add(normalizeSettings(changes.groupSettings.oldValue).name);
  // Invalidate active scans immediately; enumerate windows to include idle ones.
  for (const windowId of windows.keys()) schedule(windowId);
  void scheduleAllWindows();
});

