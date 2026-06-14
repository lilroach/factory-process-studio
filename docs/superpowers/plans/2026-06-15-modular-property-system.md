# Modular Property System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Refactor the application into focused native ES modules and add a project-wide Notion-style property system with IndexedDB attachments and portable JSON backups.

**Architecture:** Keep `core/` deterministic and DOM-free, route all editor mutations through one transaction store, and split UI behavior by workflow under `features/`. IndexedDB remains the primary store; complete `.vsm.json` import/export carries attachment bodies as Base64.

**Tech Stack:** Native ES modules, browser DOM APIs, IndexedDB, Node.js built-in test runner, Node.js built-in HTTP server

---

## File Structure

### Domain and persistence

- Create `core/properties.js`: property definitions, defaults, validation, conversion, and value projection.
- Create `core/project-io.js`: complete backup serialization, parsing, attachment Base64 conversion, and duplicate-copy preparation.
- Modify `core/model.js`: schema v2 creation and v1-to-v2 migration.
- Modify `core/formula.js`: evaluate formula definitions from property definitions.
- Replace `core/storage.js`: versioned IndexedDB repository for projects and attachment `Blob` records.

### Editor architecture

- Create `editor/store.js`: state, subscriptions, transactions, history, dirty state, and autosave scheduling.
- Create `editor/selectors.js`: current graph, nodes, edges, and selection selectors.
- Create `ui/dom.js`: element cache and DOM contracts.
- Create `ui/format.js`: escaping, labels, number display, and safe URL validation.
- Create `ui/forms.js`: shared field and section templates.
- Create `ui/toast.js`: toast presentation.

### Features

- Create `features/library/index.js`: project library, import, export, create, open, and delete.
- Create `features/canvas/index.js`: canvas orchestration.
- Create `features/canvas/render.js`: nodes, edges, arrows, and minimap rendering.
- Create `features/canvas/interactions.js`: pointer, connection, viewport, keyboard, and layout interactions.
- Create `features/table/index.js`: hierarchical table rendering and interaction.
- Create `features/inspector/index.js`: node and edge inspector orchestration.
- Create `features/inspector/templates.js`: dynamic property, material, quality, and edge forms.
- Create `features/analysis/index.js`: analysis dock rendering and warning navigation.
- Create `features/properties/index.js`: property manager UI and mutations.
- Modify `app.js`: composition root only.
- Modify `index.html`: property manager dialog and attachment controls.
- Modify `styles.css`: property manager and dynamic property controls.

### Tests

- Create `tests/properties.test.js`.
- Create `tests/project-io.test.js`.
- Create `tests/storage.test.js`.
- Create `tests/store.test.js`.
- Create `tests/module-contract.test.js`.
- Modify `tests/model.test.js`, `tests/formula.test.js`, and `tests/ui-contract.test.js`.

---

### Task 1: Property Domain Model

**Files:**
- Create: `core/properties.js`
- Create: `tests/properties.test.js`

- [ ] **Step 1: Write failing tests for built-in definitions and custom value defaults**

```js
import test from "node:test";
import assert from "node:assert/strict";

import {
  createBuiltInPropertyDefinitions,
  createPropertyDefinition,
  getNodePropertyValue
} from "../core/properties.js";

test("creates stable built-in definitions", () => {
  const definitions = createBuiltInPropertyDefinitions();
  const cycleTime = definitions.find((item) => item.key === "cycleTime");

  assert.equal(cycleTime.id, "system:vsm.cycleTime");
  assert.equal(cycleTime.type, "number");
  assert.equal(cycleTime.system, true);
  assert.equal(cycleTime.config.unit, "minute");
});

test("uses a custom property default without copying it onto the node", () => {
  const definition = createPropertyDefinition({
    id: "property-priority",
    key: "priority",
    name: "優先級",
    type: "select",
    defaultValue: "normal"
  });
  const node = { propertyValues: {} };

  assert.equal(getNodePropertyValue(node, definition), "normal");
  assert.deepEqual(node.propertyValues, {});
});
```

- [ ] **Step 2: Run the focused tests and verify failure**

Run: `node --test tests/properties.test.js`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `core/properties.js`.

- [ ] **Step 3: Implement property types, built-in definitions, and defaults**

Create exports with these signatures:

