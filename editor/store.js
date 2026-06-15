const HISTORY_LIMIT = 60;
const DEFAULT_VIEWPORT = Object.freeze({ x: 40, y: 30, zoom: 1 });
const EPHEMERAL_KEYS = new Set([
  "projects",
  "currentGraphId",
  "selectedNodeIds",
  "selectedEdgeId",
  "edgeType",
  "viewport",
  "drag",
  "pan",
  "connection",
  "pendingEdge",
  "selection",
  "clipboard",
  "viewMode",
  "expandedTableNodes",
  "expandedDetails"
]);
const TRANSIENT_KEYS = new Set(["drag", "pan", "connection", "pendingEdge", "selection"]);

export function createEditorStore({
  saveProject,
  autosaveDelay = 550,
  now = () => new Date().toISOString(),
  schedule = setTimeout,
  cancelSchedule = clearTimeout,
  validateProject = null,
  onListenerError = (error) => console.error(error)
} = {}) {
  if (typeof saveProject !== "function") throw new TypeError("saveProject must be a function");
  if (typeof onListenerError !== "function") {
    throw new TypeError("onListenerError must be a function");
  }

  let state = createInitialState();
  let projectEpoch = 0;
  let latestSaveAttempt = 0;
  const listeners = new Set();

  function getState() {
    return snapshotState(state);
  }

  function subscribe(listener) {
    if (typeof listener !== "function") throw new TypeError("listener must be a function");
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function notify() {
    for (const listener of [...listeners]) {
      try {
        listener(getState());
      } catch (error) {
        try {
          onListenerError(error);
        } catch {
          // Listener reporting must not break a committed store mutation.
        }
      }
    }
  }

  function cancelAutosave() {
    if (state.autosaveTimer !== null) {
      cancelSchedule(state.autosaveTimer);
      state.autosaveTimer = null;
    }
  }

  function prepareScheduledAutosave(callback) {
    return schedule(callback, autosaveDelay);
  }

  function commitScheduledState(nextState, timer) {
    const previousTimer = state.autosaveTimer;
    if (previousTimer !== null) cancelSchedule(previousTimer);
    state = { ...nextState, autosaveTimer: timer };
  }

  function openProject(project) {
    cancelAutosave();
    projectEpoch += 1;
    const nextProject = clone(project);
    state = {
      ...createInitialState(),
      projects: clone(state.projects),
      project: nextProject,
      currentGraphId: nextProject?.project?.mainGraphId ?? null,
      saveSession: projectEpoch
    };
    notify();
  }

  function closeProject() {
    cancelAutosave();
    projectEpoch += 1;
    state = {
      ...createInitialState(),
      projects: clone(state.projects),
      saveSession: projectEpoch
    };
    notify();
  }

  function transact(label, mutator, options = {}) {
    if (!state.project) throw new Error("No project is open");
    if (typeof mutator !== "function") throw new TypeError("mutator must be a function");

    const previous = clone(state.project);
    const draft = clone(state.project);
    const returned = mutator(draft);
    const nextProject = clone(returned === undefined ? draft : returned);
    nextProject.updatedAt = now();
    if (validateProject) validateProject(nextProject);

    const history =
      options.recordHistory === false
        ? state.history
        : limitHistory([...state.history, { label, project: previous }]);
    const nextState = {
      ...state,
      project: nextProject,
      history,
      future: [],
      dirty: true,
      saveStatus: "saving",
      revision: state.revision + 1
    };
    const timer = prepareScheduledAutosave(() => flushSave().catch(() => {}));
    commitScheduledState(nextState, timer);
    notify();
    return getState().project;
  }

  function updateEphemeral(patchOrUpdater) {
    const draft = getState();
    const returned =
      typeof patchOrUpdater === "function" ? patchOrUpdater(draft) : patchOrUpdater;
    const patch = returned === undefined ? draft : returned;
    if (!patch || typeof patch !== "object") {
      throw new TypeError("ephemeral update must produce an object");
    }
    const updates = {};
    for (const key of EPHEMERAL_KEYS) {
      if (Object.hasOwn(patch, key)) {
        updates[key] = TRANSIENT_KEYS.has(key) ? cloneTransient(patch[key]) : clone(patch[key]);
      }
    }
    state = { ...state, ...updates };
    notify();
  }

  function undo() {
    if (!state.project || state.history.length === 0) return false;
    const entry = state.history.at(-1);
    const restored = clone(entry.project);
    restored.updatedAt = now();
    const nextState = {
      ...state,
      project: restored,
      history: state.history.slice(0, -1),
      future: limitHistory([
        ...state.future,
        { label: entry.label, project: clone(state.project) }
      ]),
      selectedNodeIds: new Set(),
      selectedEdgeId: null,
      dirty: true,
      saveStatus: "saving",
      revision: state.revision + 1
    };
    const timer = prepareScheduledAutosave(() => flushSave().catch(() => {}));
    commitScheduledState(nextState, timer);
    notify();
    return true;
  }

  function redo() {
    if (!state.project || state.future.length === 0) return false;
    const entry = state.future.at(-1);
    const restored = clone(entry.project);
    restored.updatedAt = now();
    const nextState = {
      ...state,
      project: restored,
      history: limitHistory([
        ...state.history,
        { label: entry.label, project: clone(state.project) }
      ]),
      future: state.future.slice(0, -1),
      selectedNodeIds: new Set(),
      selectedEdgeId: null,
      dirty: true,
      saveStatus: "saving",
      revision: state.revision + 1
    };
    const timer = prepareScheduledAutosave(() => flushSave().catch(() => {}));
    commitScheduledState(nextState, timer);
    notify();
    return true;
  }

  async function flushSave() {
    if (!state.project) return;
    cancelAutosave();
    const revision = state.revision;
    const projectId = getProjectId(state.project);
    const epoch = projectEpoch;
    const attempt = ++latestSaveAttempt;
    const project = clone(state.project);
    try {
      await saveProject(project);
      markSaveAttemptSaved(projectId, revision, epoch, attempt);
    } catch (error) {
      if (matchesSaveAttempt(projectId, revision, epoch, attempt)) {
        state = { ...state, dirty: true, saveStatus: "error" };
        notify();
      }
      throw error;
    }
  }

  function markSaved(projectId, revision, saveSession) {
    if (
      !matchesCurrentProjectRevision(projectId, revision) ||
      state.saveSession !== saveSession
    ) {
      return false;
    }
    latestSaveAttempt += 1;
    cancelAutosave();
    state = { ...state, dirty: false, saveStatus: "saved" };
    notify();
    return true;
  }

  function matchesCurrentProjectRevision(projectId, revision) {
    return (
      state.project !== null &&
      getProjectId(state.project) === projectId &&
      state.revision === revision
    );
  }

  function matchesSaveAttempt(projectId, revision, epoch, attempt) {
    return (
      matchesCurrentProjectRevision(projectId, revision) &&
      projectEpoch === epoch &&
      latestSaveAttempt === attempt
    );
  }

  function markSaveAttemptSaved(projectId, revision, epoch, attempt) {
    if (!matchesSaveAttempt(projectId, revision, epoch, attempt)) return false;
    cancelAutosave();
    state = { ...state, dirty: false, saveStatus: "saved" };
    notify();
    return true;
  }

  return {
    getState,
    subscribe,
    openProject,
    closeProject,
    transact,
    updateEphemeral,
    undo,
    redo,
    flushSave,
    markSaved
  };
}

function createInitialState() {
  return {
    projects: [],
    project: null,
    currentGraphId: null,
    selectedNodeIds: new Set(),
    selectedEdgeId: null,
    edgeType: "sequence",
    viewport: { ...DEFAULT_VIEWPORT },
    history: [],
    future: [],
    dirty: false,
    saveStatus: "saved",
    autosaveTimer: null,
    drag: null,
    pan: null,
    connection: null,
    pendingEdge: null,
    selection: null,
    clipboard: [],
    viewMode: "canvas",
    expandedTableNodes: new Set(),
    expandedDetails: new Map(),
    revision: 0,
    saveSession: 0
  };
}

function snapshotState(state) {
  return {
    ...state,
    projects: clone(state.projects),
    project: clone(state.project),
    selectedNodeIds: clone(state.selectedNodeIds),
    viewport: clone(state.viewport),
    history: clone(state.history),
    future: clone(state.future),
    drag: cloneTransient(state.drag),
    pan: cloneTransient(state.pan),
    connection: cloneTransient(state.connection),
    pendingEdge: cloneTransient(state.pendingEdge),
    selection: cloneTransient(state.selection),
    clipboard: clone(state.clipboard),
    expandedTableNodes: clone(state.expandedTableNodes),
    expandedDetails: clone(state.expandedDetails)
  };
}

function limitHistory(entries) {
  return entries.slice(-HISTORY_LIMIT);
}

function getProjectId(project) {
  return project?.project?.id ?? project?.id ?? null;
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function cloneTransient(value) {
  return cloneTransientValue(value, new WeakMap());
}

function cloneTransientValue(value, seen) {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) {
    return value;
  }
  if (typeof value === "function") return value;
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const result = [];
    seen.set(value, result);
    for (const item of value) result.push(cloneTransientValue(item, seen));
    return result;
  }
  if (value instanceof Set) {
    const result = new Set();
    seen.set(value, result);
    for (const item of value) result.add(cloneTransientValue(item, seen));
    return result;
  }
  if (value instanceof Map) {
    const result = new Map();
    seen.set(value, result);
    for (const [key, item] of value) {
      result.set(cloneTransientValue(key, seen), cloneTransientValue(item, seen));
    }
    return result;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  const result = Object.create(prototype);
  seen.set(value, result);
  for (const [key, item] of Object.entries(value)) {
    result[key] = cloneTransientValue(item, seen);
  }
  return result;
}
