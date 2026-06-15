import test from "node:test";
import assert from "node:assert/strict";

import { createEditorStore } from "../editor/store.js";
import {
  currentEdges,
  currentGraph,
  currentNodes,
  selectedEdge,
  selectedNode
} from "../editor/selectors.js";

function projectFixture(name = "Original") {
  return {
    project: { id: "project-1", name, mainGraphId: "main" },
    graphs: [
      { id: "main", name: "Main" },
      { id: "sub", name: "Sub" }
    ],
    nodes: [
      { id: "node-1", graphId: "main", name: "One" },
      { id: "node-2", graphId: "sub", name: "Two" }
    ],
    edges: [
      { id: "edge-1", graphId: "main", source: "node-1", target: "node-1" },
      { id: "edge-2", graphId: "sub", source: "node-2", target: "node-2" }
    ],
    updatedAt: "old"
  };
}

function fakeScheduler() {
  let nextId = 1;
  let scheduleError = null;
  const callbacks = new Map();
  return {
    schedule(callback, delay) {
      if (scheduleError) throw scheduleError;
      const id = nextId++;
      callbacks.set(id, { callback, delay });
      return id;
    },
    cancelSchedule(id) {
      callbacks.delete(id);
    },
    callbacks,
    async run(id) {
      const entry = callbacks.get(id);
      callbacks.delete(id);
      await entry.callback();
    },
    failWith(error) {
      scheduleError = error;
    },
    recover() {
      scheduleError = null;
    }
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("transaction commits once, records one history snapshot, and protects snapshots", () => {
  const scheduler = fakeScheduler();
  const input = projectFixture();
  const store = createEditorStore({
    saveProject: async () => {},
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule,
    now: () => "2026-06-15T01:02:03.000Z"
  });
  store.openProject(input);
  let notifications = 0;
  store.subscribe(() => notifications++);

  store.transact("rename", (draft) => {
    draft.project.name = "Changed";
  });

  const snapshot = store.getState();
  assert.equal(snapshot.project.project.name, "Changed");
  assert.equal(snapshot.project.updatedAt, "2026-06-15T01:02:03.000Z");
  assert.equal(snapshot.history.length, 1);
  assert.equal(snapshot.history[0].label, "rename");
  assert.equal(snapshot.history[0].project.project.name, "Original");
  assert.equal(snapshot.dirty, true);
  assert.equal(snapshot.saveStatus, "saving");
  assert.equal(notifications, 1);
  input.project.name = "Mutated input";
  snapshot.project.project.name = "Mutated snapshot";
  snapshot.history[0].project.project.name = "Mutated history";
  assert.equal(store.getState().project.project.name, "Changed");
  assert.equal(store.getState().history[0].project.project.name, "Original");
});

test("failed mutator and validator fully roll back without notification or scheduling", () => {
  const scheduler = fakeScheduler();
  let validateCalls = 0;
  const store = createEditorStore({
    saveProject: async () => {},
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule,
    validateProject(project) {
      validateCalls++;
      if (project.project.name === "Invalid") throw new Error("invalid project");
    }
  });
  store.openProject(projectFixture());
  let notifications = 0;
  store.subscribe(() => notifications++);

  assert.throws(
    () =>
      store.transact("throw", (draft) => {
        draft.project.name = "Partial";
        throw new Error("mutator failed");
      }),
    /mutator failed/
  );
  assert.throws(
    () =>
      store.transact("invalid", (draft) => {
        draft.project.name = "Invalid";
      }),
    /invalid project/
  );

  const state = store.getState();
  assert.equal(state.project.project.name, "Original");
  assert.equal(state.history.length, 0);
  assert.equal(state.dirty, false);
  assert.equal(notifications, 0);
  assert.equal(scheduler.callbacks.size, 0);
  assert.equal(validateCalls, 1);
});

test("subscriptions notify successful changes once and unsubscribe cleanly", () => {
  const store = createEditorStore({ saveProject: async () => {} });
  let calls = 0;
  const unsubscribe = store.subscribe(() => calls++);
  store.openProject(projectFixture());
  assert.equal(calls, 1);
  unsubscribe();
  store.updateEphemeral({ viewMode: "table" });
  assert.equal(calls, 1);
});

test("listener errors are isolated and reported without escaping mutations", () => {
  const listenerErrors = [];
  const store = createEditorStore({
    saveProject: async () => {},
    onListenerError(error) {
      listenerErrors.push(error);
    }
  });
  store.openProject(projectFixture());
  let secondListenerCalls = 0;
  store.subscribe(() => {
    throw new Error("listener failed");
  });
  store.subscribe(() => {
    secondListenerCalls++;
  });

  assert.doesNotThrow(() => {
    store.transact("rename", (draft) => {
      draft.project.name = "Changed";
    });
  });

  assert.equal(store.getState().project.project.name, "Changed");
  assert.equal(secondListenerCalls, 1);
  assert.equal(listenerErrors.length, 1);
  assert.match(listenerErrors[0].message, /listener failed/);
});

test("transaction scheduling failure preserves state, history, revision, timer, and subscribers", () => {
  const scheduler = fakeScheduler();
  const store = createEditorStore({
    saveProject: async () => {},
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule
  });
  store.openProject(projectFixture());
  store.transact("first", (draft) => {
    draft.project.name = "First";
  });
  const before = store.getState();
  const timerCallbacks = new Map(scheduler.callbacks);
  let notifications = 0;
  store.subscribe(() => notifications++);
  scheduler.failWith(new Error("schedule failed"));

  assert.throws(
    () =>
      store.transact("second", (draft) => {
        draft.project.name = "Second";
      }),
    /schedule failed/
  );

  assert.deepEqual(store.getState(), before);
  assert.deepEqual(scheduler.callbacks, timerCallbacks);
  assert.equal(notifications, 0);
});

test("undo scheduling failure rolls back without replacing the existing timer", () => {
  const scheduler = fakeScheduler();
  const store = createEditorStore({
    saveProject: async () => {},
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule
  });
  store.openProject(projectFixture());
  store.transact("rename", (draft) => {
    draft.project.name = "Changed";
  });
  const before = store.getState();
  const timerCallbacks = new Map(scheduler.callbacks);
  let notifications = 0;
  store.subscribe(() => notifications++);
  scheduler.failWith(new Error("undo schedule failed"));

  assert.throws(() => store.undo(), /undo schedule failed/);

  assert.deepEqual(store.getState(), before);
  assert.deepEqual(scheduler.callbacks, timerCallbacks);
  assert.equal(notifications, 0);
});

test("redo scheduling failure rolls back without replacing the existing timer", () => {
  const scheduler = fakeScheduler();
  const store = createEditorStore({
    saveProject: async () => {},
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule
  });
  store.openProject(projectFixture());
  store.transact("rename", (draft) => {
    draft.project.name = "Changed";
  });
  store.undo();
  const before = store.getState();
  const timerCallbacks = new Map(scheduler.callbacks);
  let notifications = 0;
  store.subscribe(() => notifications++);
  scheduler.failWith(new Error("redo schedule failed"));

  assert.throws(() => store.redo(), /redo schedule failed/);

  assert.deepEqual(store.getState(), before);
  assert.deepEqual(scheduler.callbacks, timerCallbacks);
  assert.equal(notifications, 0);
});

test("history is capped at 60 and recordHistory false skips snapshots", () => {
  const store = createEditorStore({ saveProject: async () => {} });
  store.openProject(projectFixture());
  for (let index = 0; index < 62; index++) {
    store.transact(`rename-${index}`, (draft) => {
      draft.project.name = `Name ${index}`;
    });
  }
  assert.equal(store.getState().history.length, 60);
  assert.equal(store.getState().history[0].label, "rename-2");

  store.transact(
    "not recorded",
    (draft) => {
      draft.project.name = "No history";
    },
    { recordHistory: false }
  );
  assert.equal(store.getState().history.length, 60);
});

test("autosave coalesces timers and saves the newest project", async () => {
  const scheduler = fakeScheduler();
  const saved = [];
  const store = createEditorStore({
    saveProject: async (project) => saved.push(project),
    autosaveDelay: 123,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule
  });
  store.openProject(projectFixture());
  store.transact("first", (draft) => {
    draft.project.name = "First";
  });
  const firstTimer = store.getState().autosaveTimer;
  store.transact("second", (draft) => {
    draft.project.name = "Second";
  });
  const secondTimer = store.getState().autosaveTimer;

  assert.notEqual(firstTimer, secondTimer);
  assert.equal(scheduler.callbacks.size, 1);
  assert.equal(scheduler.callbacks.get(secondTimer).delay, 123);
  await scheduler.run(secondTimer);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].project.name, "Second");
  saved[0].project.name = "External mutation";
  assert.equal(store.getState().project.project.name, "Second");
  assert.equal(store.getState().saveStatus, "saved");
});

