import { selectedEdge, selectedNode } from "../../editor/selectors.js";
import { edgeInspectorTemplate, nodeInspectorTemplate } from "./templates.js";

export function createInspectorFeature({
  store, elements = {}, model = {}, domain = {}, toast = () => {}, schedule = setTimeout, cancel = clearTimeout
} = {}) {
  const controller = new AbortController();
  let timer = null;

  function render(state = store?.getState?.()) {
    if (!state || !elements["inspector-content"]) return;
    const node = selectedNode(state);
    const edge = selectedEdge(state);
    elements["inspector-empty"].hidden = Boolean(node || edge);
    elements["inspector-content"].hidden = !node && !edge;
    elements["inspector-content"].innerHTML = node
      ? nodeInspectorTemplate(node, state.project)
      : edge ? edgeInspectorTemplate(edge) : "";
  }

  function rawValue(input) {
    if (input.type === "checkbox") return input.checked;
    if (input.multiple) return [...input.selectedOptions].map((option) => option.value);
    return input.type === "number" ? (input.value === "" ? null : Number(input.value)) : input.value;
  }

  function input(event) {
    const control = event.target;
    const state = store.getState();
    const node = selectedNode(state);
    const edge = selectedEdge(state);
    let changes;
    if (control.dataset.propertyId && node) {
      const definition = state.project.propertyDefinitions.find((item) => item.id === control.dataset.propertyId);
      const raw = rawValue(control);
      try {
        const value = domain.normalizePropertyValue(definition, raw);
        changes = { propertyValues: { ...node.propertyValues, [definition.id]: value } };
      } catch (error) {
        toast(`欄位值無效：${error.message}`, "error");
        return;
      }
    } else if (control.name && (node || edge)) {
      const path = control.name.replace(/^edge\./, "");
      changes = nestedChange(path, rawValue(control));
    } else return;
    cancel(timer);
    timer = schedule(() => store.transact("編輯屬性", (draft) =>
      node ? model.updateNode(draft, node.id, changes) : model.updateEdge(draft, edge.id, changes)), 300);
  }

  function action(event) {
    const button = event.target.closest("[data-inspector-action]");
    if (!button) return;
    const state = store.getState();
    const node = selectedNode(state);
    const edge = selectedEdge(state);
    const actionName = button.dataset.inspectorAction;
    if (actionName === "delete-node") {
      store.transact("刪除工序", (draft) => model.removeNodes(draft, [node.id]));
      store.updateEphemeral({ selectedNodeIds: new Set() });
    } else if (actionName === "delete-edge") {
      store.transact("刪除連線", (draft) => model.removeEdges(draft, [edge.id]));
      store.updateEphemeral({ selectedEdgeId: null });
    } else if (actionName === "add-material") {
      store.transact("新增物料", (draft) => model.updateNode(draft, node.id, {
        materials: [...node.materials, { name:"", partNo:"", type:"", usage:0, unit:"", supplier:"", lossRate:0, stock:0, safetyStock:0 }]
      }));
    } else if (actionName === "add-quality-control") {
      store.transact("新增品質管制", (draft) => model.updateNode(draft, node.id, {
        qualityControls: [...node.qualityControls, { id: crypto.randomUUID(), item:"", method:"", standard:"", sampleFrequency:"", sampleSize:0, defectRate:0, owner:"", action:"" }]
      }));
    } else if (actionName === "add-custom-field") {
      const key = globalThis.prompt?.("欄位代碼（英文字母開頭）");
      if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return toast("欄位代碼格式無效", "error");
      const name = globalThis.prompt?.("欄位名稱", key) || key;
      store.transact("新增自訂欄位", (draft) =>
        domain.addPropertyDefinition(draft, {
          id: `custom:${crypto.randomUUID()}`, key, name, type: "text", group: "custom"
        }));
    }
  }

  function bind() {
    elements["inspector-content"]?.addEventListener("change", input, { signal: controller.signal });
    elements["inspector-content"]?.addEventListener("input", input, { signal: controller.signal });
    elements["inspector-content"]?.addEventListener("click", action, { signal: controller.signal });
  }
  function destroy() { controller.abort(); cancel(timer); }
  return { bind, render, destroy };
}

function nestedChange(path, value) {
  const [root, ...rest] = path.split(".");
  if (!rest.length) return { [root]: value };
  const result = {};
  let cursor = result[root] = {};
  rest.forEach((key, index) => {
    if (index === rest.length - 1) cursor[key] = value;
    else cursor = cursor[key] = {};
  });
  return result;
}
