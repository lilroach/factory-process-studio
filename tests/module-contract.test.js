import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const root = new URL("../", import.meta.url);

async function source(path) {
  return readFile(new URL(path, root), "utf8");
}

test("app is a small composition root wired to the editor store and feature factories", async () => {
  const app = await source("app.js");
  const lines = app.split(/\r?\n/).length;

  assert.ok(lines < 180, `app.js must stay below 180 lines; received ${lines}`);
  assert.match(app, /import\s*\{\s*createEditorStore\s*\}\s*from\s*["']\.\/editor\/store\.js["']/);
  for (const factory of [
    "createLibraryFeature",
    "createCanvasFeature",
    "createTableFeature",
    "createInspectorFeature",
    "createPropertiesFeature",
    "createAnalysisFeature"
  ]) {
    assert.match(app, new RegExp(`\\b${factory}\\b`));
  }
  for (const forbidden of [
    "renderNodeCard",
    "nodeInspectorTemplate",
    "handleGlobalPointerMove",
    "escapeHtml",
    "formatNumber"
  ]) {
    assert.doesNotMatch(app, new RegExp(`function\\s+${forbidden}\\b`));
  }
});

test("feature modules expose uniform lifecycle factories without importing each other", async () => {
  const modules = [
    ["features/library/index.js", "createLibraryFeature"],
    ["features/canvas/index.js", "createCanvasFeature"],
    ["features/table/index.js", "createTableFeature"],
    ["features/inspector/index.js", "createInspectorFeature"],
    ["features/properties/index.js", "createPropertiesFeature"],
    ["features/analysis/index.js", "createAnalysisFeature"]
  ];

  for (const [path, factoryName] of modules) {
    const module = await import(new URL(path, root));
    assert.equal(typeof module[factoryName], "function", `${path} must export ${factoryName}`);
    const dependencies = dependencyFixture(factoryName);
    const feature = module[factoryName](dependencies);
    assert.equal(typeof feature.bind, "function", `${factoryName}.bind`);
    assert.equal(typeof feature.render, "function", `${factoryName}.render`);
    assert.equal(typeof feature.destroy, "function", `${factoryName}.destroy`);

    const text = await source(path);
    assert.doesNotMatch(text, /from\s+["']\.\.\/(?:library|canvas|table|inspector|analysis)\//);
  }
});

function dependencyFixture(factoryName) {
  if (factoryName === "createInspectorFeature") {
    return { domain: { projectNodeFields() {}, evaluateFields() {} } };
  }
  if (factoryName === "createPropertiesFeature") {
    return {
      domain: {
        addPropertyDefinition() {},
        updatePropertyDefinition() {},
        deactivateProperty() {},
        restoreProperty() {}
      }
    };
  }
  return {};
}

async function collectFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const url = new URL(`${entry.name}${entry.isDirectory() ? "/" : ""}`, directory);
    if (entry.isDirectory()) files.push(...await collectFiles(url));
    else if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) files.push(url);
  }
  return files;
}

test("canvas and inspector implementation live in their responsibility modules", async () => {
  const canvas = await source("features/canvas/index.js");
  const render = await source("features/canvas/render.js");
  const interactions = await source("features/canvas/interactions.js");
  const inspector = await source("features/inspector/index.js");
  const templates = await source("features/inspector/templates.js");

  assert.match(canvas, /createCanvasFeature/);
  assert.match(render, /renderNodeCard/);
  assert.match(interactions, /pointermove/);
  assert.match(inspector, /createInspectorFeature/);
  assert.match(templates, /nodeInspectorTemplate/);
  assert.doesNotMatch(templates, /\bstore\b/);
});

test("javascript checker recursively checks modules and ignores generated directories", async () => {
  const checker = await source("scripts/check-js.mjs");
  const packageJson = JSON.parse(await source("package.json"));

  assert.equal(packageJson.scripts.check, "node scripts/check-js.mjs");
  assert.match(checker, /node_modules/);
  assert.match(checker, /\.git/);
  assert.match(checker, /\.superpowers/);
  assert.match(checker, /\.od-skills/);
  assert.match(checker, /mjs/);
  assert.match(checker, /--check/);
});

test("final architecture guards keep core DOM-free and package zero-runtime-dependency", async () => {
  const packageJson = JSON.parse(await source("package.json"));
  assert.equal(packageJson.dependencies, undefined);

  const coreFiles = await collectFiles(new URL("../core/", import.meta.url));
  for (const file of coreFiles) {
    const text = await readFile(file, "utf8");
    assert.doesNotMatch(
      text,
      /\b(?:document|window|HTMLElement|Element|querySelector|addEventListener)\b/,
      file.pathname
    );
  }
});

test("app imports without browser globals and exports initialize", async () => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  try {
    delete globalThis.document;
    delete globalThis.window;
    const module = await import(`../app.js?node-import=${Date.now()}`);
    assert.equal(typeof module.initialize, "function");
  } finally {
    if (previousDocument !== undefined) globalThis.document = previousDocument;
    if (previousWindow !== undefined) globalThis.window = previousWindow;
  }
});