test("an older save completion cannot mark a newer revision saved", async () => {
  const firstSave = deferred();
  const saves = [];
  const store = createEditorStore({
    saveProject(project) {
      saves.push(project);
      return firstSave.promise;
    }
  });
  store.openProject(projectFixture());
  store.transact("first", (draft) => {
    draft.project.name = "First";
  });
  const saving = store.flushSave();
  store.transact("second", (draft) => {
    draft.project.name = "Second";
  });
  firstSave.resolve();
  await saving;

  assert.equal(saves[0].project.name, "First");
  assert.equal(store.getState().dirty, true);
  assert.equal(store.getState().saveStatus, "saving");
});

test("a stale save rejection does not overwrite a newer revision", async () => {
  const firstSave = deferred();
  const store = createEditorStore({
    saveProject: () => firstSave.promise
  });
  store.openProject(projectFixture());
  store.transact("first", (draft) => {
    draft.project.name = "First";
  });
  const saving = store.flushSave();
  store.transact("second", (draft) => {
    draft.project.name = "Second";
  });
  let notifications = 0;
  store.subscribe(() => notifications++);

  firstSave.reject(new Error("stale failure"));

  await assert.rejects(saving, /stale failure/);
  assert.equal(store.getState().project.project.name, "Second");
  assert.equal(store.getState().dirty, true);
  assert.equal(store.getState().saveStatus, "saving");
  assert.equal(notifications, 0);
});