```js
export const PROPERTY_TYPES = [
  "text", "number", "date", "checkbox", "select", "multi-select",
  "formula", "person", "url", "attachment", "createdTime", "modifiedTime"
];

export function createBuiltInPropertyDefinitions() {}
export function createPropertyDefinition(input) {}
export function validatePropertyDefinition(definition, definitions = []) {}
export function getNodePropertyValue(node, definition) {}
export function setNodePropertyValue(node, definition, value) {}
export function projectNodeFields(node, definitions, parameters = {}) {}
```

Use stable IDs such as `system:basic.name`, `system:vsm.cycleTime`, `system:machine.count`, and `system:labor.actual`. Custom definitions require a UUID-like ID supplied by the caller and a unique formula-safe key.

- [ ] **Step 4: Add failing tests for every supported value type**

Add table-driven tests covering text, number constraints and precision, ISO dates, checkbox booleans, stable select option IDs, multi-select arrays, person IDs, safe URLs, attachment ID arrays, and read-only system timestamps.

```js
test("rejects unsafe URL protocols", () => {
  const definition = createPropertyDefinition({
    id: "property-link",
    key: "workInstruction",
    name: "作業指導書",
    type: "url"
  });

  assert.throws(() => setNodePropertyValue({ propertyValues: {} }, definition, "javascript:alert(1)"), /http/i);
});
```

- [ ] **Step 5: Implement normalization and validation**

Add:

```js
export function normalizePropertyValue(definition, value) {}
export function validatePropertyValue(definition, value) {}
export function addPropertyDefinition(project, input) {}
export function updatePropertyDefinition(project, definitionId, changes) {}
export function previewPropertyTypeConversion(project, definitionId, nextType) {}
export function convertPropertyType(project, definitionId, nextType) {}
export function deactivateProperty(project, definitionId) {}
export function restoreProperty(project, definitionId) {}
```

Type conversion returns `{ compatible, incompatibleNodeIds, convertedProject }`; it never mutates the input project.

- [ ] **Step 6: Run property tests**

Run: `node --test tests/properties.test.js`

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add core/properties.js tests/properties.test.js
git commit -m "feat: add shared property domain model"
```

---

### Task 2: Schema Version 2 and Legacy Migration

**Files:**
- Modify: `core/model.js`
- Modify: `tests/model.test.js`

- [ ] **Step 1: Write failing schema and migration tests**

```js
test("creates schema v2 projects with shared property definitions", () => {
  const project = createProject({ name: "新版流程" });

  assert.equal(project.schemaVersion, 2);
  assert.ok(project.propertyDefinitions.some((item) => item.id === "system:vsm.cycleTime"));
  assert.deepEqual(project.people, []);
  assert.deepEqual(project.nodes, []);
});

test("migrates legacy custom field values from keys to definition ids", () => {
  const legacy = createLegacyProjectFixture();
  legacy.customFieldDefinitions = [
    { id: "legacy-field", key: "temperature", label: "溫度", type: "number" }
  ];
  legacy.nodes[0].customValues = { temperature: 80 };

  const restored = deserializeProject(JSON.stringify(legacy));
  const definition = restored.propertyDefinitions.find((item) => item.key === "temperature");

  assert.equal(restored.schemaVersion, 2);
  assert.equal(restored.nodes[0].propertyValues[definition.id], 80);
  assert.equal("customValues" in restored.nodes[0], false);
});
```

Create `createLegacyProjectFixture()` inside the test file with `schemaVersion: 1`; do not use `createProject()` for that fixture after the schema bump.

- [ ] **Step 2: Run model tests and verify failure**

Run: `node --test tests/model.test.js`

Expected: FAIL because new projects still use schema version 1 and lack `propertyDefinitions`.

- [ ] **Step 3: Implement schema v2 creation**

In `createProject()`:

```js
schemaVersion: 2,
propertyDefinitions: createBuiltInPropertyDefinitions(),
people: [],
```

Each new node includes:

```js
propertyValues: {},
createdAt: now,
updatedAt: now
```

Keep the existing structured `vsm`, `machine`, `labor`, `qualityControls`, and `materials` fields as the canonical storage for system properties.

- [ ] **Step 4: Implement deterministic v1 migration**

Split deserialization into:

```js
export function migrateProject(value) {}
export function validateProject(value) {}
export function deserializeProject(text) {}
```

Migration maps built-in property definitions to existing structured paths, converts legacy custom definitions and values, initializes `people`, and preserves quality and transportation migrations.

- [ ] **Step 5: Add tests for system restrictions and timestamp updates**

Verify system definitions cannot be removed or change type, and `updateNode()` changes `node.updatedAt` while retaining `node.createdAt`.

- [ ] **Step 6: Run model and property tests**

Run: `node --test tests/model.test.js tests/properties.test.js`

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add core/model.js tests/model.test.js
git commit -m "feat: migrate projects to property schema v2"
```