test("app repository wiring includes complete backup attachment methods", async () => {
  const app = await source("app.js");
  const storage = await import("../core/storage.js");
  const repositoryBody = app.match(/const repository = \{([\s\S]*?)\n  \};/)?.[1] || "";

  for (const method of [
    "listProjects",
    "getProject",
    "saveProject",
    "deleteProject",
    "getAttachment",
    "saveAttachment",
    "listAttachments",
    "replaceProjectBundle",
    "deleteUnreferencedAttachments"
  ]) {
    assert.equal(typeof storage[method], "function", `storage must export ${method}`);
    assert.match(
      repositoryBody,
      new RegExp(`${method}:\\s*storage\\.${method}\\b`),
      `app repository must pass storage.${method}`
    );
  }
});

test("table binding toggles child and detail expansion through ephemeral state", async () => {
  const { createTableFeature } = await import("../features/table/index.js");
  const body = fakeTarget();
  const patches = [];
  let state = {
    project: { nodes: [] },
    currentGraphId: "main",
    selectedNodeIds: new Set(),
    selectedEdgeId: null,
    expandedTableNodes: new Set(),
    expandedDetails: new Map()
  };
  const store = {
    getState: () => structuredClone(state),
    updateEphemeral(patch) {
      patches.push(patch);
      state = { ...state, ...patch };
    }
  };
  const feature = createTableFeature({
    store,
    elements: { "process-table-body": body },
    domain: { buildTableRows: () => [] },
    document: { querySelectorAll: () => [] }
  });
  feature.bind();

  body.emit("click", tableClick("node-1", "toggle-children"));
  assert.deepEqual(patches.at(-1).expandedTableNodes, new Set(["node-1"]));
  body.emit("click", tableClick("node-1", "toggle-quality"));
  assert.deepEqual(patches.at(-1).expandedDetails, new Map([["node-1", "quality"]]));
});

test("inspector normalizes custom number input and commits through a transaction", async () => {
  const { createInspectorFeature } = await import("../features/inspector/index.js");
  const content = fakeTarget();
  const calls = [];
  const project = projectFixture();
  project.propertyDefinitions.push({
    id: "custom:number", key: "score", name: "Score", type: "number", system: false
  });
  project.nodes[0].propertyValues = {};
  const store = {
    getState: () => ({
      project,
      currentGraphId: "main",
      selectedNodeIds: new Set(["node-1"]),
      selectedEdgeId: null
    }),
    transact(label, mutator) {
      calls.push({ label, result: mutator(project) });
    }
  };
  const feature = createInspectorFeature({
    store,
    elements: {
      "inspector-content": content,
      "inspector-empty": {},
    },
    model: { updateNode: (_draft, id, changes) => ({ id, changes }) },
    domain: {
      projectNodeFields: () => ({}),
      evaluateFields: () => ({ values: {}, errors: {} }),
      normalizePropertyValue: (_definition, value) => Number(value),
      addPropertyDefinition: () => {}
    },
    schedule: (callback) => { callback(); return 1; },
    cancel: () => {}
  });
  feature.bind();
  content.emit("input", {
    target: {
      type: "number",
      value: "42",
      multiple: false,
      name: "",
      dataset: { propertyId: "custom:number" }
    }
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].result.changes.propertyValues["custom:number"], 42);
});

