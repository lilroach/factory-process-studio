import { currentEdges, currentNodes } from "../../editor/selectors.js";
import { clamp } from "../../ui/format.js";

export function createCanvasInteractions({
  store, elements = {}, model = {}, geometry = {}, toast = () => {}, document: doc = globalThis.document
} = {}) {
  const controller = new AbortController();
  const on = (target, type, listener, options = {}) =>
    target?.addEventListener?.(type, listener, { ...options, signal: controller.signal });

  function selectNode(event) {
    const card = event.target.closest("[data-node-id]");
    if (!card) return;
    const state = store.getState();
    if (event.target.closest("[data-open-subflow]")) {
      const node = currentNodes(state).find((item) => item.id === card.dataset.nodeId);
      if (node?.subflowId) store.updateEphemeral({
        currentGraphId: node.subflowId, selectedNodeIds: new Set(), selectedEdgeId: null
      });
      return;
    }
    const selected = event.shiftKey ? new Set(state.selectedNodeIds) : new Set();
    selected.has(card.dataset.nodeId) ? selected.delete(card.dataset.nodeId) : selected.add(card.dataset.nodeId);
    store.updateEphemeral({ selectedNodeIds: selected, selectedEdgeId: null });
  }

  function selectEdge(event) {
    const edge = event.target.closest("[data-edge-id]");
    if (edge) store.updateEphemeral({ selectedEdgeId: edge.dataset.edgeId, selectedNodeIds: new Set() });
  }

  function pointerDown(event) {
    const card = event.target.closest("[data-node-id]");
    if (card && !event.target.closest("[data-port]")) {
      const state = store.getState();
      const node = currentNodes(state).find((item) => item.id === card.dataset.nodeId);
      store.updateEphemeral({ drag: {
        nodeId: node.id, startX: event.clientX, startY: event.clientY,
        origin: { ...node.position }
      } });
      return;
    }
    if (event.target === elements["canvas-viewport"] || event.target === elements["canvas-world"]) {
      const viewport = store.getState().viewport;
      store.updateEphemeral({ pan: {
        startX: event.clientX, startY: event.clientY, origin: { ...viewport }
      } });
    }
  }

  function pointerMove(event) {
    const state = store.getState();
    if (state.drag) {
      const position = {
        x: state.drag.origin.x + (event.clientX - state.drag.startX) / state.viewport.zoom,
        y: state.drag.origin.y + (event.clientY - state.drag.startY) / state.viewport.zoom
      };
      store.updateEphemeral({ drag: { ...state.drag, position } });
      const card = elements["node-layer"]?.querySelectorAll("[data-node-id]");
      [...card || []].find((item) => item.dataset.nodeId === String(state.drag.nodeId))
        ?.style.setProperty("transform", `translate(${position.x}px,${position.y}px)`);
    } else if (state.pan) {
      store.updateEphemeral({ viewport: {
        ...state.viewport,
        x: state.pan.origin.x + event.clientX - state.pan.startX,
        y: state.pan.origin.y + event.clientY - state.pan.startY
      } });
    }
  }

  function pointerUp() {
    const state = store.getState();
    if (state.drag?.position) store.transact("移動工序", (draft) =>
      model.updateNode(draft, state.drag.nodeId, { position: state.drag.position }));
    if (state.drag || state.pan) store.updateEphemeral({ drag: null, pan: null });
  }

  function reconnect(edgeId, endpoint, nodeId) {
    // Validation occurs inside the mutator; a thrown reconnect never commits history.
    store.transact("重新連線", (draft) => {
      return model.reconnectEdge(draft, edgeId, endpoint, nodeId);
    });
  }

  function zoom(event) {
    event.preventDefault();
    const state = store.getState();
    store.updateEphemeral({ viewport: {
      ...state.viewport, zoom: clamp(state.viewport.zoom * (event.deltaY > 0 ? 0.9 : 1.1), 0.35, 2)
    } });
  }

  function deleteSelection() {
    const state = store.getState();
    if (!state.selectedNodeIds.size && !state.selectedEdgeId) return;
    store.transact("刪除選取", (draft) => state.selectedNodeIds.size
      ? model.removeNodes(draft, [...state.selectedNodeIds])
      : model.removeEdges(draft, [state.selectedEdgeId]));
    store.updateEphemeral({ selectedNodeIds: new Set(), selectedEdgeId: null });
  }

  function keyboard(event) {
    const target = event.target;
    if (target?.matches?.("input, textarea, select")) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault(); event.shiftKey ? store.redo() : store.undo();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
      event.preventDefault(); store.redo();
    } else if (event.key === "Delete" || event.key === "Backspace") deleteSelection();
  }

  function bind() {
    on(elements["node-layer"], "click", selectNode);
    on(elements["edge-paths"], "click", selectEdge);
    on(elements["canvas-viewport"], "pointerdown", pointerDown);
    on(elements["node-layer"], "pointerdown", pointerDown);
    on(elements["canvas-viewport"], "wheel", zoom, { passive: false });
    on(doc, "pointermove", pointerMove);
    on(doc, "pointerup", pointerUp);
    on(globalThis.window, "keydown", keyboard);
    on(elements["undo-button"], "click", () => store.undo());
    on(elements["redo-button"], "click", () => store.redo());
  }
  return { bind, destroy: () => controller.abort(), reconnect, deleteSelection };
}