---

### Task 3: Editor Store and Transaction Boundary

**Files:**
- Create: `editor/store.js`
- Create: `editor/selectors.js`
- Create: `tests/store.test.js`

- [ ] **Step 1: Write failing transaction tests**

```js
import test from "node:test";
import assert from "node:assert/strict";

import { createEditorStore } from "../editor/store.js";

test("commits one undo snapshot for a successful transaction", () => {
  const project = { project: { id: "p1" }, updatedAt: "old", nodes: [] };
  const store = createEditorStore({ saveProject: async () => {} });
  store.openProject(project);

  store.transact("add node", (draft) => {
    draft.nodes.push({ id: "n1" });
    return draft;
  });

  assert.equal(store.getState().project.nodes.length, 1);
  assert.equal(store.getState().history.length, 1);
  assert.equal(store.getState().future.length, 0);
  assert.equal(store.getState().dirty, true);
});

test("does not alter history when a transaction throws", () => {
  const store = createEditorStore({ saveProject: async () => {} });
  store.openProject({ project: { id: "p1" }, nodes: [] });

  assert.throws(() => store.transact("invalid", () => { throw new Error("bad"); }), /bad/);
  assert.equal(store.getState().history.length, 0);
  assert.equal(store.getState().project.nodes.length, 0);
});
```

- [ ] **Step 2: Run store tests and verify failure**

Run: `node --test tests/store.test.js`

Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 3: Implement store state and subscriptions**

Expose:

```js
export function createEditorStore({ saveProject, autosaveDelay = 550, now = () => new Date().toISOString() }) {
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
```

Clone project snapshots with `structuredClone`. Limit history to 60 entries. `transact()` updates `updatedAt`, schedules save, and notifies subscribers only after successful completion.

- [ ] **Step 4: Add fake-timer autosave and undo/redo tests**

Inject `schedule` and `cancelSchedule` functions so tests do not wait:

```js
const callbacks = [];
const store = createEditorStore({
  saveProject: async (project) => saved.push(project),
  schedule: (callback) => (callbacks.push(callback), callbacks.length - 1),
  cancelSchedule: () => {}
});
```

Verify multiple edits before the callback result in one save of the newest project.

- [ ] **Step 5: Implement selectors**

Export pure selectors:

```js
export function currentGraph(state) {}
export function currentNodes(state) {}
export function currentEdges(state) {}
export function selectedNode(state) {}
export function selectedEdge(state) {}
```

- [ ] **Step 6: Run store tests**

Run: `node --test tests/store.test.js`

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add editor/store.js editor/selectors.js tests/store.test.js
git commit -m "feat: centralize editor transactions and history"
```

---

### Task 4: Shared UI Modules and Feature Extraction

**Files:**
- Create: `ui/dom.js`
- Create: `ui/format.js`
- Create: `ui/forms.js`
- Create: `ui/toast.js`
- Create: `features/library/index.js`
- Create: `features/canvas/index.js`
- Create: `features/canvas/render.js`
- Create: `features/canvas/interactions.js`
- Create: `features/table/index.js`
- Create: `features/inspector/index.js`
- Create: `features/inspector/templates.js`
- Create: `features/analysis/index.js`
- Modify: `app.js`
- Create: `tests/module-contract.test.js`
- Modify: `tests/ui-contract.test.js`

- [ ] **Step 1: Write failing module-boundary tests**

```js
test("app is a composition root rather than a feature controller", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

  assert.match(app, /createEditorStore/);
  assert.match(app, /createCanvasFeature/);
  assert.doesNotMatch(app, /function renderNodeCard/);
  assert.doesNotMatch(app, /function nodeInspectorTemplate/);
  assert.ok(app.split(/\r?\n/).length < 180);
});
```

Also assert that feature modules exist and no feature imports another feature module.

- [ ] **Step 2: Run contract tests and verify failure**

Run: `node --test tests/module-contract.test.js tests/ui-contract.test.js`

Expected: FAIL because `app.js` still contains all feature functions.

- [ ] **Step 3: Extract shared UI helpers without behavior changes**

Move:

- element caching to `ui/dom.js`;
- escaping, labels, display values, and filename sanitizing to `ui/format.js`;
- `field`, `numberField`, `section`, material input, and quality input templates to `ui/forms.js`;
- toast rendering to `ui/toast.js`.

Keep function signatures unchanged where possible to reduce call-site churn.

- [ ] **Step 4: Extract read-only rendering modules**

Move table, inspector templates, analysis rendering, and canvas SVG/card rendering first. Pass `{ store, elements, helpers }` explicitly and read state with `store.getState()`.

- [ ] **Step 5: Extract event binding and mutation handlers**

Create feature factories:

```js
export function createCanvasFeature(dependencies) {
  return { bind, render, destroy };
}
```

Use the same interface for library, table, inspector, and analysis features. All project writes call `store.transact()`; ephemeral selection, viewport, and pointer state call `store.updateEphemeral()`.

- [ ] **Step 6: Reduce app.js to composition**

`initialize()` must:

1. cache elements;
2. create repository and store;
3. create feature instances;
4. subscribe one render coordinator;
5. bind features;
6. refresh the library.

- [ ] **Step 7: Update UI contract tests**

Replace source-regex checks that target old `app.js` locations with checks against `features/canvas/interactions.js` and store transaction ordering.

- [ ] **Step 8: Run all tests and syntax checks**

Run: `npm test`

Expected: all existing and new tests PASS.

Run: `npm run check`

Expected: PASS after updating the script to check all `.js` files through:

```json
"check": "node scripts/check-js.mjs"
```

Create `scripts/check-js.mjs` using only `node:fs/promises`, `node:path`, and `node:child_process` to recursively run `node --check` for project JavaScript outside `.git`, `.superpowers`, and `.od-skills`.

```js
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const ignored = new Set([".git", ".superpowers", ".od-skills", "node_modules"]);

