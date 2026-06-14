# ComfyUI Edge Interaction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add ComfyUI-style creation, selection, endpoint reconnection, cancellation, and deletion for process edges.

**Architecture:** Keep graph validity in `core/model.js` through a dedicated `reconnectEdge` operation that reuses the same connection validation as `addEdge`. Extend the existing SVG overlay in `app.js` with selected-edge endpoint handles and a three-mode transient connection state: create, reconnect source, and reconnect target.

**Tech Stack:** Native ES modules, HTML, CSS, SVG, Node.js test runner, IndexedDB application storage.

---

## File Structure

- `core/model.js`: Validate and update an existing edge endpoint while preserving all edge metadata.
- `tests/model.test.js`: Cover endpoint changes, metadata preservation, multi-edge ports, self-links, and cycle rejection.
- `app.js`: Render endpoint handles and coordinate pointer, keyboard, history, and persistence behavior.
- `styles.css`: Add visible, hoverable, draggable endpoint handle styles.
- `tests/ui-contract.test.js`: Guard the SVG pointer-event contract required for dragging handles.

### Task 1: Reconnect Edge Model Operation

**Files:**
- Modify: `core/model.js`
- Test: `tests/model.test.js`

- [ ] **Step 1: Write failing model tests**

Import `reconnectEdge` and add tests that:

```js
test("reconnects either edge endpoint without losing edge metadata", () => {
  // Create A, B, C and an A -> B condition edge with transportation.
  // Reconnect target to C, then source to B.
  // Assert the same id, type, label, condition and transportation remain.
});

test("allows multiple edges on the same input and output ports", () => {
  // Create A -> C and B -> C, then A -> D.
  // Assert all three edges remain.
});

test("rejects invalid endpoint reconnections", () => {
  // Assert self-link and normal-flow cycle reconnections throw.
});
```

- [ ] **Step 2: Run the focused tests and verify failure**

Run:

```powershell
node --test tests/model.test.js
```

Expected: FAIL because `reconnectEdge` is not exported.

- [ ] **Step 3: Implement shared validation and `reconnectEdge`**

Add:

```js
export function reconnectEdge(project, edgeId, endpoint, nodeId) {
  const edge = project.edges.find((item) => item.id === edgeId);
  if (!edge) throw new Error("找不到連線");
  if (!["source", "target"].includes(endpoint)) throw new Error("連線端點無效");
  const source = endpoint === "source" ? nodeId : edge.source;
  const target = endpoint === "target" ? nodeId : edge.target;
  validateEdgeConnection(project, edge.graphId, source, target, edge.type, edge.id);
  return updateEdge(project, edgeId, { [endpoint]: nodeId });
}
```

Extract `validateEdgeConnection(...)` from `addEdge`, and change cycle checking to ignore the edge currently being reconnected:

```js
function createsCycle(project, graphId, source, target, excludeEdgeId = null) {
  // Skip excludeEdgeId while building adjacency.
}
```

- [ ] **Step 4: Run focused and full tests**

Run:

```powershell
node --test tests/model.test.js
npm test
```

Expected: all tests PASS.

### Task 2: Endpoint Handle Pointer Contract

**Files:**
- Modify: `styles.css`
- Test: `tests/ui-contract.test.js`

- [ ] **Step 1: Write a failing UI contract test**

Add assertions requiring:

```js
assert.match(css, /\.edge-handle\s*\{[^}]*pointer-events:\s*all/s);
assert.match(css, /\.edge-handle\s*\{[^}]*cursor:\s*grab/s);
```

- [ ] **Step 2: Run the focused test and verify failure**

Run:

```powershell
node --test tests/ui-contract.test.js
```

Expected: FAIL because `.edge-handle` does not exist.

- [ ] **Step 3: Add endpoint handle styles**

Add a selected-edge control style with:

```css
.edge-handle {
  fill: #94a3b8;
  stroke: #08111f;
  stroke-width: 4;
  pointer-events: all;
  cursor: grab;
}

.edge-handle:hover {
  fill: #34d399;
  transform-box: fill-box;
  transform-origin: center;
  transform: scale(1.15);
}

.edge-handle:active {
  cursor: grabbing;
}
```

- [ ] **Step 4: Run the focused test**

Run:

```powershell
node --test tests/ui-contract.test.js
```

Expected: PASS.

### Task 3: Render and Start Endpoint Reconnection

**Files:**
- Modify: `app.js`