test("a stale save rejection does not pollute a closed store", async () => {
  const firstSave = deferred();
  const store = createEditorStore({
    saveProject: () => firstSave.promise
  });
  store.openProject(projectFixture());
  store.transact("rename", (draft) => {
    draft.project.name = "Changed";
  });
  const saving = store.flushSave();
  store.closeProject();
  let notifications = 0;
  store.subscribe(() => notifications++);

  firstSave.reject(new Error("closed failure"));

  await assert.rejects(saving, /closed failure/);
  assert.equal(store.getState().project, null);
  assert.equal(store.getState().dirty, false);
  assert.equal(store.getState().saveStatus, "saved");
  assert.equal(notifications, 0);
});

test("a stale save rejection does not pollute a newly opened project", async () => {
  const firstSave = deferred();
  const store = createEditorStore({
    saveProject: () => firstSave.promise
  });
  store.openProject(projectFixture("Project A"));
  store.transact("rename", (draft) => {
    draft.project.name = "Saving A";
  });
  const saving = store.flushSave();
  const projectB = projectFixture("Project B");
  projectB.project.id = "project-2";
  store.openProject(projectB);
  let notifications = 0;
  store.subscribe(() => notifications++);

  firstSave.reject(new Error("project A failure"));

  await assert.rejects(saving, /project A failure/);
  assert.equal(store.getState().project.project.id, "project-2");
  assert.equal(store.getState().project.project.name, "Project B");
  assert.equal(store.getState().dirty, false);
  assert.equal(store.getState().saveStatus, "saved");
  assert.equal(notifications, 0);
});

test("timer-triggered stale rejection is caught without changing newer state", async () => {
  const scheduler = fakeScheduler();
  const firstSave = deferred();
  const store = createEditorStore({
    saveProject: () => firstSave.promise,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule
  });
  store.openProject(projectFixture());
  store.transact("first", (draft) => {
    draft.project.name = "First";
  });
  const timer = store.getState().autosaveTimer;
  const timerRun = scheduler.run(timer);
  store.transact("second", (draft) => {
    draft.project.name = "Second";
  });
  let notifications = 0;
  store.subscribe(() => notifications++);

  firstSave.reject(new Error("timer failure"));
  await timerRun;

  assert.equal(store.getState().project.project.name, "Second");
  assert.equal(store.getState().dirty, true);
  assert.equal(store.getState().saveStatus, "saving");
  assert.equal(notifications, 0);
});