async function collect(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collect(path));
    else if (entry.isFile() && path.endsWith(".js")) files.push(path);
  }
  return files;
}

for (const file of await collect(process.cwd())) {
  const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
```

- [ ] **Step 9: Commit**

```powershell
git add app.js package.json scripts ui editor features tests
git commit -m "refactor: split editor into feature modules"
```

---

### Task 5: IndexedDB Project and Attachment Repository

**Files:**
- Modify: `core/storage.js`
- Create: `tests/storage.test.js`

- [ ] **Step 1: Write repository tests against an injected IndexedDB adapter**

Because Node does not provide browser IndexedDB, define the repository over a small adapter and test it with an in-memory adapter:

```js
test("stores attachment blobs separately from project metadata", async () => {
  const adapter = createMemoryStorageAdapter();
  const repository = createProjectRepository(adapter);
  const blob = new Blob(["work instruction"], { type: "text/plain" });

  await repository.saveAttachment({
    id: "a1",
    projectId: "p1",
    name: "wi.txt",
    type: "text/plain",
    size: blob.size,
    blob
  });

  const restored = await repository.getAttachment("a1");
  assert.equal(await restored.blob.text(), "work instruction");
});
```

- [ ] **Step 2: Run storage tests and verify failure**

Run: `node --test tests/storage.test.js`

Expected: FAIL because repository and adapter exports do not exist.

- [ ] **Step 3: Implement repository interfaces**

Export:

```js
export function createProjectRepository(adapter = createIndexedDbAdapter()) {}
export function createIndexedDbAdapter(indexedDb = globalThis.indexedDB) {}
export function createMemoryStorageAdapter() {}
```

Repository methods:

```js
listProjects()
getProject(id)
saveProject(project)
deleteProject(id)
listAttachments(projectId)
getAttachment(id)
saveAttachment(record)
deleteAttachment(id)
replaceProjectBundle({ project, attachments })
```

Upgrade the database to version 2 and create the `attachments` store with a `projectId` index while preserving existing `projects`.

- [ ] **Step 4: Add capacity and unreachable attachment tests**

Use constants:

```js
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_PROJECT_ATTACHMENT_BYTES = 250 * 1024 * 1024;
```

Test rejection before writes and add `deleteUnreferencedAttachments(project)` to compare attachment property IDs with repository records.

- [ ] **Step 5: Run storage tests**

Run: `node --test tests/storage.test.js`

Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add core/storage.js tests/storage.test.js
git commit -m "feat: persist attachment blobs in indexeddb"
```

---

### Task 6: Complete JSON Backup Import and Export

**Files:**
- Create: `core/project-io.js`
- Create: `tests/project-io.test.js`
- Modify: `features/library/index.js`

- [ ] **Step 1: Write failing attachment round-trip tests**

```js
test("round trips a project and attachment through one JSON backup", async () => {
  const project = createProject({ name: "可攜備份" });
  const attachment = {
    id: "a1",
    projectId: project.project.id,
    name: "instruction.txt",
    type: "text/plain",
    size: 5,
    blob: new Blob(["hello"], { type: "text/plain" })
  };

  const text = await serializeProjectBundle({ project, attachments: [attachment] });
  const restored = await deserializeProjectBundle(text);

  assert.equal(restored.project.project.name, "可攜備份");
  assert.equal(await restored.attachments[0].blob.text(), "hello");
});
```

- [ ] **Step 2: Run project I/O tests and verify failure**

Run: `node --test tests/project-io.test.js`

Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 3: Implement portable bundle conversion**

Export:

```js
export async function serializeProjectBundle({ project, attachments }) {}
export async function deserializeProjectBundle(text) {}
export function estimateProjectBundleBytes(project, attachments) {}
export function prepareImportedCopy(bundle) {}
```

Attachment JSON shape:

```js
{
  id,
  projectId,
  name,
  type,
  size,
  createdAt,
  updatedAt,
  base64
}
```

Use `Blob.arrayBuffer()`, `Uint8Array`, and chunked Base64 conversion to avoid spreading large arrays into a function call.

- [ ] **Step 4: Add invalid bundle and duplicate-copy tests**

Verify malformed Base64, attachment size mismatch, unsupported schema, unsafe URLs, and missing property definitions are rejected before repository writes. `prepareImportedCopy()` assigns a new project ID and rewrites all attachment `projectId` values.

- [ ] **Step 5: Wire library import and export**

Export fetches project attachments from the repository, warns above 20 MB estimated JSON size, creates a Blob, and downloads `<safe-name>.vsm.json`.

Import compares local and imported `updatedAt`, displays both timestamps, and calls `replaceProjectBundle()` only after the user chooses replace or copy.

- [ ] **Step 6: Run focused and full tests**

Run: `node --test tests/project-io.test.js tests/storage.test.js tests/model.test.js`

Expected: PASS.

Run: `npm test`

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add core/project-io.js features/library/index.js tests/project-io.test.js
git commit -m "feat: export and import complete project backups"
```

---

### Task 7: Property Manager UI

**Files:**
- Create: `features/properties/index.js`
- Modify: `index.html`
- Modify: `styles.css`
- Modify: `app.js`
- Modify: `tests/ui-contract.test.js`

- [ ] **Step 1: Write failing UI contract tests**

```js
test("property manager exposes shared definition controls", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

  assert.match(html, /id="property-manager-button"/);
  assert.match(html, /id="property-dialog"/);
  assert.match(html, /id="property-definition-list"/);
  assert.match(html, /id="property-editor-form"/);
});
```

- [ ] **Step 2: Run UI tests and verify failure**

Run: `node --test tests/ui-contract.test.js`

Expected: FAIL because the property manager elements do not exist.

- [ ] **Step 3: Add property manager markup and styles**

Add a toolbar button and dialog with:

- definition list ordered by `order`;
- active/inactive filter;
- name, key, description, group, type, default, required controls;
- card/table/inspector display controls;
- number configuration;
- select option editor;
- deactivate and restore actions;
- conversion result summary.

- [ ] **Step 4: Implement property manager behavior**

`createPropertiesFeature({ store, elements, toast })` binds the dialog and uses:

```js
store.transact("add property", (project) => addPropertyDefinition(project, input));
store.transact("edit property", (project) => updatePropertyDefinition(project, id, changes));
store.transact("deactivate property", (project) => deactivateProperty(project, id));
```

Before type changes, call `previewPropertyTypeConversion()` and block when `incompatibleNodeIds.length > 0`.

- [ ] **Step 5: Add people directory editing**

Add project-local people entries `{ id, name, role, active }` in the same dialog. Prevent deactivation only from removing historical values; inactive people remain displayable on existing cards.

- [ ] **Step 6: Run UI and property tests**

Run: `node --test tests/ui-contract.test.js tests/properties.test.js`

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add features/properties/index.js index.html styles.css app.js tests/ui-contract.test.js
git commit -m "feat: add shared property manager"
```

