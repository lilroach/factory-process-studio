import { analyzeGraph } from "./core/analysis.js";
import { evaluateFields, isFieldVisible } from "./core/formula.js";
import * as geometry from "./core/geometry.js";
import * as model from "./core/model.js";
import { validateProject } from "./core/model.js";
import {
  addPropertyDefinition,
  convertPropertyType,
  deactivateProperty,
  normalizePropertyValue,
  previewPropertyTypeConversion,
  projectNodeFields,
  restoreProperty,
  updatePropertyDefinition
} from "./core/properties.js";
import * as storage from "./core/storage.js";
import { buildTableRows } from "./core/table.js";
import { createEditorStore } from "./editor/store.js";
import { createAnalysisFeature } from "./features/analysis/index.js";
import { createCanvasFeature } from "./features/canvas/index.js";
import { createInspectorFeature } from "./features/inspector/index.js";
import { createLibraryFeature } from "./features/library/index.js";
import { createPropertiesFeature } from "./features/properties/index.js";
import { createTableFeature } from "./features/table/index.js";
import { cacheElements } from "./ui/dom.js";
import { createToast } from "./ui/toast.js";

export async function initialize({
  documentRef = globalThis.document,
  windowRef = globalThis.window
} = {}) {
  if (!documentRef || !windowRef) throw new Error("Browser document and window are required");
  const elements = cacheElements(undefined, documentRef);
  const repository = {
    listProjects: storage.listProjects,
    getProject: storage.getProject,
    saveProject: storage.saveProject,
    deleteProject: storage.deleteProject,
    getAttachment: storage.getAttachment,
    saveAttachment: storage.saveAttachment,
    listAttachments: storage.listAttachments,
    replaceProjectBundle: storage.replaceProjectBundle,
    deleteUnreferencedAttachments: storage.deleteUnreferencedAttachments
  };
  const store = createEditorStore({
    saveProject: repository.saveProject,
    validateProject
  });
  const toast = createToast(elements);
  const shared = {
    store, elements, repository, model, geometry, toast,
    document: documentRef, window: windowRef
  };
  const libraryFeature = createLibraryFeature(shared);
  const canvasFeature = createCanvasFeature({
    ...shared, domain: { evaluateFields, isFieldVisible }
  });
  const tableFeature = createTableFeature({ ...shared, domain: { buildTableRows } });
  const inspectorFeature = createInspectorFeature({
    ...shared,
    domain: {
      addPropertyDefinition, evaluateFields, normalizePropertyValue, projectNodeFields
    }
  });
  const propertiesFeature = createPropertiesFeature({
    ...shared,
    domain: {
      addPropertyDefinition,
      convertPropertyType,
      deactivateProperty,
      previewPropertyTypeConversion,
      restoreProperty,
      updatePropertyDefinition
    }
  });
  const analysisFeature = createAnalysisFeature({
    ...shared, domain: { analyzeGraph, evaluateFields }
  });
  const features = [
    libraryFeature, canvasFeature, tableFeature, inspectorFeature, propertiesFeature, analysisFeature
  ];
  let lastRenderKey = "";
  let lastGraphId = null;
  let lastSaveStatus = null;

  function renderAll(state) {
    const graphChanged = Boolean(state.project) && state.currentGraphId !== lastGraphId;
    const saveFailed = state.saveStatus === "error" && lastSaveStatus !== "error";
    lastGraphId = state.currentGraphId;
    lastSaveStatus = state.saveStatus;
    const renderKey = [
      state.project?.project?.id || "",
      state.project?.project?.name || "",
      state.projects.map((item) => `${item.project.id}:${item.updatedAt}`).join(","),
      state.currentGraphId,
      [...state.selectedNodeIds].join(","),
      state.selectedEdgeId || "",
      state.edgeType,
      state.viewMode,
      [...state.expandedTableNodes].join(","),
      [...state.expandedDetails].map(([id, detail]) => `${id}:${detail}`).join(","),
      state.history.length,
      state.future.length,
      state.dirty,
      state.saveStatus,
      state.revision,
      state.saveSession
    ].join("|");
    if (renderKey === lastRenderKey) return;
    lastRenderKey = renderKey;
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
      documentRef.querySelector(".canvas-panel")?.classList.toggle("table-mode", !canvasMode);
    }
    for (const feature of features) feature.render(state);
    if (graphChanged) windowRef.queueMicrotask?.(() => canvasFeature.fitView());
    if (saveFailed) toast("自動保存失敗", "error");
  }

  for (const feature of features) feature.bind();
  const unsubscribe = store.subscribe(renderAll);
  windowRef.addEventListener("beforeunload", (event) => {
    if (!store.getState().dirty) return;
    event.preventDefault();
    event.returnValue = "";
  });
  windowRef.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    unsubscribe();
    for (const feature of features) feature.destroy();
  });

  renderAll(store.getState());
  await libraryFeature.refresh();
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => initialize());
}