test("an old save success cannot affect a reopened session with the same id and revision", async () => {
  const oldSave = deferred();
  const store = createEditorStore({
    saveProject: () => oldSave.promise
  });
  store.openProject(projectFixture("First session"));
  store.transact("first session edit", (draft) => {
    draft.project.name = "Saving first session";
  });
  const saving = store.flushSave();
  store.closeProject();
  store.openProject(projectFixture("Second session"));
  store.transact("second session edit", (draft) => {
    draft.project.name = "Current second session";
  });
  assert.equal(store.getState().revision, 1);
  let notifications = 0;
  store.subscribe(() => notifications++);

  oldSave.resolve();
  await saving;

  assert.equal(store.getState().project.project.name, "Current second session");
  assert.equal(store.getState().dirty, true);
  assert.equal(store.getState().saveStatus, "saving");
  assert.equal(notifications, 0);
});

test("an old save rejection cannot affect a reopened session with the same id and revision", async () => {
  const oldSave = deferred();
  const store = createEditorStore({
    saveProject: () => oldSave.promise
  });
  store.openProject(projectFixture("First session"));
  store.transact("first session edit", (draft) => {
    draft.project.name = "Saving first session";
  });
  const saving = store.flushSave();
  store.closeProject();
  store.openProject(projectFixture("Second session"));
  store.transact("second session edit", (draft) => {
    draft.project.name = "Current second session";
  });
  assert.equal(store.getState().revision, 1);
  let notifications = 0;
  store.subscribe(() => notifications++);

  oldSave.reject(new Error("old session failure"));

  await assert.rejects(saving, /old session failure/);
  assert.equal(store.getState().project.project.name, "Current second session");
  assert.equal(store.getState().dirty, true);
  assert.equal(store.getState().saveStatus, "saving");
  assert.equal(notifications, 0);
});

test("newer concurrent save success is not overwritten by an older rejection", async () => {
  const firstSave = deferred();
  const secondSave = deferred();
  const saves = [firstSave, secondSave];
  const store = createEditorStore({
    saveProject: () => saves.shift().promise
  });
  store.openProject(projectFixture());
  store.transact("rename", (draft) => {
    draft.project.name = "Changed";
  });
  const older = store.flushSave();
  const newer = store.flushSave();

  secondSave.resolve();
  await newer;
  assert.equal(store.getState().dirty, false);
  assert.equal(store.getState().saveStatus, "saved");
  let notifications = 0;
  store.subscribe(() => notifications++);

  firstSave.reject(new Error("older failure"));

  await assert.rejects(older, /older failure/);
  assert.equal(store.getState().dirty, false);
  assert.equal(store.getState().saveStatus, "saved");
  assert.equal(notifications, 0);
});

test("older concurrent save success waits for the newer attempt outcome", async () => {
  const firstSave = deferred();
  const secondSave = deferred();
  const saves = [firstSave, secondSave];
  const store = createEditorStore({
    saveProject: () => saves.shift().promise
  });
  store.openProject(projectFixture());
  store.transact("rename", (draft) => {
    draft.project.name = "Changed";
  });
  const older = store.flushSave();
  const newer = store.flushSave();
  let notifications = 0;
  store.subscribe(() => notifications++);

  firstSave.resolve();
  await older;
  assert.equal(store.getState().dirty, true);
  assert.equal(store.getState().saveStatus, "saving");
  assert.equal(notifications, 0);

  secondSave.reject(new Error("newer failure"));
  await assert.rejects(newer, /newer failure/);
  assert.equal(store.getState().dirty, true);
  assert.equal(store.getState().saveStatus, "error");
  assert.equal(notifications, 1);
});

test("save failure marks error, stays dirty, notifies, and rethrows", async () => {
  const store = createEditorStore({
    saveProject: async () => {
      throw new Error("disk full");
    }
  });
  store.openProject(projectFixture());
  store.transact("rename", (draft) => {
    draft.project.name = "Changed";
  });
  let notifications = 0;
  store.subscribe(() => notifications++);

  await assert.rejects(store.flushSave(), /disk full/);
  assert.equal(store.getState().dirty, true);
  assert.equal(store.getState().saveStatus, "error");
  assert.equal(notifications, 1);
});