---

### Task 8: Dynamic Inspector, Card, Table, and Attachments

**Files:**
- Modify: `features/inspector/index.js`
- Modify: `features/inspector/templates.js`
- Modify: `features/canvas/render.js`
- Modify: `features/table/index.js`
- Modify: `features/analysis/index.js`
- Modify: `styles.css`
- Modify: `tests/ui-contract.test.js`
- Modify: `tests/formula.test.js`

- [ ] **Step 1: Write failing dynamic rendering contracts**

Add tests asserting:

- inspector templates iterate `propertyDefinitions`;
- canvas renderer uses definition display settings;
- table renderer derives columns from active table properties;
- attachment inputs use `data-property-id`;
- hard-coded `FIELD_OPTIONS` no longer exists.

- [ ] **Step 2: Run focused tests and verify failure**

Run: `node --test tests/ui-contract.test.js tests/formula.test.js`

Expected: FAIL while renderers remain hard-coded.

- [ ] **Step 3: Implement dynamic property input templates**

Create one renderer per type:

```js
const PROPERTY_INPUT_RENDERERS = {
  text: renderTextProperty,
  number: renderNumberProperty,
  date: renderDateProperty,
  checkbox: renderCheckboxProperty,
  select: renderSelectProperty,
  multiSelect: renderMultiSelectProperty,
  formula: renderReadonlyProperty,
  person: renderPersonProperty,
  url: renderUrlProperty,
  attachment: renderAttachmentProperty,
  createdTime: renderReadonlyProperty,
  modifiedTime: renderReadonlyProperty
};
```

