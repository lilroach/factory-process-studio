import { currentGraph, currentNodes } from "../../editor/selectors.js";
import { escapeAttribute, escapeHtml } from "../../ui/format.js";
import { FIELD_OPTIONS, renderCanvas } from "./render.js";
import { createCanvasInteractions } from "./interactions.js";

export function createCanvasFeature(dependencies = {}) {
  const { store, elements = {}, model = {}, toast = () => {}, document: doc = globalThis.document } = dependencies;
  const interactions = createCanvasInteractions(dependencies);
  const controller = new AbortController();
  const on = (target, type, listener) =>
    target?.addEventListener?.(type, listener, { signal: controller.signal });

  function render(state = store?.getState?.()) {
    if (!state?.project) return;
    renderCanvas(state, elements);
    const graph = currentGraph(state);
    const crumbs = [state.project.graphs.find((item) => item.id === state.project.project.mainGraphId)];
    if (graph?.kind === "subflow") crumbs.push(graph);
    elements.breadcrumbs.innerHTML = crumbs.filter(Boolean).map((crumb) =>
      `<button data-graph-id="${escapeAttribute(crumb.id)}">${escapeHtml(crumb.name)}</button>`).join("<span>›</span>");
    const selected = new Set(state.project.displayPreferences?.fields || []);
    elements["field-display-menu"].innerHTML = FIELD_OPTIONS.map(([key, label]) =>
      `<label><input type="checkbox" value="${escapeAttribute(key)}" ${selected.has(key) ? "checked" : ""}>${escapeHtml(label)}</label>`).join("");
  }

  function addNode(type) {
    const state = store.getState();
    store.transact("新增工序", (draft) => model.addNode(draft, state.currentGraphId, {
      type, position: { x: 140 + currentNodes(state).length * 30, y: 120 + currentNodes(state).length * 20 }
    }));
  }

  function bind() {
    interactions.bind();
    doc?.querySelectorAll?.("[data-add-node]").forEach((button) =>
      on(button, "click", () => addNode(button.dataset.addNode)));
    doc?.querySelectorAll?.("[data-edge-type]").forEach((button) =>
      on(button, "click", () => store.updateEphemeral({ edgeType: button.dataset.edgeType })));
    on(elements.breadcrumbs, "click", (event) => {
      const id = event.target.closest("[data-graph-id]")?.dataset.graphId;
      if (id) store.updateEphemeral({ currentGraphId: id, selectedNodeIds: new Set(), selectedEdgeId: null });
    });
    on(elements["field-display-button"], "click", () =>
      elements["field-display-menu"].hidden = !elements["field-display-menu"].hidden);
    on(elements["field-display-menu"], "change", () => {
      const fields = [...elements["field-display-menu"].querySelectorAll("input:checked")].map((input) => input.value);
      store.transact("顯示欄位", (draft) => { draft.displayPreferences.fields = fields; });
    });
    on(elements["auto-layout-button"], "click", () => {
      const state = store.getState();
      store.transact("自動排列", (draft) => {
        currentNodes(state).forEach((node, index) => {
          const target = draft.nodes.find((item) => item.id === node.id);
          target.position = { x: 100 + (index % 4) * 300, y: 100 + Math.floor(index / 4) * 210 };
        });
      });
    });
    on(elements["fit-view-button"], "click", () =>
      store.updateEphemeral({ viewport: { x: 40, y: 30, zoom: 1 } }));
  }

  return {
    bind, render,
    destroy() { controller.abort(); interactions.destroy(); }
  };
}