test("undo and redo exchange snapshots, clear selection, and autosave", () => {
  const scheduler = fakeScheduler();
  const store = createEditorStore({
    saveProject: async () => {},
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule,
    now: () => "new-time"
  });
  store.openProject(projectFixture());
  store.transact("rename", (draft) => {
    draft.project.name = "Changed";
  });
  store.updateEphemeral({
    selectedNodeIds: new Set(["node-1"]),
    selectedEdgeId: "edge-1"
  });

  assert.equal(store.undo(), true);
  assert.equal(store.getState().project.project.name, "Original");
  assert.equal(store.getState().project.updatedAt, "new-time");
  assert.deepEqual(store.getState().selectedNodeIds, new Set());
  assert.equal(store.getState().selectedEdgeId, null);
  assert.equal(store.getState().future.length, 1);
  assert.equal(store.getState().dirty, true);
  assert.equal(scheduler.callbacks.size, 1);

  assert.equal(store.redo(), true);
  assert.equal(store.getState().project.project.name, "Changed");
  assert.equal(store.getState().history.length, 1);
  assert.equal(store.undo(), true);
  assert.equal(store.undo(), false);
});

test("ephemeral updates clone Set and Map without dirtying or autosaving", () => {
  const scheduler = fakeScheduler();
  const store = createEditorStore({
    saveProject: async () => {},
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule
  });
  store.openProject(projectFixture());
  const selected = new Set(["node-1"]);
  const details = new Map([["node-1", "quality"]]);
  store.updateEphemeral({ selectedNodeIds: selected, expandedDetails: details });
  selected.add("node-2");
  details.set("node-2", "machine");

  const state = store.getState();
  assert.deepEqual(state.selectedNodeIds, new Set(["node-1"]));
  assert.deepEqual(state.expandedDetails, new Map([["node-1", "quality"]]));
  assert.equal(state.dirty, false);
  assert.equal(state.history.length, 0);
  assert.equal(scheduler.callbacks.size, 0);
});

test("ephemeral DOM-like transients stay readable while nested collections are cloned", () => {
  const store = createEditorStore({ saveProject: async () => {} });
  const element = () => "opaque DOM-like reference";
  const nodeIds = new Set(["node-1"]);
  store.updateEphemeral({ drag: { element, nodeIds } });
  nodeIds.add("node-2");

  const state = store.getState();
  assert.equal(state.drag.element, element);
  assert.deepEqual(state.drag.nodeIds, new Set(["node-1"]));
  state.drag.nodeIds.add("node-3");
  assert.deepEqual(store.getState().drag.nodeIds, new Set(["node-1"]));
});

test("open and close reset editor state and cancel pending autosave", () => {
  const scheduler = fakeScheduler();
  const input = projectFixture();
  const store = createEditorStore({
    saveProject: async () => {},
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule
  });
  store.openProject(input);
  store.updateEphemeral({
    selectedNodeIds: new Set(["node-1"]),
    selectedEdgeId: "edge-1",
    viewport: { x: 99, y: 88, zoom: 2 },
    viewMode: "table",
    expandedTableNodes: new Set(["node-1"]),
    expandedDetails: new Map([["node-1", "quality"]])
  });
  store.transact("rename", (draft) => {
    draft.project.name = "Changed";
  });
  assert.equal(scheduler.callbacks.size, 1);

  store.openProject(input);
  let state = store.getState();
  assert.equal(state.currentGraphId, "main");
  assert.deepEqual(state.selectedNodeIds, new Set());
  assert.equal(state.selectedEdgeId, null);
  assert.deepEqual(state.viewport, { x: 40, y: 30, zoom: 1 });
  assert.equal(state.viewMode, "canvas");
  assert.deepEqual(state.expandedTableNodes, new Set());
  assert.deepEqual(state.expandedDetails, new Map());
  assert.equal(state.history.length, 0);
  assert.equal(state.future.length, 0);
  assert.equal(state.dirty, false);
  assert.equal(state.saveStatus, "saved");
  assert.equal(scheduler.callbacks.size, 0);

  store.transact("rename", (draft) => {
    draft.project.name = "Again";
  });
  store.closeProject();
  state = store.getState();
  assert.equal(state.project, null);
  assert.equal(state.currentGraphId, null);
  assert.equal(state.autosaveTimer, null);
  assert.equal(scheduler.callbacks.size, 0);
});