Group active inspector-visible definitions and preserve explicit structured sections for materials and quality controls.

- [ ] **Step 4: Implement attachment interaction**

On file selection:

1. validate file and project capacity;
2. create attachment metadata and save the `Blob`;
3. transact the attachment ID into the node property value;
4. render open, download, and remove actions.

On removal, transact the reference removal, persist the project, then call repository cleanup for unreachable attachments.

- [ ] **Step 5: Convert card and table display**

Remove `FIELD_OPTIONS`. Sort active definitions by display order and render:

- at most 8 card properties with `display.card === true`;
- table columns with `display.table === true`;
- units and select labels from definition configuration.

- [ ] **Step 6: Update formula projection and analysis warnings**

Formula evaluation receives values projected from system paths and custom property IDs. Add formula errors to analysis warnings using the property display name.

- [ ] **Step 7: Run full verification**

Run: `npm test`

Expected: PASS.

Run: `npm run check`

Expected: PASS.

- [ ] **Step 8: Commit**

```powershell
git add features core/formula.js styles.css tests
git commit -m "feat: render shared properties and attachments"
```

---

### Task 9: Regression, Documentation, and Browser Verification

**Files:**
- Modify: `README.md`
- Modify: `tests/module-contract.test.js`
- Modify: `tests/ui-contract.test.js`

- [ ] **Step 1: Update zero-install documentation**

Document:

```powershell
node server.mjs
```

State explicitly that `npm install` is unnecessary, IndexedDB is the primary store, `.vsm.json` is manual portable backup, and attachments are included in complete exports.

- [ ] **Step 2: Add final architecture guards**

Tests must enforce:

- `app.js` remains below 180 lines;
- `core/` does not reference `document`, `window`, or DOM element types;
- feature modules do not import other feature modules;
- no runtime dependency is declared in `package.json`;
- all JavaScript is included by `scripts/check-js.mjs`.

- [ ] **Step 3: Run automated verification**

Run: `npm test`

Expected: all tests PASS with zero failures.

Run: `npm run check`

Expected: PASS.

- [ ] **Step 4: Start the application**

Run: `node server.mjs`

Expected: console prints `製程管理大師已啟動：http://127.0.0.1:4173`.

- [ ] **Step 5: Perform manual browser smoke test**

Verify:

1. legacy IndexedDB projects open and migrate;
2. add each property type;
3. edit values on two different cards;
4. undo and redo property edits;
5. attach, open, download, and remove a file;
6. export a complete JSON backup;
7. delete the local project and import the backup;
8. confirm attachment content and property values are restored;
9. confirm canvas connections, table hierarchy, inspector editing, and analysis still work;
10. reload and confirm autosaved values remain.

- [ ] **Step 6: Inspect final diff**

Run: `git status --short`

Expected: only intended project files are modified; `.superpowers/` remains ignored and existing unrelated untracked files are not removed.

Run: `git diff --stat`

Expected: changes are concentrated in `core/`, `editor/`, `features/`, `ui/`, tests, and documentation.

- [ ] **Step 7: Commit**

```powershell
git add README.md package.json scripts app.js core editor features ui index.html styles.css tests
git commit -m "docs: finalize modular property system"
```