- [ ] **Step 1: Import the model operation and bind the overlay**

Import `reconnectEdge`, then bind:

```js
elements["edge-overlay-layer"].addEventListener("pointerdown", startEdgeHandlePointer);
```

Add `edge-overlay-layer` to the cached element list.

- [ ] **Step 2: Render selected-edge handles**

Extend the overlay rendering so each selected edge adds:

```html
<circle class="edge-handle source" data-edge-id="..." data-edge-endpoint="source" ...></circle>
<circle class="edge-handle target" data-edge-id="..." data-edge-endpoint="target" ...></circle>
```

Both handle centers must use the same `getPortCenter` / `fallbackPortCenter` values used by the formal edge.

- [ ] **Step 3: Start reconnect drag from a handle**

Implement `startEdgeHandlePointer(event)`:

```js
function startEdgeHandlePointer(event) {
  const handle = event.target.closest(".edge-handle");
  if (!handle) return;
  const edge = state.project.edges.find((item) => item.id === handle.dataset.edgeId);
  if (!edge) return;
  const endpoint = handle.dataset.edgeEndpoint;
  const fixedNodeId = endpoint === "source" ? edge.target : edge.source;
  const fixedPortType = endpoint === "source" ? "input" : "output";
  state.connection = {
    mode: endpoint === "source" ? "reconnect-source" : "reconnect-target",
    edgeId: edge.id,
    endpoint,
    fixed: getPortCenter(fixedNodeId, fixedPortType)
  };
}
```

The handler must prevent default behavior, stop propagation, retain edge selection, and add the existing `connecting` canvas class.

### Task 4: Complete or Cancel Create/Reconnect Drag

**Files:**
- Modify: `app.js`

- [ ] **Step 1: Normalize new-line state**

Change new-line start state to:

```js
state.connection = {
  mode: "create",
  source: nodeId,
  fixed: center
};
```

- [ ] **Step 2: Draw the correct draft orientation**

During pointer movement:

```js
if (connection.mode === "reconnect-source") {
  draft = edgePath(pointer, connection.fixed, edge.type === "rework");
} else {
  draft = edgePath(connection.fixed, pointer, edge?.type === "rework");
}
```

- [ ] **Step 3: Complete valid drops**

On pointer up:

- `create`: accept `.port.input`.
- `reconnect-source`: accept `.port.output`.
- `reconnect-target`: accept `.port.input`.

For reconnect:

```js
recordHistory();
state.project = reconnectEdge(state.project, edgeId, endpoint, nodeId);
markChanged();
renderEditor();
```

Catch validation errors, remove the just-added history entry, keep the selected edge, and show the error toast.

- [ ] **Step 4: Add one cancellation helper**

Implement:

```js
function cancelConnection() {
  state.connection = null;
  elements["draft-edge"].hidden = true;
  elements["canvas-viewport"].classList.remove("connecting");
}
```

Use it for pointer-up misses and after successful or rejected drops.

- [ ] **Step 5: Support Escape cancellation**

At the beginning of `handleKeyboard`:

```js
if (event.key === "Escape" && state.connection) {
  event.preventDefault();
  cancelConnection();
  renderCanvas();
  return;
}
```

### Task 5: Regression Verification

**Files:**
- Verify: `app.js`
- Verify: `core/model.js`
- Verify: `styles.css`

- [ ] **Step 1: Run automated verification**

Run:

```powershell
npm test
npm run check
```

Expected: all tests and syntax checks PASS.

- [ ] **Step 2: Verify the served application**

Confirm `http://127.0.0.1:4173/` serves updated `app.js` and `styles.css`, including `reconnectEdge`, `.edge-handle`, and pointer bindings.

- [ ] **Step 3: Browser interaction verification**

In the current local app:

1. Reload the page.
2. Open a project with at least three cards.
3. Drag output port to input port and verify a new line appears.
4. Hover and click the line; verify highlight and two endpoint handles.
5. Drag the target handle to a different card input.
6. Verify the edge ID and transportation settings remain unchanged.
7. Drag the source handle to a different card output.
8. Start another reconnect and press `Escape`; verify the original endpoint remains.
9. Select the line and press `Delete`; verify it is removed.

- [ ] **Step 4: Review the final diff**

Run:

```powershell
git diff -- core/model.js tests/model.test.js app.js styles.css tests/ui-contract.test.js
```

Expected: only changes required for ComfyUI-style line interaction.