test("markSaved requires the matching project, revision, and save session", () => {
  const store = createEditorStore({ saveProject: async () => {} });
  assert.equal(store.getState().saveSession, 0);
  store.openProject(projectFixture());
  store.transact("rename", (draft) => {
    draft.project.name = "Changed";
  });
  const { revision, saveSession } = store.getState();

  assert.equal(store.markSaved("other-project", revision, saveSession), false);
  assert.equal(store.markSaved("project-1", revision - 1, saveSession), false);
  assert.equal(store.markSaved("project-1", revision, saveSession - 1), false);
  assert.equal(store.markSaved("project-1", revision), false);
  assert.equal(store.getState().dirty, true);
  assert.equal(store.markSaved("project-1", revision, saveSession), true);
  assert.equal(store.getState().dirty, false);
  assert.equal(store.getState().saveStatus, "saved");
});

test("an external save marker cannot cross reopened sessions with the same id and revision", () => {
  const store = createEditorStore({ saveProject: async () => {} });
  store.openProject(projectFixture("First session"));
  store.transact("first edit", (draft) => {
    draft.project.name = "First changed";
  });
  const oldSave = store.getState();
  assert.equal(oldSave.revision, 1);

  store.closeProject();
  const closedSession = store.getState().saveSession;
  store.openProject(projectFixture("Second session"));
  store.transact("second edit", (draft) => {
    draft.project.name = "Second changed";
  });
  const currentSave = store.getState();

  assert.equal(currentSave.revision, oldSave.revision);
  assert.ok(closedSession > oldSave.saveSession);
  assert.ok(currentSave.saveSession > closedSession);
  assert.equal(
    store.markSaved("project-1", oldSave.revision, oldSave.saveSession),
    false
  );
  assert.equal(store.markSaved("project-1", currentSave.revision), false);
  assert.equal(store.getState().dirty, true);
  assert.equal(
    store.markSaved("project-1", currentSave.revision, currentSave.saveSession),
    true
  );
});

test("saveSession snapshots are scalar copies", () => {
  const store = createEditorStore({ saveProject: async () => {} });
  store.openProject(projectFixture());
  const snapshot = store.getState();
  const marker = snapshot.saveSession;

  snapshot.saveSession = -1;

  assert.equal(typeof marker, "number");
  assert.equal(store.getState().saveSession, marker);
});

test("selectors are null-safe and select within the current graph", () => {
  const empty = {
    project: null,
    currentGraphId: null,
    selectedNodeIds: new Set(),
    selectedEdgeId: null
  };
  assert.equal(currentGraph(empty), null);
  assert.deepEqual(currentNodes(empty), []);
  assert.deepEqual(currentEdges(empty), []);
  assert.equal(selectedNode(empty), null);
  assert.equal(selectedEdge(empty), null);

  const state = {
    project: projectFixture(),
    currentGraphId: "main",
    selectedNodeIds: new Set(["node-1", "node-2"]),
    selectedEdgeId: "edge-1"
  };
  assert.equal(currentGraph(state).id, "main");
  assert.deepEqual(currentNodes(state).map((node) => node.id), ["node-1"]);
  assert.deepEqual(currentEdges(state).map((edge) => edge.id), ["edge-1"]);
  assert.equal(selectedNode(state).id, "node-1");
  assert.equal(selectedEdge(state).id, "edge-1");
});

test("selected node and edge ignore stale selections outside the current graph", () => {
  const state = {
    project: projectFixture(),
    currentGraphId: "main",
    selectedNodeIds: new Set(["node-2"]),
    selectedEdgeId: "edge-2"
  };

  assert.equal(selectedNode(state), null);
  assert.equal(selectedEdge(state), null);

  state.currentGraphId = null;
  state.selectedNodeIds = new Set(["node-1"]);
  state.selectedEdgeId = "edge-1";
  assert.equal(selectedNode(state), null);
  assert.equal(selectedEdge(state), null);
});