test("inspector projects system fields into formulas and visibility conditions", async () => {
  const { evaluateFields } = await import("../core/formula.js");
  const { projectNodeFields } = await import("../core/properties.js");
  const { createInspectorFeature } = await import("../features/inspector/index.js");
  const project = projectFixture();
  project.nodes[0].vsm.cycleTime = 5;
  project.nodes[0].propertyValues = {
    "custom:visible": 7,
    "custom:hidden": 8
  };
  project.propertyDefinitions = [
    {
      id: "system:vsm.cycleTime", key: "cycleTime", name: "Cycle time",
      type: "number", system: true, active: true, path: "vsm.cycleTime"
    },
    {
      id: "custom:formula", key: "doubleCycle", name: "Double cycle",
      type: "formula", system: false, active: true, formula: "cycleTime * 2"
    },
    {
      id: "custom:visible", key: "visibleField", name: "Visible field",
      type: "number", system: false, active: true, visibleWhen: "cycleTime > 3"
    },
    {
      id: "custom:hidden", key: "hiddenField", name: "Hidden field",
      type: "number", system: false, active: true, visibleWhen: "cycleTime > 10"
    }
  ];
  const content = fakeTarget();
  const feature = createInspectorFeature({
    store: {
      getState: () => ({
        project,
        currentGraphId: "main",
        selectedNodeIds: new Set(["node-1"]),
        selectedEdgeId: null
      })
    },
    elements: {
      "inspector-content": content,
      "inspector-empty": fakeTarget()
    },
    domain: { evaluateFields, projectNodeFields }
  });

  feature.render();

  assert.match(content.innerHTML, /value="10" readonly/);
  assert.match(content.innerHTML, /Visible field/);
  assert.doesNotMatch(content.innerHTML, /Hidden field/);
});

test("inspector rejects a missing formula projection dependency", async () => {
  const { createInspectorFeature } = await import("../features/inspector/index.js");
  assert.throws(
    () => createInspectorFeature({ domain: { evaluateFields() {} } }),
    /projectNodeFields must be a function/
  );
});

test("inspector render gate preserves an active field while its selected node changes", async () => {
  const { inspectorRenderKey, shouldRenderInspector } =
    await import("../features/inspector/index.js");
  const previous = inspectorRenderKey({
    project: projectFixture(),
    currentGraphId: "main",
    selectedNodeIds: new Set(["node-1"]),
    selectedEdgeId: null
  });
  const nextProject = projectFixture();
  nextProject.nodes[0].name = "Typed";
  const next = inspectorRenderKey({
    project: nextProject,
    currentGraphId: "main",
    selectedNodeIds: new Set(["node-1"]),
    selectedEdgeId: null
  });

  assert.equal(shouldRenderInspector(previous, next, { name: "name" }), false);
  assert.equal(shouldRenderInspector(previous, next, null), true);
});

test("inspector treats multi-select as empty and does not run node actions", async () => {
  const { createInspectorFeature } = await import("../features/inspector/index.js");
  const project = projectFixture();
  project.nodes.push({
    ...structuredClone(project.nodes[0]),
    id: "node-2",
    name: "Second",
    position: { x: 20, y: 20 }
  });
  const content = fakeTarget();
  const empty = fakeTarget();
  let transactions = 0;
  const feature = createInspectorFeature({
    store: {
      getState: () => ({
        project,
        currentGraphId: "main",
        selectedNodeIds: new Set(["node-1", "node-2"]),
        selectedEdgeId: null
      }),
      transact() { transactions++; },
      updateEphemeral() {}
    },
    elements: {
      "inspector-content": content,
      "inspector-empty": empty
    },
    model: { removeNodes() {} },
    domain: { projectNodeFields: () => ({}), evaluateFields: () => ({ values: {}, errors: {} }) }
  });

  feature.render();
  assert.equal(empty.hidden, false);
  assert.equal(content.hidden, true);
  assert.equal(content.innerHTML, "");

  feature.bind();
  content.emit("click", {
    target: {
      closest(selector) {
        return selector === "[data-inspector-action]"
          ? { dataset: { inspectorAction: "delete-node" } }
          : null;
      }
    }
  });
  assert.equal(transactions, 0);
});

