import { analyzeGraph } from "./core/analysis.js";
import * as geometry from "./core/geometry.js";
import * as model from "./core/model.js";
import { validateProject } from "./core/model.js";
import { addPropertyDefinition, normalizePropertyValue } from "./core/properties.js";
import * as storage from "./core/storage.js";
import { buildTableRows } from "./core/table.js";
import { createEditorStore } from "./editor/store.js";
import { createAnalysisFeature } from "./features/analysis/index.js";
import { createCanvasFeature } from "./features/canvas/index.js";
import { createInspectorFeature } from "./features/inspector/index.js";
import { createLibraryFeature } from "./features/library/index.js";
import { createTableFeature } from "./features/table/index.js";
import { cacheElements } from "./ui/dom.js";
import { createToast } from "./ui/toast.js";

document.addEventListener("DOMContentLoaded", initialize);

async function initialize() {
  const elements = cacheElements();
  const repository = {
    listProjects: storage.listProjects,
    getProject: storage.getProject,
    saveProject: storage.saveProject,
    deleteProject: storage.deleteProject
  };
  const store = createEditorStore({
    saveProject: repository.saveProject,
    validateProject
  });
  const toast = createToast(elements);
  const shared = { store, elements, repository, model, geometry, toast };
  const features = [
    createLibraryFeature(shared),
    createCanvasFeature(shared),
    createTableFeature({ ...shared, domain: { buildTableRows } }),
    createInspectorFeature({ ...shared, domain: { addPropertyDefinition, normalizePropertyValue } }),
    createAnalysisFeature({ ...shared, domain: { analyzeGraph } })
  ];

  function renderAll(state) {
    const editing = Boolean(state.project);
    elements["library-view"].hidden = editing;
    elements["editor-view"].hidden = !editing;
    if (editing) {
      elements["editor-project-name"].textContent = state.project.project.name;
      elements["save-status"].textContent =
        state.saveStatus === "error" ? "保存失敗" : state.dirty ? "保存中…" : "已保存";
      elements["undo-button"].disabled = state.history.length === 0;
      elements["redo-button"].disabled = state.future.length === 0;
      const canvasMode = state.viewMode === "canvas";
      elements["canvas-viewport"].hidden = !canvasMode;
      elements["table-view"].hidden = canvasMode;
      document.querySelector(".canvas-panel")?.classList.toggle("table-mode", !canvasMode);
    }
    for (const feature of features) feature.render(state);
  }

  for (const feature of features) feature.bind();
  const unsubscribe = store.subscribe(renderAll);
  window.addEventListener("beforeunload", (event) => {
    if (!store.getState().dirty) return;
    event.preventDefault();
    event.returnValue = "";
  });
  window.addEventListener("pagehide", () => {
    unsubscribe();
    for (const feature of features) feature.destroy();
  }, { once: true });

  renderAll(store.getState());
  await features[0].refresh();
}