test("analysis render writes all eight baseline metrics and time structure", async () => {
  const { createAnalysisFeature } = await import("../features/analysis/index.js");
  const elements = Object.fromEntries([
    "metric-strip", "warning-summary", "warning-list", "time-bar", "time-legend"
  ].map((id) => [id, fakeTarget()]));
  const state = {
    project: projectFixture(),
    currentGraphId: "main",
    selectedNodeIds: new Set(),
    selectedEdgeId: null
  };
  const feature = createAnalysisFeature({
    store: { getState: () => state, updateEphemeral() {} },
    elements,
    domain: {
      projectNodeFields: () => ({}),
      evaluateFields: () => ({ errors: {} }),
      analyzeGraph: () => ({
        processingTime: 1, transportationTime: 2, waitingTime: 3, leadTime: 4,
        wip: 5, effectiveCapacity: 6, yieldRate: 7,
        bottleneck: { name: "B" }, warnings: [],
        valueAddedRatio: 25, nonValueAddedRatio: 75
      })
    }
  });
  feature.render(state);
  for (const label of ["加工時間", "運送時間", "等待時間", "總前置時間", "在製品", "有效產能", "整體良率", "瓶頸工序"]) {
    assert.match(elements["metric-strip"].innerHTML, new RegExp(label));
  }
  assert.match(elements["time-legend"].innerHTML, /增值 25%/);
  assert.match(elements["time-legend"].innerHTML, /非增值 75%/);
});

test("canvas reconnect validates inside store transaction mutator", async () => {
  const { createCanvasInteractions } = await import("../features/canvas/interactions.js");
  const draft = projectFixture();
  let history = 0;
  const interactions = createCanvasInteractions({
    store: {
      transact(_label, mutator) {
        mutator(draft);
        history++;
      }
    },
    model: {
      reconnectEdge() {
        throw new Error("invalid reconnect");
      }
    }
  });
  assert.throws(() => interactions.reconnect("edge-1", "target", "node-2"), /invalid reconnect/);
  assert.equal(history, 0);
});

test("library open loads repository project through store.openProject", async () => {
  const { createLibraryFeature } = await import("../features/library/index.js");
  const project = projectFixture();
  let opened = null;
  const feature = createLibraryFeature({
    store: { openProject(value) { opened = value; } },
    model: { deserializeProject: (text) => JSON.parse(text) },
    repository: {
      getProject: async () => structuredClone(project),
      saveProject: async () => {}
    }
  });
  await feature.open("project-1");
  assert.equal(opened.project.id, "project-1");
});

test("inspector templates preserve every baseline node, material, quality, and edge field", async () => {
  const text = await source("features/inspector/templates.js");
  for (const name of [
    "vsm.utilization", "vsm.batchSize", "vsm.shifts", "vsm.availableMinutes",
    "vsm.demand", "vsm.plannedOutput", "vsm.actualOutput",
    "machine.number", "machine.status", "machine.theoreticalCapacity",
    "machine.utilization", "machine.maintenanceCycle", "machine.downtime",
    "labor.hoursPerShift", "labor.owner",
    "sampleFrequency", "sampleSize", "defectRate", "owner", "action",
    "partNo", "type", "usage", "lossRate", "stock", "safetyStock", "supplier",
    "edge.probability", "edge.transportation.timeUnit", "edge.transportation.distance",
    "edge.transportation.distanceUnit", "edge.transportation.batchSize",
    "edge.transportation.owner", "edge.transportation.notes",
    "edge.rework.reason", "edge.rework.condition", "edge.rework.maxAttempts"
  ]) {
    assert.match(text, new RegExp(name.replaceAll(".", "\\.")), `missing inspector field ${name}`);
  }
  for (const type of ["number", "checkbox", "multi-select", "select", "person", "date", "url", "attachment", "formula"]) {
    assert.match(text, new RegExp(`definition\\.type\\s*===\\s*"${type}"`), `missing typed control ${type}`);
  }
});

test("canvas modules preserve baseline rendering and interaction operations", async () => {
  const render = await source("features/canvas/render.js");
  const interactions = await source("features/canvas/interactions.js");
  const index = await source("features/canvas/index.js");
  for (const operation of [
    "renderNodeCard", "renderEdge", "renderEdgeArrow", "drawMinimap",
    "redrawEdgesFromDom", "getPortCenter", "fallbackPortCenter"
  ]) assert.match(render, new RegExp(`\\b${operation}\\b`), `missing canvas render ${operation}`);
  for (const operation of [
    "startNodePointer", "startEdgeHandlePointer", "startCanvasPointer",
    "handleGlobalPointerMove", "handleGlobalPointerUp", "completeConnection",
    "cancelConnection", "beginEdgeCreation", "finishEdgeDialog", "createPendingEdge",
    "drawSelectionBox", "completeSelection", "duplicateSelection",
    "duplicateClipboard", "deleteSelection", "handleKeyboard"
  ]) assert.match(interactions, new RegExp(`\\b${operation}\\b`), `missing canvas interaction ${operation}`);
  for (const operation of [
    "renderBreadcrumbs", "renderFieldMenu", "setViewMode", "fitView",
    "autoLayout", "editProjectParameters"
  ]) assert.match(index, new RegExp(`\\b${operation}\\b`), `missing canvas coordinator ${operation}`);
});

test("pointer viewport updates bypass the full render coordinator", async () => {
  const app = await source("app.js");
  const interactions = await source("features/canvas/interactions.js");
  const renderKey = app.match(/const renderKey = JSON\.stringify\(\{([\s\S]*?)\}\);/)?.[1] || "";
  assert.doesNotMatch(renderKey, /\bviewport\b/);
  assert.match(interactions, /applyViewport\(store\.getState\(\),elements\)/);
});

test("canvas pointermove pan and selection frames do not write ephemeral store state", async () => {
  const { createCanvasInteractions } = await import("../features/canvas/interactions.js");
  let updates = 0;
  let stateReads = 0;
  let state = {
    project: projectFixture(),
    currentGraphId: "main",
    selectedNodeIds: new Set(),
    selectedEdgeId: null,
    viewport: { x: 0, y: 0, zoom: 1 },
    edgeType: "sequence"
  };
  const viewport = fakeTarget();
  viewport.clientWidth = 800;
  viewport.clientHeight = 600;
  viewport.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });
  viewport.focus = () => {};
  const selectionBox = fakeTarget();
  selectionBox.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0 });
  const interactions = createCanvasInteractions({
    store: {
      getState: () => {
        stateReads++;
        return structuredClone(state);
      },
      updateEphemeral(patch) {
        updates++;
        state = { ...state, ...patch };
      }
    },
    elements: {
      "canvas-viewport": viewport,
      "canvas-world": fakeTarget(),
      "zoom-label": fakeTarget(),
      "selection-box": selectionBox,
      "node-layer": { children: [] },
      "draft-edge": fakeTarget()
    }
  });

  interactions.handleGlobalPointerMove({ clientX: 1, clientY: 1 });
  assert.equal(stateReads, 0);

  interactions.startCanvasPointer({
    clientX: 10,
    clientY: 10,
    shiftKey: false,
    target: { closest: () => null }
  });
  stateReads = 0;
  updates = 0;
  interactions.handleGlobalPointerMove({ clientX: 20, clientY: 30 });
  assert.equal(updates, 0);

  interactions.handleGlobalPointerUp({ clientX: 20, clientY: 30 });
  interactions.startCanvasPointer({
    clientX: 10,
    clientY: 10,
    shiftKey: true,
    target: { closest: () => null }
  });
  updates = 0;
  interactions.handleGlobalPointerMove({ clientX: 40, clientY: 50 });
  assert.equal(updates, 0);
});

test("view mode buttons are bound by one feature only", async () => {
  const { createCanvasFeature } = await import("../features/canvas/index.js");
  const { createTableFeature } = await import("../features/table/index.js");
  const button = fakeTarget();
  button.dataset = { viewMode: "table" };
  let updates = 0;
  const state = {
    project: projectFixture(),
    currentGraphId: "main",
    selectedNodeIds: new Set(),
    selectedEdgeId: null,
    viewMode: "canvas",
    edgeType: "sequence",
    viewport: { x: 0, y: 0, zoom: 1 },
    expandedTableNodes: new Set(),
    expandedDetails: new Map()
  };
  const store = {
    getState: () => state,
    updateEphemeral() { updates++; }
  };
  const documentRef = {
    querySelectorAll: (selector) => selector === "[data-view-mode]" ? [button] : [],
    querySelector: () => fakeTarget()
  };
  const canvasFeature = createCanvasFeature({
    store,
    elements: canvasElements(),
    model: {},
    geometry: {},
    domain: { evaluateFields: () => ({ values: {}, errors: {} }) },
    document: documentRef,
    window: fakeWindow()
  });
  const tableFeature = createTableFeature({
    store,
    elements: { "process-table-body": fakeTarget() },
    domain: { buildTableRows: () => [] },
    document: documentRef
  });
  canvasFeature.bind();
  tableFeature.bind();

  button.emit("click", { target: button });
  assert.equal(updates, 1);
});

test("app render coordinator avoids full project stringify and preserves bfcache pagehide", async () => {
  const app = await source("app.js");
  assert.doesNotMatch(app, /project:\s*state\.project/);
  assert.doesNotMatch(app, /projects:\s*state\.projects/);
  assert.match(app, /if\s*\(\s*event\.persisted\s*\)\s*return/);
  assert.doesNotMatch(app, /pagehide[\s\S]*once:\s*true/);
});

function fakeTarget() {
  const listeners = new Map();
  return {
    hidden: false,
    disabled: false,
    innerHTML: "",
    textContent: "",
    style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    emit(type, event) {
      return listeners.get(type)?.map((listener) => listener(event));
    },
    querySelectorAll() { return []; }
  };
}

function fakeWindow() {
  return {
    addEventListener() {},
    prompt: () => null,
    confirm: () => true,
    queueMicrotask: (callback) => callback()
  };
}

function canvasElements() {
  return {
    breadcrumbs: fakeTarget(),
    "field-display-menu": fakeTarget(),
    "node-layer": fakeTarget(),
    "edge-paths": fakeTarget(),
    "edge-arrowheads": fakeTarget(),
    "canvas-world": fakeTarget(),
    "canvas-viewport": fakeTarget(),
    "table-view": fakeTarget(),
    "zoom-label": fakeTarget(),
    minimap: { getContext: () => null },
    "auto-layout-button": fakeTarget(),
    "fit-view-button": fakeTarget(),
    "project-settings-button": fakeTarget(),
    "field-display-button": fakeTarget(),
    "edge-form": fakeTarget(),
    "edge-overlay-layer": fakeTarget(),
    "draft-edge": fakeTarget(),
    "undo-button": fakeTarget(),
    "redo-button": fakeTarget(),
    "editor-view": fakeTarget(),
    "selection-box": fakeTarget(),
    "graph-title": fakeTarget()
  };
}

function tableClick(nodeId, action) {
  const row = { dataset: { tableNodeId: nodeId } };
  const actionTarget = { dataset: { tableAction: action } };
  return {
    target: {
      disabled: false,
      closest(selector) {
        if (selector === "[data-table-node-id]") return row;
        if (selector === "[data-table-action]") return actionTarget;
        return null;
      }
    }
  };
}

function projectFixture() {
  return {
    project: { id: "project-1", name: "Project", mainGraphId: "main" },
    projectParameters: { demand: 1, targetYield: 90, shiftMinutes: 480, quantityUnit: "件", timeUnit: "分鐘" },
    propertyDefinitions: [],
    people: [],
    graphs: [{ id: "main", name: "Main", kind: "main", parentNodeId: null }],
    nodes: [{
      id: "node-1", graphId: "main", name: "Node", code: "", department: "",
      status: "active", position: { x: 0, y: 0 }, propertyValues: {},
      vsm: { cycleTime: 1, effectiveCapacity: 1, yieldRate: 100 },
      machine: {}, labor: { actual: 0, required: 0 }, materials: [], qualityControls: []
    }],
    edges: [],
    displayPreferences: { fields: [] }
  };
}
