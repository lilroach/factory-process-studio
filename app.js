import { analyzeGraph } from "./core/analysis.js";
import { evaluateFields, isFieldVisible } from "./core/formula.js";
import {
  addEdge,
  addNode,
  createProject,
  createSubflow,
  deserializeProject,
  reconnectEdge,
  removeEdges,
  removeNodes,
  serializeProject,
  updateEdge,
  updateNode,
  validateProject
} from "./core/model.js";
import { deleteProject, getProject, listProjects, saveProject } from "./core/storage.js";
import { addPropertyDefinition, normalizePropertyValue } from "./core/properties.js";
import { buildTableRows } from "./core/table.js";
import { arrowHeadPoints, connectPortCenters, screenRectCenterToWorld } from "./core/geometry.js";

const FIELD_OPTIONS = [
  ["cycleTime", "週期時間"],
  ["changeoverTime", "換線時間"],
  ["waitTime", "等待時間"],
  ["wip", "在製品"],
  ["yieldRate", "良率"],
  ["effectiveCapacity", "有效產能"],
  ["machine", "機台"],
  ["labor", "人力"],
  ["quality", "品質"],
  ["materials", "物料耗材"]
];

const NODE_LABELS = {
  process: ["P", "工序"],
  inspection: ["Q", "品質檢驗"],
  inventory: ["I", "庫存"],
  supplier: ["S", "供應來源"],
  customer: ["C", "客戶需求"]
};

const state = {
  projects: [],
  project: null,
  currentGraphId: null,
  selectedNodeIds: new Set(),
  selectedEdgeId: null,
  edgeType: "sequence",
  viewport: { x: 40, y: 30, zoom: 1 },
  history: [],
  future: [],
  dirty: false,
  autosaveTimer: null,
  drag: null,
  pan: null,
  connection: null,
  pendingEdge: null,
  selection: null,
  clipboard: [],
  viewMode: "canvas",
  expandedTableNodes: new Set(),
  expandedDetails: new Map()
};

const elements = {};

document.addEventListener("DOMContentLoaded", initialize);

async function initialize() {
  cacheElements();
  bindLibraryEvents();
  bindEditorEvents();
  await refreshLibrary();
}

function cacheElements() {
  for (const id of [
    "library-view",
    "editor-view",
    "project-grid",
    "empty-library",
    "project-search",
    "new-project-button",
    "project-dialog",
    "project-form",
    "import-button",
    "import-input",
    "back-library-button",
    "editor-project-name",
    "save-status",
    "breadcrumbs",
    "undo-button",
    "redo-button",
    "field-display-button",
    "field-display-menu",
    "export-button",
    "analyze-button",
    "graph-title",
    "canvas-viewport",
    "table-view",
    "process-table-body",
    "canvas-world",
    "node-layer",
    "edge-paths",
    "edge-overlay-layer",
    "edge-arrowheads",
    "draft-edge",
    "selection-box",
    "zoom-label",
    "minimap",
    "inspector-empty",
    "inspector-content",
    "metric-strip",
    "warning-summary",
    "warning-list",
    "time-bar",
    "time-legend",
    "dock-toggle",
    "analysis-detail",
    "auto-layout-button",
    "fit-view-button",
    "project-settings-button",
    "edge-dialog",
    "edge-form",
    "edge-dialog-title",
    "edge-fields",
    "toast-region"
  ]) {
    elements[id] = document.getElementById(id);
  }
}

function bindLibraryEvents() {
  elements["new-project-button"].addEventListener("click", () => {
    elements["project-form"].reset();
    elements["project-dialog"].showModal();
  });
  elements["project-form"].addEventListener("submit", handleCreateProject);
  elements["import-button"].addEventListener("click", () => elements["import-input"].click());
  elements["import-input"].addEventListener("change", importProjectFile);
  elements["project-search"].addEventListener("input", renderLibrary);
  elements["project-grid"].addEventListener("click", handleProjectCardAction);
}

function bindEditorEvents() {
  elements["back-library-button"].addEventListener("click", leaveEditor);
  elements["undo-button"].addEventListener("click", undo);
  elements["redo-button"].addEventListener("click", redo);
  elements["field-display-button"].addEventListener("click", () => {
    elements["field-display-menu"].hidden = !elements["field-display-menu"].hidden;
  });
  elements["field-display-menu"].addEventListener("change", handleDisplayFieldChange);
  elements["export-button"].addEventListener("click", exportCurrentProject);
  elements["analyze-button"].addEventListener("click", () => {
    renderAnalysis();
    toast("分析結果已更新");
  });
  document.querySelectorAll("[data-add-node]").forEach((button) => {
    button.addEventListener("click", () => createCanvasNode(button.dataset.addNode));
  });
  document.querySelectorAll("[data-edge-type]").forEach((button) => {
    button.addEventListener("click", () => {
      state.edgeType = button.dataset.edgeType;
      document.querySelectorAll("[data-edge-type]").forEach((item) => item.classList.toggle("active", item === button));
    });
  });
  document.querySelectorAll("[data-view-mode]").forEach((button) => {
    button.addEventListener("click", () => setViewMode(button.dataset.viewMode));
  });
  elements["process-table-body"].addEventListener("click", handleTableClick);
  elements["auto-layout-button"].addEventListener("click", autoLayout);
  elements["fit-view-button"].addEventListener("click", fitView);
  elements["project-settings-button"].addEventListener("click", editProjectParameters);
  elements["canvas-viewport"].addEventListener("wheel", handleZoom, { passive: false });
  elements["canvas-viewport"].addEventListener("pointerdown", startCanvasPointer);
  elements["node-layer"].addEventListener("pointerdown", startNodePointer);
  elements["node-layer"].addEventListener("click", handleNodeLayerClick);
  elements["edge-paths"].addEventListener("click", handleEdgeClick);
  elements["edge-overlay-layer"].addEventListener("pointerdown", startEdgeHandlePointer);
  elements["inspector-content"].addEventListener("input", handleInspectorInput);
  elements["inspector-content"].addEventListener("change", handleInspectorInput);
  elements["inspector-content"].addEventListener("click", handleInspectorAction);
  elements["breadcrumbs"].addEventListener("click", handleBreadcrumbClick);
  elements["dock-toggle"].addEventListener("click", () => {
    elements["analysis-detail"].hidden = !elements["analysis-detail"].hidden;
    elements["dock-toggle"].textContent = elements["analysis-detail"].hidden ? "分析摘要⌃" : "收合分析⌄";
  });
  elements["edge-form"].addEventListener("submit", finishEdgeDialog);
  window.addEventListener("keydown", handleKeyboard);
  window.addEventListener("beforeunload", (event) => {
    if (!state.dirty) return;
    event.preventDefault();
    event.returnValue = "";
  });
  document.addEventListener("pointermove", handleGlobalPointerMove);
  document.addEventListener("pointerup", handleGlobalPointerUp);
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".popover-anchor")) elements["field-display-menu"].hidden = true;
  });
}

async function refreshLibrary() {
  try {
    state.projects = (await listProjects()).sort(
      (a, b) => new Date(b.project.lastOpenedAt || b.updatedAt) - new Date(a.project.lastOpenedAt || a.updatedAt)
    );
  } catch (error) {
    toast(`無法開啟本機專案庫：${error.message}`, "error");
    state.projects = [];
  }
  renderLibrary();
}

function renderLibrary() {
  const query = elements["project-search"].value.trim().toLowerCase();
  const projects = state.projects.filter((project) =>
    [project.project.name, project.project.product, project.project.version].join(" ").toLowerCase().includes(query)
  );
  elements["empty-library"].hidden = state.projects.length > 0;
  elements["project-grid"].innerHTML = projects
    .map((project) => {
      const nodeCount = project.nodes.length;
      const updated = new Date(project.updatedAt).toLocaleString("zh-TW", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      });
      return `
        <article class="project-card" data-project-id="${escapeAttribute(project.project.id)}">
          <div class="project-card-header">
            <span class="eyebrow">VSM / ${escapeHtml(project.project.version || "1.0")}</span>
            <button class="card-menu" data-action="menu" title="更多操作">•••</button>
          </div>
          <h3>${escapeHtml(project.project.name)}</h3>
          <p>${escapeHtml(project.project.product || "未設定產品或料號")}</p>
          <div class="project-meta">
            <span>${nodeCount} 個工序</span>
            <span>${project.graphs.length - 1} 個子流程</span>
            <span>${updated}</span>
          </div>
        </article>
      `;
    })
    .join("");
}

async function handleCreateProject(event) {
  event.preventDefault();
  const submitter = event.submitter;
  if (submitter?.value === "cancel") return elements["project-dialog"].close();
  const formData = new FormData(event.currentTarget);
  const project = createProject({
    name: formData.get("name"),
    product: formData.get("product"),
    version: formData.get("version")
  });
  await saveProject(project);
  elements["project-dialog"].close();
  await refreshLibrary();
  await openProject(project.project.id);
}

async function handleProjectCardAction(event) {
  const card = event.target.closest(".project-card");
  if (!card) return;
  const projectId = card.dataset.projectId;
  if (event.target.closest("[data-action='menu']")) {
    event.stopPropagation();
    await showProjectActions(projectId);
    return;
  }
  await openProject(projectId);
}

async function showProjectActions(projectId) {
  const project = state.projects.find((item) => item.project.id === projectId);
  const action = prompt("輸入操作：rename（重新命名）、duplicate（複製）、delete（刪除）", "rename");
  if (!action) return;
  if (action.toLowerCase() === "rename") {
    const name = prompt("新的專案名稱", project.project.name);
    if (!name?.trim()) return;
    project.project.name = name.trim();
    project.updatedAt = new Date().toISOString();
    await saveProject(project);
  } else if (action.toLowerCase() === "duplicate") {
    const copy = structuredClone(project);
    copy.project.id = crypto.randomUUID();
    copy.project.name = `${project.project.name} - 複本`;
    copy.createdAt = copy.updatedAt = new Date().toISOString();
    await saveProject(copy);
  } else if (action.toLowerCase() === "delete") {
    if (!confirm(`確定刪除「${project.project.name}」？此操作無法復原。`)) return;
    await deleteProject(projectId);
  } else {
    toast("不支援的操作", "error");
  }
  await refreshLibrary();
}

async function openProject(projectId) {
  const storedProject = await getProject(projectId);
  if (!storedProject) return toast("找不到專案", "error");
  const project = deserializeProject(JSON.stringify(storedProject));
  project.project.lastOpenedAt = new Date().toISOString();
  state.project = project;
  state.currentGraphId = project.project.mainGraphId;
  state.selectedNodeIds.clear();
  state.selectedEdgeId = null;
  state.history = [];
  state.future = [];
  state.viewport = { x: 40, y: 30, zoom: 1 };
  state.viewMode = "canvas";
  state.expandedTableNodes = new Set();
  state.expandedDetails = new Map();
  state.dirty = false;
  await saveProject(project);
  elements["library-view"].hidden = true;
  elements["editor-view"].hidden = false;
  renderEditor();
  fitView();
}

async function leaveEditor() {
  if (state.project && state.dirty) await persistNow();
  state.project = null;
  elements["editor-view"].hidden = true;
  elements["library-view"].hidden = false;
  await refreshLibrary();
}

function renderEditor() {
  if (!state.project) return;
  elements["editor-project-name"].textContent = state.project.project.name;
  const graph = currentGraph();
  elements["graph-title"].textContent = graph?.name || "流程";
  renderBreadcrumbs();
  renderFieldMenu();
  renderCanvas();
  renderTable();
  renderInspector();
  renderAnalysis();
  updateHistoryButtons();
  setViewMode(state.viewMode);
}

function renderBreadcrumbs() {
  const crumbs = [];
  let graph = currentGraph();
  while (graph) {
    const parentNode = graph.parentNodeId
      ? state.project.nodes.find((node) => node.id === graph.parentNodeId)
      : null;
    crumbs.unshift({ id: graph.id, name: graph.kind === "main" ? "主流程" : parentNode?.name || graph.name });
    if (!parentNode) break;
    graph = state.project.graphs.find((item) => item.id === parentNode.graphId);
  }
  elements["breadcrumbs"].innerHTML = crumbs
    .map(
      (crumb, index) =>
        `${index ? '<span class="breadcrumb-separator">/</span>' : ""}<button class="breadcrumb ${
          index === crumbs.length - 1 ? "current" : ""
        }" data-graph-id="${escapeAttribute(crumb.id)}">${escapeHtml(crumb.name)}</button>`
    )
    .join("");
}

function renderFieldMenu() {
  const selected = new Set(state.project.displayPreferences.fields || []);
  const custom = customDefinitions(state.project).map((field) => [`custom:${field.key}`, field.label || field.key]);
  elements["field-display-menu"].innerHTML = [...FIELD_OPTIONS, ...custom]
    .map(
      ([key, label]) =>
        `<label><input type="checkbox" value="${escapeAttribute(key)}" ${selected.has(key) ? "checked" : ""}>${escapeHtml(
          label
        )}</label>`
    )
    .join("");
}

function handleDisplayFieldChange() {
  const fields = [...elements["field-display-menu"].querySelectorAll("input:checked")].map((input) => input.value);
  commitProject((project) => {
    project.displayPreferences.fields = fields;
    return project;
  });
}

function renderCanvas() {
  const nodes = currentNodes();
  const selectedFields = new Set(state.project.displayPreferences.fields || []);
  elements["node-layer"].innerHTML = nodes.map((node) => renderNodeCard(node, selectedFields)).join("");
  elements["edge-paths"].innerHTML = currentEdges().map(renderEdge).join("");
  elements["edge-arrowheads"].innerHTML = currentEdges().map(renderEdgeArrow).join("");
  applyViewport();
  drawMinimap();
}

function setViewMode(mode) {
  state.viewMode = mode;
  const canvasMode = mode === "canvas";
  elements["canvas-viewport"].hidden = !canvasMode;
  elements["table-view"].hidden = canvasMode;
  document.querySelector(".canvas-panel").classList.toggle("table-mode", !canvasMode);
  document.querySelector(".canvas-mode").hidden = !canvasMode;
  elements["auto-layout-button"].hidden = !canvasMode;
  elements["fit-view-button"].hidden = !canvasMode;
  document.querySelectorAll("[data-view-mode]").forEach((button) => {
    button.classList.toggle("active", button.dataset.viewMode === mode);
  });
  if (canvasMode) {
    renderCanvas();
    applyViewport();
  } else {
    renderTable();
  }
}

function renderTable() {
  if (!state.project || !elements["process-table-body"]) return;
  const rows = buildTableRows(state.project);
  const visibleRows = rows.filter((row) => isTableRowVisible(row, rows));
  elements["process-table-body"].innerHTML = visibleRows
    .map((row) => {
      const node = row.node;
      const hasChildren = Boolean(node.subflowId);
      const expanded = state.expandedTableNodes.has(node.id);
      const detail = state.expandedDetails.get(node.id);
      return `${tableProcessRow(row, hasChildren, expanded, detail)}${detail ? tableDetailRow(node, detail) : ""}`;
    })
    .join("");
}

function tableProcessRow(row, hasChildren, expanded, detail) {
  const node = row.node;
  const [mark] = NODE_LABELS[node.type] || NODE_LABELS.process;
  const labor = `${formatNumber(node.labor.actual)} / ${formatNumber(node.labor.required)}`;
  const qualityCount = node.qualityControls?.length || 0;
  const materialCount = node.materials?.length || 0;
  return `
    <tr class="process-row ${state.selectedNodeIds.has(node.id) ? "selected" : ""}" data-table-node-id="${escapeAttribute(node.id)}">
      <td>
        <div class="process-tree-cell" style="padding-left:${row.depth * 26}px">
          ${
            hasChildren
              ? `<button class="tree-toggle" data-table-action="toggle-children" title="${expanded ? "收合" : "展開"}">${
                  expanded ? "▼" : "▶"
                }</button>`
              : '<span class="tree-toggle placeholder">•</span>'
          }
          <span class="tree-node-icon">${mark}</span>
          <span class="tree-name">${escapeHtml(node.name)}</span>
          ${row.depth ? `<span class="tree-path">L${row.depth + 1}</span>` : ""}
        </div>
      </td>
      <td>${escapeHtml(node.code || "—")}</td>
      <td>${escapeHtml(node.department || "—")}</td>
      <td>${formatNumber(node.vsm.cycleTime)} 分</td>
      <td>${formatNumber(node.vsm.effectiveCapacity)} 件</td>
      <td>${labor}</td>
      <td>${formatNumber(node.vsm.yieldRate)}%</td>
      <td>
        <button class="detail-toggle ${detail === "quality" ? "active" : ""}" data-table-action="toggle-quality" ${
          qualityCount ? "" : "disabled"
        }>${qualityCount} 項 ${detail === "quality" ? "⌃" : "⌄"}</button>
      </td>
      <td>
        <button class="detail-toggle ${detail === "materials" ? "active" : ""}" data-table-action="toggle-materials" ${
          materialCount ? "" : "disabled"
        }>${materialCount} 項 ${detail === "materials" ? "⌃" : "⌄"}</button>
      </td>
      <td><span class="table-status ${escapeAttribute(node.status)}">${escapeHtml(statusLabel(node.status))}</span></td>
    </tr>
  `;
}

function tableDetailRow(node, detail) {
  const cards =
    detail === "quality"
      ? (node.qualityControls || []).map(
          (control, index) => `
            <article class="detail-card">
              <strong>${index + 1}. ${escapeHtml(control.item || "未命名管制項目")}</strong>
              <dl>
                <dt>檢驗方法</dt><dd>${escapeHtml(control.method || "—")}</dd>
                <dt>品質標準</dt><dd>${escapeHtml(control.standard || "—")}</dd>
                <dt>抽樣頻率</dt><dd>${escapeHtml(control.sampleFrequency || "—")}</dd>
                <dt>抽樣數量</dt><dd>${formatNumber(control.sampleSize)}</dd>
                <dt>缺陷率</dt><dd>${formatNumber(control.defectRate)}%</dd>
                <dt>責任人</dt><dd>${escapeHtml(control.owner || "—")}</dd>
                <dt>異常處理</dt><dd>${escapeHtml(control.action || "—")}</dd>
              </dl>
            </article>`
        )
      : (node.materials || []).map(
          (material, index) => `
            <article class="detail-card">
              <strong>${index + 1}. ${escapeHtml(material.name || "未命名物料")}</strong>
              <dl>
                <dt>料號</dt><dd>${escapeHtml(material.partNo || "—")}</dd>
                <dt>類型</dt><dd>${escapeHtml(material.type || "—")}</dd>
                <dt>單位用量</dt><dd>${formatNumber(material.usage)} ${escapeHtml(material.unit || "")}</dd>
                <dt>損耗率</dt><dd>${formatNumber(material.lossRate)}%</dd>
                <dt>現有庫存</dt><dd>${formatNumber(material.stock)}</dd>
                <dt>安全庫存</dt><dd>${formatNumber(material.safetyStock)}</dd>
                <dt>供應來源</dt><dd>${escapeHtml(material.supplier || "—")}</dd>
              </dl>
            </article>`
        );
  return `
    <tr class="detail-row">
      <td colspan="10">
        <div class="row-detail-panel">
          <div class="row-detail-heading">
            <strong>${detail === "quality" ? "品質管制明細" : "原物料與耗材明細"}</strong>
            <span class="table-value-muted">${cards.length} 項</span>
          </div>
          <div class="detail-grid">${cards.join("")}</div>
        </div>
      </td>
    </tr>
  `;
}

function isTableRowVisible(row, rows) {
  let parentId = row.parentNodeId;
  while (parentId) {
    if (!state.expandedTableNodes.has(parentId)) return false;
    parentId = rows.find((candidate) => candidate.node.id === parentId)?.parentNodeId || null;
  }
  return true;
}

function handleTableClick(event) {
  const row = event.target.closest("[data-table-node-id]");
  if (!row) return;
  const nodeId = row.dataset.tableNodeId;
  const action = event.target.closest("[data-table-action]")?.dataset.tableAction;
  if (action === "toggle-children") {
    if (state.expandedTableNodes.has(nodeId)) state.expandedTableNodes.delete(nodeId);
    else state.expandedTableNodes.add(nodeId);
    renderTable();
    return;
  }
  if (action === "toggle-quality" || action === "toggle-materials") {
    if (event.target.disabled) return;
    const detail = action === "toggle-quality" ? "quality" : "materials";
    state.expandedDetails.set(nodeId, state.expandedDetails.get(nodeId) === detail ? null : detail);
    renderTable();
    return;
  }
  state.selectedNodeIds = new Set([nodeId]);
  state.selectedEdgeId = null;
  renderTable();
  renderInspector();
}

function renderNodeCard(node, selectedFields) {
  const [mark, typeLabel] = NODE_LABELS[node.type] || NODE_LABELS.process;
  const fields = flattenNodeFields(node);
  const definitions = customDefinitions(state.project);
  const computed = evaluateFields(fields, definitions, state.project.projectParameters);
  const metrics = [];
  const add = (key, label, value) => {
    if (selectedFields.has(key)) metrics.push([label, value]);
  };
  add("cycleTime", "週期時間", `${formatNumber(node.vsm.cycleTime)} 分`);
  add("changeoverTime", "換線時間", `${formatNumber(node.vsm.changeoverTime)} 分`);
  add("waitTime", "等待時間", `${formatNumber(node.vsm.waitTime)} 分`);
  add("wip", "在製品", `${formatNumber(node.vsm.wip)} 件`);
  add("yieldRate", "良率", `${formatNumber(node.vsm.yieldRate)}%`);
  add("effectiveCapacity", "有效產能", `${formatNumber(node.vsm.effectiveCapacity)} 件`);
  add("machine", "機台", node.machine.name || "未設定");
  add("labor", "人力", `${formatNumber(node.labor.actual)} / ${formatNumber(node.labor.required)}`);
  add("quality", "品質管制", `${node.qualityControls?.length || 0} 項`);
  add("materials", "物料", `${node.materials.length} 項`);
  for (const definition of definitions) {
    if (!selectedFields.has(`custom:${definition.key}`)) continue;
    if (!isFieldVisible(definition, computed.values, state.project.projectParameters)) continue;
    metrics.push([definition.label || definition.key, computed.errors[definition.key] || displayValue(computed.values[definition.key])]);
  }
  if (!metrics.length) metrics.push(["狀態", node.status === "active" ? "運行中" : "暫停"]);
  return `
    <article class="node-card ${escapeAttribute(node.type)} ${state.selectedNodeIds.has(node.id) ? "selected" : ""}"
      data-node-id="${escapeAttribute(node.id)}" style="left:${node.position.x}px;top:${node.position.y}px">
      <span class="port input" data-port="input" title="輸入"></span>
      <header class="node-header">
        <span class="node-type-mark">${mark}</span>
        <span class="node-title">
          <strong>${escapeHtml(node.name)}</strong>
          <span>${escapeHtml(node.code || typeLabel)}${node.department ? ` / ${escapeHtml(node.department)}` : ""}</span>
        </span>
        <span class="node-status ${escapeAttribute(node.status)}"></span>
      </header>
      <div class="node-body">
        ${metrics
          .slice(0, 8)
          .map(
            ([label, value]) =>
              `<div class="node-metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong></div>`
          )
          .join("")}
      </div>
      <button class="node-subflow" data-action="${node.subflowId ? "open-subflow" : "create-subflow"}">
        ${node.subflowId ? "進入子流程 →" : "＋ 建立子流程"}
      </button>
      <span class="port output" data-port="output" title="輸出"></span>
    </article>
  `;
}

function renderEdge(edge) {
  const source = state.project.nodes.find((node) => node.id === edge.source);
  const target = state.project.nodes.find((node) => node.id === edge.target);
  if (!source || !target) return "";
  const sourcePort = getPortCenter(source.id, "output") || fallbackPortCenter(source, "output");
  const targetPort = getPortCenter(target.id, "input") || fallbackPortCenter(target, "input");
  const { start, end } = connectPortCenters(sourcePort, targetPort);
  const path = edgePath(start, end, edge.type === "rework");
  const midpoint = pathMidpoint(start, end);
  const label = edgeDisplayLabel(edge);
  return `
    <path class="flow-edge ${edge.type === "rework" ? "rework" : ""} ${
      state.selectedEdgeId === edge.id ? "selected" : ""
    }" data-edge-id="${escapeAttribute(edge.id)}" d="${path}"></path>
    <text class="edge-label" x="${midpoint.x}" y="${midpoint.y - 7}">${escapeHtml(label)}</text>
  `;
}

function renderEdgeArrow(edge) {
  const source = state.project.nodes.find((node) => node.id === edge.source);
  const target = state.project.nodes.find((node) => node.id === edge.target);
  if (!source || !target) return "";
  const sourcePort = getPortCenter(source.id, "output") || fallbackPortCenter(source, "output");
  const targetPort = getPortCenter(target.id, "input") || fallbackPortCenter(target, "input");
  const { start, end } = connectPortCenters(sourcePort, targetPort);
  const arrow = `<polygon class="edge-arrowhead ${edge.type === "rework" ? "rework" : ""} ${
    state.selectedEdgeId === edge.id ? "selected" : ""
  }" points="${arrowHeadPoints(start, end)}"></polygon>`;
  if (state.selectedEdgeId !== edge.id) return arrow;
  return `${arrow}
    <circle class="edge-handle source" data-edge-id="${escapeAttribute(edge.id)}" data-edge-endpoint="source"
      cx="${start.x}" cy="${start.y}" r="10"></circle>
    <circle class="edge-handle target" data-edge-id="${escapeAttribute(edge.id)}" data-edge-endpoint="target"
      cx="${end.x}" cy="${end.y}" r="10"></circle>`;
}

function startNodePointer(event) {
  const card = event.target.closest(".node-card");
  if (!card) return;
  const nodeId = card.dataset.nodeId;
  if (event.target.matches(".port.output")) {
    event.preventDefault();
    const node = state.project.nodes.find((item) => item.id === nodeId);
    const center = getPortCenter(nodeId, "output") || fallbackPortCenter(node, "output");
    state.connection = { mode: "create", source: nodeId, fixed: center };
    elements["canvas-viewport"].classList.add("connecting");
    return;
  }
  if (!event.target.closest(".node-header")) return;
  event.preventDefault();
  if (!event.shiftKey && !state.selectedNodeIds.has(nodeId)) state.selectedNodeIds.clear();
  state.selectedNodeIds.add(nodeId);
  state.selectedEdgeId = null;
  const point = screenToWorld(event.clientX, event.clientY);
  const origins = [...state.selectedNodeIds].map((id) => {
    const node = state.project.nodes.find((item) => item.id === id);
    return { id, x: node.position.x, y: node.position.y };
  });
  state.drag = { start: point, origins, changed: false };
  renderCanvas();
  renderInspector();
}

function startEdgeHandlePointer(event) {
  const handle = event.target.closest(".edge-handle");
  if (!handle || event.button !== 0) return;
  const edge = state.project.edges.find((item) => item.id === handle.dataset.edgeId);
  if (!edge) return;
  event.preventDefault();
  event.stopPropagation();
  const endpoint = handle.dataset.edgeEndpoint;
  const fixedNodeId = endpoint === "source" ? edge.target : edge.source;
  const fixedPortType = endpoint === "source" ? "input" : "output";
  const fixedNode = state.project.nodes.find((node) => node.id === fixedNodeId);
  const fixed = getPortCenter(fixedNodeId, fixedPortType) || fallbackPortCenter(fixedNode, fixedPortType);
  state.connection = {
    mode: endpoint === "source" ? "reconnect-source" : "reconnect-target",
    edgeId: edge.id,
    endpoint,
    fixed
  };
  elements["canvas-viewport"].classList.add("connecting");
}

function handleNodeLayerClick(event) {
  const card = event.target.closest(".node-card");
  if (!card) return;
  const nodeId = card.dataset.nodeId;
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (action === "create-subflow") {
    recordHistory();
    try {
      state.project = createSubflow(state.project, nodeId);
      markChanged();
      renderEditor();
    } catch (error) {
      toast(error.message, "error");
    }
    return;
  }
  if (action === "open-subflow") {
    const node = state.project.nodes.find((item) => item.id === nodeId);
    state.currentGraphId = node.subflowId;
    state.selectedNodeIds.clear();
    state.selectedEdgeId = null;
    state.viewport = { x: 40, y: 30, zoom: 1 };
    renderEditor();
    fitView();
    return;
  }
  if (event.target.matches(".port.input") && state.connection) {
    beginEdgeCreation(state.connection.source, nodeId);
    return;
  }
  if (!event.target.matches(".port")) {
    if (!event.shiftKey) state.selectedNodeIds.clear();
    state.selectedNodeIds.add(nodeId);
    state.selectedEdgeId = null;
    renderCanvas();
    renderInspector();
  }
}

function handleEdgeClick(event) {
  const path = event.target.closest("[data-edge-id]");
  if (!path) return;
  event.stopPropagation();
  state.selectedNodeIds.clear();
  state.selectedEdgeId = path.dataset.edgeId;
  renderCanvas();
  renderInspector();
}

function startCanvasPointer(event) {
  if (event.target.closest(".node-card") || event.target.closest("[data-edge-id]")) return;
  elements["canvas-viewport"].focus();
  state.selectedNodeIds.clear();
  state.selectedEdgeId = null;
  renderCanvas();
  renderInspector();
  const start = { x: event.clientX, y: event.clientY };
  if (event.shiftKey) {
    state.selection = { start, current: start };
    elements["selection-box"].hidden = false;
    return;
  }
  state.pan = { start, origin: { ...state.viewport } };
  elements["canvas-viewport"].classList.add("panning");
}

function handleGlobalPointerMove(event) {
  if (state.drag) {
    const point = screenToWorld(event.clientX, event.clientY);
    const dx = point.x - state.drag.start.x;
    const dy = point.y - state.drag.start.y;
    for (const origin of state.drag.origins) {
      const card = findNodeCard(origin.id);
      if (!card) continue;
      card.style.left = `${Math.round(origin.x + dx)}px`;
      card.style.top = `${Math.round(origin.y + dy)}px`;
    }
    state.drag.changed = Math.abs(dx) > 1 || Math.abs(dy) > 1;
    redrawEdgesFromDom();
    return;
  }
  if (state.pan) {
    state.viewport.x = state.pan.origin.x + event.clientX - state.pan.start.x;
    state.viewport.y = state.pan.origin.y + event.clientY - state.pan.start.y;
    applyViewport();
    return;
  }
  if (state.connection) {
    const pointer = screenToWorld(event.clientX, event.clientY);
    const edge = state.connection.edgeId
      ? state.project.edges.find((item) => item.id === state.connection.edgeId)
      : null;
    const path =
      state.connection.mode === "reconnect-source"
        ? edgePath(pointer, state.connection.fixed, edge?.type === "rework")
        : edgePath(state.connection.fixed, pointer, edge?.type === "rework");
    elements["draft-edge"].setAttribute("d", path);
    elements["draft-edge"].hidden = false;
    return;
  }
  if (state.selection) {
    state.selection.current = { x: event.clientX, y: event.clientY };
    drawSelectionBox();
  }
}

function handleGlobalPointerUp(event) {
  if (state.drag) {
    if (state.drag.changed) {
      recordHistory();
      const updates = new Map();
      for (const origin of state.drag.origins) {
        const card = findNodeCard(origin.id);
        updates.set(origin.id, { x: parseFloat(card.style.left), y: parseFloat(card.style.top) });
      }
      for (const [id, position] of updates) state.project = updateNode(state.project, id, { position });
      markChanged();
      renderCanvas();
    }
    state.drag = null;
  }
  if (state.pan) {
    state.pan = null;
    elements["canvas-viewport"].classList.remove("panning");
  }
  if (state.connection) {
    completeConnection(event);
  }
  if (state.selection) {
    completeSelection();
    state.selection = null;
    elements["selection-box"].hidden = true;
  }
}

function completeConnection(event) {
  const connection = state.connection;
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  const targetCard = hit?.closest(".node-card");
  const expectedPort =
    connection.mode === "reconnect-source" ? hit?.closest(".port.output") : hit?.closest(".port.input");
  cancelConnection();
  if (!targetCard || !expectedPort) {
    renderCanvas();
    return;
  }
  const nodeId = targetCard.dataset.nodeId;
  if (connection.mode === "create") {
    beginEdgeCreation(connection.source, nodeId);
    return;
  }
  try {
    const nextProject = reconnectEdge(state.project, connection.edgeId, connection.endpoint, nodeId);
    recordHistory();
    state.project = nextProject;
    markChanged();
    renderEditor();
  } catch (error) {
    toast(error.message, "error");
    renderCanvas();
  }
}

function cancelConnection() {
  state.connection = null;
  elements["draft-edge"].hidden = true;
  elements["canvas-viewport"].classList.remove("connecting");
}

function beginEdgeCreation(source, target) {
  if (!source || !target || source === target) {
    return;
  }
  state.pendingEdge = { source, target, type: state.edgeType };
  if (["condition", "rework"].includes(state.edgeType)) {
    elements["edge-dialog-title"].textContent = state.edgeType === "rework" ? "受控返工設定" : "條件分支設定";
    elements["edge-fields"].innerHTML =
      state.edgeType === "rework"
        ? `
          <label>返工原因<input name="reason" required placeholder="例如：尺寸超差"></label>
          <label>觸發條件<input name="condition" required placeholder="例如：defectRate > 2"></label>
          <label>最大返工次數<input name="maxAttempts" type="number" min="1" value="1" required></label>
        `
        : `
          <label>條件名稱<input name="label" required placeholder="例如：抽驗不合格"></label>
          <label>條件公式<input name="condition" placeholder="例如：defectRate > 2"></label>
          <label>預估通過比例（%）<input name="probability" type="number" min="0" max="100" value="50"></label>
          <label><input name="isDefault" type="checkbox" style="width:auto"> 設為預設路徑</label>
        `;
    elements["edge-form"].reset();
    elements["edge-dialog"].showModal();
  } else {
    createPendingEdge({});
  }
}

function finishEdgeDialog(event) {
  event.preventDefault();
  if (event.submitter?.value === "cancel") {
    state.pendingEdge = null;
    elements["edge-dialog"].close();
    return;
  }
  const data = Object.fromEntries(new FormData(event.currentTarget));
  if (state.pendingEdge.type === "rework") {
    createPendingEdge({
      rework: {
        reason: data.reason,
        condition: data.condition,
        maxAttempts: Number(data.maxAttempts)
      }
    });
  } else {
    createPendingEdge({
      label: data.label,
      condition: data.condition,
      probability: Number(data.probability),
      isDefault: Boolean(data.isDefault)
    });
  }
  elements["edge-dialog"].close();
}

function createPendingEdge(extra) {
  try {
    recordHistory();
    state.project = addEdge(state.project, state.currentGraphId, { ...state.pendingEdge, ...extra });
    state.pendingEdge = null;
    markChanged();
    renderEditor();
  } catch (error) {
    state.history.pop();
    toast(error.message, "error");
  }
}

function createCanvasNode(type) {
  recordHistory();
  const center = screenToWorld(
    elements["canvas-viewport"].getBoundingClientRect().left + elements["canvas-viewport"].clientWidth / 2,
    elements["canvas-viewport"].getBoundingClientRect().top + elements["canvas-viewport"].clientHeight / 2
  );
  const count = currentNodes().length + 1;
  state.project = addNode(state.project, state.currentGraphId, {
    type,
    name: `${NODE_LABELS[type]?.[1] || "工序"} ${count}`,
    code: `${(NODE_LABELS[type]?.[0] || "P")}${count}`,
    position: { x: Math.max(20, center.x - 125), y: Math.max(20, center.y - 80) }
  });
  const id = state.project.nodes.at(-1).id;
  state.selectedNodeIds = new Set([id]);
  markChanged();
  renderEditor();
}

function renderInspector() {
  const node = selectedNode();
  const edge = selectedEdge();
  elements["inspector-empty"].hidden = Boolean(node || edge);
  elements["inspector-content"].hidden = !node && !edge;
  if (node) elements["inspector-content"].innerHTML = nodeInspectorTemplate(node);
  else if (edge) elements["inspector-content"].innerHTML = edgeInspectorTemplate(edge);
}

function nodeInspectorTemplate(node) {
  return `
    <div class="inspector-header">
      <div><span class="eyebrow">PROCESS DATA</span><h2>${escapeHtml(node.name)}</h2></div>
      <button class="icon-button" data-inspector-action="duplicate-node" title="複製">⧉</button>
    </div>
    ${section(
      "基本資料",
      `
      <div class="form-grid">
        ${field("名稱", "name", node.name, "text", "span-2")}
        ${field("代碼", "code", node.code)}
        ${field("狀態", "status", node.status, "select", "", [
          ["active", "運行中"],
          ["paused", "暫停"],
          ["stopped", "停機"]
        ])}
        ${field("負責單位", "department", node.department, "text", "span-2")}
        ${field("說明", "description", node.description, "textarea", "span-2")}
      </div>`
    )}
    ${section(
      "標準 VSM",
      `<div class="form-grid">
        ${numberField("週期時間（分）", "vsm.cycleTime", node.vsm.cycleTime)}
        ${numberField("換線時間（分）", "vsm.changeoverTime", node.vsm.changeoverTime)}
        ${numberField("稼動率（%）", "vsm.utilization", node.vsm.utilization)}
        ${numberField("批量", "vsm.batchSize", node.vsm.batchSize)}
        ${numberField("在製品", "vsm.wip", node.vsm.wip)}
        ${numberField("等待時間（分）", "vsm.waitTime", node.vsm.waitTime)}
        ${numberField("良率（%）", "vsm.yieldRate", node.vsm.yieldRate)}
        ${numberField("班次", "vsm.shifts", node.vsm.shifts)}
        ${numberField("每班可用工時（分）", "vsm.availableMinutes", node.vsm.availableMinutes)}
        ${numberField("需求量", "vsm.demand", node.vsm.demand)}
        ${numberField("計畫產量", "vsm.plannedOutput", node.vsm.plannedOutput)}
        ${numberField("實際產量", "vsm.actualOutput", node.vsm.actualOutput)}
        ${numberField("有效產能", "vsm.effectiveCapacity", node.vsm.effectiveCapacity, "span-2")}
      </div>`
    )}
    ${section(
      "機台",
      `<div class="form-grid">
        ${field("機台名稱", "machine.name", node.machine.name, "text", "span-2")}
        ${field("機台編號", "machine.number", node.machine.number)}
        ${numberField("數量", "machine.count", node.machine.count)}
        ${field("狀態", "machine.status", node.machine.status, "select", "", [
          ["running", "運轉"],
          ["idle", "待機"],
          ["stopped", "停機"],
          ["maintenance", "保養"]
        ])}
        ${numberField("理論產能", "machine.theoreticalCapacity", node.machine.theoreticalCapacity)}
        ${numberField("稼動率（%）", "machine.utilization", node.machine.utilization)}
        ${field("保養週期", "machine.maintenanceCycle", node.machine.maintenanceCycle)}
        ${numberField("停機時間（分）", "machine.downtime", node.machine.downtime)}
      </div>`
    )}
    ${section(
      "人力",
      `<div class="form-grid">
        ${field("崗位 / 技能", "labor.role", node.labor.role, "text", "span-2")}
        ${numberField("需求人數", "labor.required", node.labor.required)}
        ${numberField("實際人數", "labor.actual", node.labor.actual)}
        ${numberField("每班工時", "labor.hoursPerShift", node.labor.hoursPerShift)}
        ${field("負責人", "labor.owner", node.labor.owner)}
      </div>`
    )}
    ${section(
      "品質管制",
      qualityControlEditor(node)
    )}
    ${section("原物料與耗材", materialEditor(node))}
    ${section("自訂欄位與公式", customFieldEditor(node))}
    <div class="inspector-section">
      <button class="danger-button" data-inspector-action="delete-node">刪除此工序</button>
    </div>
  `;
}

function edgeInspectorTemplate(edge) {
  const transportation = edge.transportation || emptyTransportation();
  return `
    <div class="inspector-header">
      <div><span class="eyebrow">FLOW & TRANSPORT</span><h2>連線與運送設定</h2></div>
    </div>
    ${section(
      "連線設定",
      `<div class="form-grid">
        ${field("類型", "edge.type", edge.type, "select", "span-2", [
          ["sequence", "一般順序"],
          ["parallel", "平行分支"],
          ["condition", "條件分支"],
          ["merge", "匯流"],
          ["rework", "受控返工"]
        ])}
        ${field("標籤", "edge.label", edge.label, "text", "span-2")}
        ${field("條件公式", "edge.condition", edge.condition, "text", "span-2")}
        ${numberField("預估比例（%）", "edge.probability", edge.probability, "span-2")}
      </div>`
    )}
    ${section(
      "產品運送",
      `<div class="form-grid">
        ${field("運送方式", "edge.transportation.method", transportation.method, "select", "span-2", [
          ["", "未設定"],
          ["manual", "人工搬運"],
          ["cart", "推車"],
          ["forklift", "堆高機"],
          ["conveyor", "輸送帶"],
          ["agv", "AGV"],
          ["truck", "卡車"],
          ["other", "其他"]
        ])}
        ${numberField("運送時間", "edge.transportation.duration", transportation.duration)}
        ${field("時間單位", "edge.transportation.timeUnit", transportation.timeUnit, "select", "", [
          ["minute", "分鐘"],
          ["hour", "小時"],
          ["day", "天"]
        ])}
        ${numberField("運送距離", "edge.transportation.distance", transportation.distance)}
        ${field("距離單位", "edge.transportation.distanceUnit", transportation.distanceUnit, "select", "", [
          ["meter", "公尺"],
          ["kilometer", "公里"]
        ])}
        ${numberField("運送批次量", "edge.transportation.batchSize", transportation.batchSize, "span-2")}
        ${field("負責單位", "edge.transportation.owner", transportation.owner, "text", "span-2")}
        ${field("備註", "edge.transportation.notes", transportation.notes, "textarea", "span-2")}
      </div>`
    )}
    ${
      edge.type === "rework"
        ? section(
            "返工規則",
            `<div class="form-grid">
              ${field("返工原因", "edge.rework.reason", edge.rework?.reason || "", "text", "span-2")}
              ${field("觸發條件", "edge.rework.condition", edge.rework?.condition || "", "text", "span-2")}
              ${numberField("最大次數", "edge.rework.maxAttempts", edge.rework?.maxAttempts || 1, "span-2")}
            </div>`
          )
        : ""
    }
    <div class="inspector-section">
      <button class="danger-button" data-inspector-action="delete-edge">刪除此連線</button>
    </div>
  `;
}

function materialEditor(node) {
  return `
    <div id="material-rows">
      ${node.materials
        .map(
          (material, index) => `
          <div class="material-block">
            <div class="material-block-title"><strong>物料 ${index + 1}</strong><button class="mini-action" data-inspector-action="remove-material" data-index="${index}">×</button></div>
            <div class="form-grid">
              ${materialInput(index, "品名", "name", material.name)}
              ${materialInput(index, "料號", "partNo", material.partNo)}
              ${materialInput(index, "類型", "type", material.type)}
              ${materialInput(index, "單位", "unit", material.unit)}
              ${materialInput(index, "單位用量", "usage", material.usage, "number")}
              ${materialInput(index, "損耗率（%）", "lossRate", material.lossRate, "number")}
              ${materialInput(index, "現有庫存", "stock", material.stock, "number")}
              ${materialInput(index, "安全庫存", "safetyStock", material.safetyStock, "number")}
              ${materialInput(index, "供應來源", "supplier", material.supplier, "text", "span-2")}
            </div>
          </div>`
        )
        .join("")}
    </div>
    <button class="button ghost full" data-inspector-action="add-material">＋ 新增物料</button>
  `;
}

function qualityControlEditor(node) {
  const controls = node.qualityControls || [];
  return `
    <div id="quality-control-rows">
      ${
        controls.length
          ? controls
              .map(
                (control, index) => `
                <div class="material-block quality-control-block">
                  <div class="material-block-title">
                    <strong>管制項目 ${index + 1}</strong>
                    <button class="mini-action" data-inspector-action="remove-quality-control" data-index="${index}">×</button>
                  </div>
                  <div class="form-grid">
                    ${qualityInput(index, "檢驗項目", "item", control.item, "text", "span-2")}
                    ${qualityInput(index, "檢驗方法", "method", control.method)}
                    ${qualityInput(index, "品質標準", "standard", control.standard)}
                    ${qualityInput(index, "抽樣頻率", "sampleFrequency", control.sampleFrequency)}
                    ${qualityInput(index, "抽樣數量", "sampleSize", control.sampleSize, "number")}
                    ${qualityInput(index, "缺陷率（%）", "defectRate", control.defectRate, "number")}
                    ${qualityInput(index, "管制責任人", "owner", control.owner)}
                    ${qualityInput(index, "異常處理", "action", control.action, "text", "span-2")}
                  </div>
                </div>`
              )
              .join("")
          : '<p style="margin:0;color:var(--muted);font-size:10px">尚未建立品質管制項目。</p>'
      }
    </div>
    <button class="button ghost full" data-inspector-action="add-quality-control">＋ 新增品質管制</button>
  `;
}

function customFieldEditor(node) {
  const fields = flattenNodeFields(node);
  const definitions = customDefinitions(state.project);
  const evaluated = evaluateFields(fields, definitions, state.project.projectParameters);
  return `
    ${definitions
      .map((definition) => {
        const error = evaluated.errors[definition.key];
        const value =
          definition.type === "formula"
            ? evaluated.values[definition.key]
            : node.propertyValues[definition.id];
        return `
          <label style="margin-top:10px">${escapeHtml(definition.label || definition.key)}
            ${renderPropertyControl(definition, value, state.project)}
            ${error ? `<small style="color:var(--danger)">${escapeHtml(error)}</small>` : ""}
            ${
              definition.formula
                ? `<small style="display:block;margin-top:5px;color:var(--muted)">=${escapeHtml(definition.formula)}</small>`
                : ""
            }
          </label>`;
      })
      .join("")}
    <button class="button ghost full" data-inspector-action="add-custom-field">＋ 新增自訂 / 公式欄位</button>
  `;
}

function handleInspectorInput(event) {
  const node = selectedNode();
  const edge = selectedEdge();
  if (!node && !edge) return;
  const input = event.target;
  if (input.dataset.propertyId && node) {
    const definition = state.project.propertyDefinitions.find(
      (item) => item.id === input.dataset.propertyId && !item.system
    );
    if (!definition) return;
    const raw = readPropertyControlValue(input, definition);
    let normalized;
    try {
      normalized = normalizePropertyValue(definition, raw);
    } catch (error) {
      toast(`欄位值無效：${error.message}`, "error");
      return;
    }
    updateSelectedNodeDebounced({
      propertyValues: {
        ...node.propertyValues,
        [definition.id]: normalized
      }
    });
    return;
  }
  if (input.dataset.materialKey && node) {
    const materials = structuredClone(node.materials);
    materials[Number(input.dataset.materialIndex)][input.dataset.materialKey] = parseInput(input);
    updateSelectedNodeDebounced({ materials });
    return;
  }
  if (input.dataset.qualityKey && node) {
    const qualityControls = structuredClone(node.qualityControls || []);
    qualityControls[Number(input.dataset.qualityIndex)][input.dataset.qualityKey] = parseInput(input);
    updateSelectedNodeDebounced({ qualityControls });
    return;
  }
  const path = input.name;
  if (!path) return;
  if (path.startsWith("edge.") && edge) {
    const relative = path.slice(5);
    const changes = nestedChange(edge, relative, parseInput(input));
    updateSelectedEdgeDebounced(changes);
    return;
  }
  if (node) {
    const changes = nestedChange(node, path, parseInput(input));
    updateSelectedNodeDebounced(changes);
  }
}

let inspectorUpdateTimer = null;
function updateSelectedNodeDebounced(changes) {
  clearTimeout(inspectorUpdateTimer);
  inspectorUpdateTimer = setTimeout(() => {
    const node = selectedNode();
    if (!node) return;
    recordHistory();
    state.project = updateNode(state.project, node.id, changes);
    markChanged();
    renderCanvas();
    renderTable();
    renderAnalysis();
  }, 180);
}

function updateSelectedEdgeDebounced(changes) {
  clearTimeout(inspectorUpdateTimer);
  inspectorUpdateTimer = setTimeout(() => {
    const edge = selectedEdge();
    if (!edge) return;
    recordHistory();
    state.project = updateEdge(state.project, edge.id, changes);
    markChanged();
    renderCanvas();
    renderAnalysis();
  }, 180);
}

function handleInspectorAction(event) {
  const actionButton = event.target.closest("[data-inspector-action]");
  if (!actionButton) return;
  const action = actionButton.dataset.inspectorAction;
  const node = selectedNode();
  const edge = selectedEdge();
  if (action === "delete-node" && node) return deleteSelection();
  if (action === "delete-edge" && edge) return deleteSelection();
  if (action === "duplicate-node" && node) return duplicateSelection();
  if (action === "add-material" && node) {
    recordHistory();
    state.project = updateNode(state.project, node.id, {
      materials: [...node.materials, { name: "", partNo: "", type: "material", usage: 0, unit: "件", lossRate: 0, stock: 0, safetyStock: 0, supplier: "" }]
    });
    markChanged();
    renderEditor();
  }
  if (action === "remove-material" && node) {
    recordHistory();
    const materials = node.materials.filter((_, index) => index !== Number(actionButton.dataset.index));
    state.project = updateNode(state.project, node.id, { materials });
    markChanged();
    renderEditor();
  }
  if (action === "add-quality-control" && node) {
    recordHistory();
    state.project = updateNode(state.project, node.id, {
      qualityControls: [
        ...(node.qualityControls || []),
        {
          id: crypto.randomUUID(),
          item: "",
          method: "",
          standard: "",
          sampleFrequency: "",
          sampleSize: 0,
          defectRate: 0,
          owner: "",
          action: ""
        }
      ]
    });
    markChanged();
    renderEditor();
  }
  if (action === "remove-quality-control" && node) {
    recordHistory();
    const qualityControls = (node.qualityControls || []).filter(
      (_, index) => index !== Number(actionButton.dataset.index)
    );
    state.project = updateNode(state.project, node.id, { qualityControls });
    markChanged();
    renderEditor();
  }
  if (action === "add-custom-field") addCustomField();
}

function addCustomField() {
  const label = prompt("欄位名稱", "自訂指標");
  if (!label?.trim()) return;
  const definitions = customDefinitions(state.project);
  const keyInput = prompt("欄位代碼（英文、數字、底線）", `field_${definitions.length + 1}`);
  const key = keyInput?.trim();
  if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return toast("欄位代碼格式無效", "error");
  if (definitions.some((item) => item.key === key)) return toast("欄位代碼已存在", "error");
  const typeInput = prompt("型別：text / number / percentage / boolean / date / select / unit / formula", "number");
  const allowed = ["text", "number", "percentage", "boolean", "date", "select", "unit", "formula"];
  const legacyType = allowed.includes(typeInput) ? typeInput : "text";
  const type = legacyType === "boolean" ? "checkbox" : ["percentage", "unit"].includes(legacyType) ? "number" : legacyType;
  const formula = type === "formula" ? prompt("公式，可引用本卡片欄位及 @專案參數", "cycleTime * @demand") || "" : "";
  const visibleWhen = prompt("顯示條件（可留空）", "") || "";
  recordHistory();
  const definitionId = crypto.randomUUID();
  state.project = addPropertyDefinition(state.project, {
    id: definitionId,
    key,
    name: label.trim(),
    type,
    formula,
    config: legacyType === "percentage" ? { unit: "percent" } : {}
  });
  state.project.propertyDefinitions.find((item) => item.id === definitionId).visibleWhen = visibleWhen;
  state.project.displayPreferences.fields.push(`custom:${key}`);
  markChanged();
  renderEditor();
}

function renderAnalysis() {
  if (!state.project) return;
  const nodes = currentNodes();
  const formulaErrors = {};
  for (const node of nodes) {
    const result = evaluateFields(
      flattenNodeFields(node),
      customDefinitions(state.project),
      state.project.projectParameters
    );
    for (const [key, message] of Object.entries(result.errors)) formulaErrors[`${node.name}.${key}`] = message;
  }
  const result = analyzeGraph({
    nodes,
    edges: currentEdges(),
    projectParameters: state.project.projectParameters,
    formulaErrors
  });
  const metrics = [
    ["加工時間", `${result.processingTime} 分`],
    ["運送時間", `${result.transportationTime} 分`],
    ["等待時間", `${result.waitingTime} 分`],
    ["總前置時間", `${result.leadTime} 分`],
    ["在製品", `${result.wip} 件`],
    ["有效產能", `${result.effectiveCapacity} 件`],
    ["整體良率", `${result.yieldRate}%`],
    ["瓶頸工序", result.bottleneck?.name || "尚無資料"]
  ];
  elements["metric-strip"].innerHTML = metrics
    .map(([label, value]) => `<div class="dock-metric"><span>${label}</span><strong>${escapeHtml(value)}</strong></div>`)
    .join("");
  const errorCount = result.warnings.filter((item) => item.severity === "error").length;
  elements["warning-summary"].textContent = result.warnings.length
    ? `${result.warnings.length} 項警示${errorCount ? ` / ${errorCount} 項嚴重` : ""}`
    : "流程狀態正常";
  elements["warning-list"].innerHTML = result.warnings.length
    ? result.warnings
        .map(
          (item) =>
            `<button class="warning-item ${escapeAttribute(item.severity)}" data-warning-node="${escapeAttribute(item.nodeId || "")}">
              <span class="warning-dot"></span><span>${escapeHtml(item.message)}</span>
            </button>`
        )
        .join("")
    : '<div class="warning-item"><span class="warning-dot" style="background:var(--accent)"></span>目前沒有警示</div>';
  const processingWidth = result.leadTime ? (result.processingTime / result.leadTime) * 100 : 0;
  elements["time-bar"].innerHTML = `
    <span class="time-value processing" style="width:${processingWidth}%"></span>
    <span class="time-value waiting" style="width:${100 - processingWidth}%"></span>
  `;
  elements["time-legend"].innerHTML = `<span>增值 ${result.valueAddedRatio}%</span><span>非增值 ${result.nonValueAddedRatio}%</span>`;
  elements["warning-list"].querySelectorAll("[data-warning-node]").forEach((button) => {
    button.addEventListener("click", () => {
      if (!button.dataset.warningNode) return;
      state.selectedNodeIds = new Set([button.dataset.warningNode]);
      renderCanvas();
      renderInspector();
    });
  });
}

function handleZoom(event) {
  event.preventDefault();
  const rect = elements["canvas-viewport"].getBoundingClientRect();
  const mouseX = event.clientX - rect.left;
  const mouseY = event.clientY - rect.top;
  const beforeX = (mouseX - state.viewport.x) / state.viewport.zoom;
  const beforeY = (mouseY - state.viewport.y) / state.viewport.zoom;
  const factor = event.deltaY > 0 ? 0.9 : 1.1;
  state.viewport.zoom = clamp(state.viewport.zoom * factor, 0.35, 1.8);
  state.viewport.x = mouseX - beforeX * state.viewport.zoom;
  state.viewport.y = mouseY - beforeY * state.viewport.zoom;
  applyViewport();
}

function applyViewport() {
  elements["canvas-world"].style.transform = `translate(${state.viewport.x}px, ${state.viewport.y}px) scale(${state.viewport.zoom})`;
  elements["zoom-label"].textContent = `${Math.round(state.viewport.zoom * 100)}%`;
  const size = 24 * state.viewport.zoom;
  elements["canvas-viewport"].style.backgroundSize = `${size}px ${size}px`;
  elements["canvas-viewport"].style.backgroundPosition = `${state.viewport.x}px ${state.viewport.y}px`;
}

function fitView() {
  const nodes = currentNodes();
  if (!nodes.length) {
    state.viewport = { x: 40, y: 30, zoom: 1 };
    applyViewport();
    return;
  }
  const minX = Math.min(...nodes.map((node) => node.position.x));
  const minY = Math.min(...nodes.map((node) => node.position.y));
  const maxX = Math.max(...nodes.map((node) => node.position.x + 250));
  const maxY = Math.max(...nodes.map((node) => node.position.y + nodeHeight(node)));
  const width = elements["canvas-viewport"].clientWidth;
  const height = elements["canvas-viewport"].clientHeight;
  const zoom = clamp(Math.min((width - 120) / (maxX - minX), (height - 120) / (maxY - minY)), 0.35, 1.1);
  state.viewport.zoom = zoom;
  state.viewport.x = (width - (maxX - minX) * zoom) / 2 - minX * zoom;
  state.viewport.y = (height - (maxY - minY) * zoom) / 2 - minY * zoom;
  applyViewport();
}

function autoLayout() {
  const nodes = currentNodes();
  if (!nodes.length) return;
  recordHistory();
  const edges = currentEdges().filter((edge) => edge.type !== "rework");
  const levels = calculateLevels(nodes, edges);
  const grouped = new Map();
  for (const node of nodes) {
    const level = levels.get(node.id) || 0;
    if (!grouped.has(level)) grouped.set(level, []);
    grouped.get(level).push(node);
  }
  for (const [level, levelNodes] of grouped) {
    levelNodes.forEach((node, index) => {
      state.project = updateNode(state.project, node.id, { position: { x: 100 + level * 340, y: 100 + index * 250 } });
    });
  }
  markChanged();
  renderEditor();
  fitView();
}

function handleKeyboard(event) {
  if (elements["editor-view"].hidden) return;
  if (event.key === "Escape" && state.connection) {
    event.preventDefault();
    cancelConnection();
    renderCanvas();
    return;
  }
  if (event.target.matches("input,textarea,select")) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    event.shiftKey ? redo() : undo();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
    event.preventDefault();
    redo();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
    state.clipboard = [...state.selectedNodeIds]
      .map((id) => state.project.nodes.find((node) => node.id === id))
      .filter(Boolean)
      .map(structuredClone);
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") {
    duplicateClipboard();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
    event.preventDefault();
    duplicateSelection();
  } else if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault();
    deleteSelection();
  }
}

function deleteSelection() {
  if (!state.selectedNodeIds.size && !state.selectedEdgeId) return;
  const selectedWithSubflow = [...state.selectedNodeIds].some(
    (id) => state.project.nodes.find((node) => node.id === id)?.subflowId
  );
  if (selectedWithSubflow && !confirm("選取的工序包含子流程。確定連同子流程一起刪除？")) return;
  recordHistory();
  if (state.selectedNodeIds.size) state.project = removeNodes(state.project, [...state.selectedNodeIds]);
  if (state.selectedEdgeId) state.project = removeEdges(state.project, [state.selectedEdgeId]);
  state.selectedNodeIds.clear();
  state.selectedEdgeId = null;
  markChanged();
  renderEditor();
}

function duplicateSelection() {
  state.clipboard = [...state.selectedNodeIds]
    .map((id) => state.project.nodes.find((node) => node.id === id))
    .filter(Boolean)
    .map(structuredClone);
  duplicateClipboard();
}

function duplicateClipboard() {
  if (!state.clipboard.length) return;
  recordHistory();
  const ids = [];
  for (const original of state.clipboard) {
    const copy = structuredClone(original);
    delete copy.id;
    copy.name = `${original.name} 複本`;
    copy.subflowId = null;
    copy.position = { x: original.position.x + 35, y: original.position.y + 35 };
    state.project = addNode(state.project, state.currentGraphId, copy);
    ids.push(state.project.nodes.at(-1).id);
  }
  state.selectedNodeIds = new Set(ids);
  markChanged();
  renderEditor();
}

function undo() {
  if (!state.history.length) return;
  state.future.push(structuredClone(state.project));
  state.project = state.history.pop();
  state.selectedNodeIds.clear();
  state.selectedEdgeId = null;
  markChanged();
  renderEditor();
}

function redo() {
  if (!state.future.length) return;
  state.history.push(structuredClone(state.project));
  state.project = state.future.pop();
  state.selectedNodeIds.clear();
  state.selectedEdgeId = null;
  markChanged();
  renderEditor();
}

function recordHistory() {
  state.history.push(structuredClone(state.project));
  if (state.history.length > 60) state.history.shift();
  state.future = [];
}

function updateHistoryButtons() {
  elements["undo-button"].disabled = !state.history.length;
  elements["redo-button"].disabled = !state.future.length;
}

function markChanged() {
  state.project.updatedAt = new Date().toISOString();
  state.dirty = true;
  elements["save-status"].textContent = "保存中…";
  updateHistoryButtons();
  clearTimeout(state.autosaveTimer);
  state.autosaveTimer = setTimeout(persistNow, 550);
}

async function persistNow() {
  if (!state.project) return;
  try {
    validateProject(state.project);
    await saveProject(state.project);
    state.dirty = false;
    elements["save-status"].textContent = "已保存";
  } catch (error) {
    elements["save-status"].textContent = "保存失敗";
    toast(`自動保存失敗：${error.message}`, "error");
  }
}

async function importProjectFile(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    const project = deserializeProject(await file.text());
    const existing = await getProject(project.project.id);
    if (existing && !confirm(`專案「${project.project.name}」已存在，是否覆蓋？`)) {
      project.project.id = crypto.randomUUID();
      project.project.name += " - 匯入";
    }
    await saveProject(project);
    await refreshLibrary();
    toast("JSON 專案已匯入");
  } catch (error) {
    toast(`匯入失敗：${error.message}`, "error");
  }
}

function exportCurrentProject() {
  const blob = new Blob([serializeProject(state.project)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${sanitizeFilename(state.project.project.name)}.vsm.json`;
  anchor.click();
  URL.revokeObjectURL(url);
  toast("已匯出完整 JSON 專案");
}

function handleBreadcrumbClick(event) {
  const button = event.target.closest("[data-graph-id]");
  if (!button) return;
  state.currentGraphId = button.dataset.graphId;
  state.selectedNodeIds.clear();
  state.selectedEdgeId = null;
  state.viewport = { x: 40, y: 30, zoom: 1 };
  renderEditor();
  fitView();
}

function editProjectParameters() {
  const current = state.project.projectParameters;
  const demand = prompt("每日需求量", current.demand);
  if (demand === null) return;
  const targetYield = prompt("目標良率（%）", current.targetYield);
  if (targetYield === null) return;
  const shiftMinutes = prompt("每班可用工時（分鐘）", current.shiftMinutes);
  if (shiftMinutes === null) return;
  const quantityUnit = prompt("數量單位", current.quantityUnit);
  if (quantityUnit === null) return;
  const timeUnit = prompt("時間單位", current.timeUnit);
  if (timeUnit === null) return;
  commitProject((project) => {
    project.projectParameters = {
      ...project.projectParameters,
      demand: Number(demand || 0),
      targetYield: Number(targetYield || 0),
      shiftMinutes: Number(shiftMinutes || 0),
      quantityUnit: quantityUnit || "件",
      timeUnit: timeUnit || "分鐘"
    };
    return project;
  });
}

function drawMinimap() {
  const canvas = elements["minimap"];
  const context = canvas.getContext("2d");
  const nodes = currentNodes();
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#080d17";
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (!nodes.length) return;
  const maxX = Math.max(...nodes.map((node) => node.position.x + 250), 1000);
  const maxY = Math.max(...nodes.map((node) => node.position.y + 180), 600);
  const scale = Math.min((canvas.width - 16) / maxX, (canvas.height - 16) / maxY);
  for (const edge of currentEdges()) {
    const source = nodes.find((node) => node.id === edge.source);
    const target = nodes.find((node) => node.id === edge.target);
    if (!source || !target) continue;
    context.strokeStyle = edge.type === "rework" ? "#fb7185" : "#475569";
    context.beginPath();
    context.moveTo(8 + (source.position.x + 125) * scale, 8 + (source.position.y + 70) * scale);
    context.lineTo(8 + (target.position.x + 125) * scale, 8 + (target.position.y + 70) * scale);
    context.stroke();
  }
  for (const node of nodes) {
    context.fillStyle = state.selectedNodeIds.has(node.id) ? "#34d399" : "#334155";
    context.fillRect(8 + node.position.x * scale, 8 + node.position.y * scale, 250 * scale, 110 * scale);
  }
}

function redrawEdgesFromDom() {
  const virtualNodes = currentNodes().map((node) => {
    const card = findNodeCard(node.id);
    return card
      ? { ...node, position: { x: parseFloat(card.style.left), y: parseFloat(card.style.top) } }
      : node;
  });
  const originalNodes = state.project.nodes;
  state.project.nodes = state.project.nodes.map((node) => virtualNodes.find((item) => item.id === node.id) || node);
  elements["edge-paths"].innerHTML = currentEdges().map(renderEdge).join("");
  elements["edge-arrowheads"].innerHTML = currentEdges().map(renderEdgeArrow).join("");
  state.project.nodes = originalNodes;
}

function findNodeCard(nodeId) {
  return (
    [...elements["node-layer"].querySelectorAll("[data-node-id]")].find(
      (card) => card.dataset.nodeId === String(nodeId)
    ) || null
  );
}

function getPortCenter(nodeId, portType) {
  const card = findNodeCard(nodeId);
  const port = card?.querySelector(`.port.${portType}`);
  if (!card || !port) return null;
  const portRect = port.getBoundingClientRect();
  const worldRect = elements["canvas-world"].getBoundingClientRect();
  return screenRectCenterToWorld(
    {
      left: portRect.left,
      top: portRect.top,
      width: portRect.width,
      height: portRect.height
    },
    { left: worldRect.left, top: worldRect.top },
    state.viewport.zoom
  );
}

function fallbackPortCenter(node, portType) {
  return {
    x: node.position.x + (portType === "output" ? 250 : 0),
    y: node.position.y + nodeHeight(node) / 2
  };
}

function drawSelectionBox() {
  const rect = elements["canvas-viewport"].getBoundingClientRect();
  const x1 = state.selection.start.x - rect.left;
  const y1 = state.selection.start.y - rect.top;
  const x2 = state.selection.current.x - rect.left;
  const y2 = state.selection.current.y - rect.top;
  Object.assign(elements["selection-box"].style, {
    left: `${Math.min(x1, x2)}px`,
    top: `${Math.min(y1, y2)}px`,
    width: `${Math.abs(x2 - x1)}px`,
    height: `${Math.abs(y2 - y1)}px`
  });
}

function completeSelection() {
  const viewportRect = elements["canvas-viewport"].getBoundingClientRect();
  const selectionRect = elements["selection-box"].getBoundingClientRect();
  state.selectedNodeIds.clear();
  for (const card of elements["node-layer"].children) {
    const rect = card.getBoundingClientRect();
    if (
      rect.right >= selectionRect.left &&
      rect.left <= selectionRect.right &&
      rect.bottom >= selectionRect.top &&
      rect.top <= selectionRect.bottom &&
      rect.right >= viewportRect.left
    ) {
      state.selectedNodeIds.add(card.dataset.nodeId);
    }
  }
  renderCanvas();
  renderInspector();
}

function commitProject(mutator) {
  recordHistory();
  state.project = mutator(structuredClone(state.project));
  markChanged();
  renderEditor();
}

function currentGraph() {
  return state.project?.graphs.find((graph) => graph.id === state.currentGraphId);
}

function currentNodes() {
  return state.project?.nodes.filter((node) => node.graphId === state.currentGraphId) || [];
}

function currentEdges() {
  return state.project?.edges.filter((edge) => edge.graphId === state.currentGraphId) || [];
}

function selectedNode() {
  if (state.selectedNodeIds.size !== 1) return null;
  const [id] = state.selectedNodeIds;
  return state.project.nodes.find((node) => node.id === id) || null;
}

function selectedEdge() {
  return state.project?.edges.find((edge) => edge.id === state.selectedEdgeId) || null;
}

function flattenNodeFields(node) {
  const defectRates = (node.qualityControls || []).map((item) => Number(item.defectRate || 0));
  const customFields = Object.fromEntries(
    customDefinitions(state.project).map((definition) => [
      definition.key,
      node.propertyValues[definition.id]
    ])
  );
  return {
    ...node.vsm,
    ...customFields,
    machineCount: node.machine.count,
    machineUtilization: node.machine.utilization,
    machineStopped: node.machine.status === "stopped",
    requiredLabor: node.labor.required,
    actualLabor: node.labor.actual,
    defectRate: defectRates.length ? Math.max(...defectRates) : 0,
    qualityControlCount: (node.qualityControls || []).length
  };
}

function customDefinitions(project) {
  return (project?.propertyDefinitions || [])
    .filter((definition) => !definition.system)
    .map((definition) => ({
      ...definition,
      label: definition.name || definition.key
    }));
}

function renderPropertyControl(definition, value, project) {
  const id = escapeAttribute(definition.id);
  const data = `data-property-id="${id}"`;
  if (definition.type === "number") {
    return `<input ${data} type="number" value="${escapeAttribute(value ?? "")}">`;
  }
  if (definition.type === "checkbox") {
    return `<input ${data} type="checkbox" ${value ? "checked" : ""}>`;
  }
  if (definition.type === "multi-select") {
    const selected = new Set(Array.isArray(value) ? value : []);
    return `<select ${data} multiple>${renderPropertyOptions(definition.config?.options || [], selected)}</select>`;
  }
  if (definition.type === "select") {
    return `<select ${data}><option value=""></option>${renderPropertyOptions(
      definition.config?.options || [],
      new Set(value ? [value] : [])
    )}</select>`;
  }
  if (definition.type === "person") {
    const options = project.people.map((person) => ({
      id: person.id,
      name: person.name
    }));
    return `<select ${data}><option value=""></option>${renderPropertyOptions(
      options,
      new Set(value ? [value] : [])
    )}</select>`;
  }
  if (definition.type === "date") {
    return `<input ${data} type="date" value="${escapeAttribute(value ?? "")}">`;
  }
  if (definition.type === "url") {
    return `<input ${data} type="url" value="${escapeAttribute(value ?? "")}">`;
  }
  if (definition.type === "attachment") {
    return `<input value="附件功能待啟用" readonly aria-label="附件功能待啟用">`;
  }
  if (["formula", "createdTime", "modifiedTime"].includes(definition.type)) {
    return `<input value="${escapeAttribute(value ?? "")}" readonly>`;
  }
  if (definition.type === "text") {
    return `<textarea ${data}>${escapeHtml(value ?? "")}</textarea>`;
  }
  return `<input ${data} value="${escapeAttribute(value ?? "")}">`;
}

function renderPropertyOptions(options, selected) {
  return options
    .map(
      (option) =>
        `<option value="${escapeAttribute(option.id)}" ${
          selected.has(option.id) ? "selected" : ""
        }>${escapeHtml(option.name)}</option>`
    )
    .join("");
}

function readPropertyControlValue(input, definition) {
  if (input.type === "checkbox") return input.checked;
  if (input.multiple) return [...input.selectedOptions].map((option) => option.value);
  if (definition.type === "number") return input.value === "" ? null : input.value;
  return input.value;
}

function calculateLevels(nodes, edges) {
  const levels = new Map(nodes.map((node) => [node.id, 0]));
  const incoming = new Map(nodes.map((node) => [node.id, 0]));
  const adjacency = new Map(nodes.map((node) => [node.id, []]));
  for (const edge of edges) {
    adjacency.get(edge.source)?.push(edge.target);
    incoming.set(edge.target, (incoming.get(edge.target) || 0) + 1);
  }
  const queue = nodes.filter((node) => incoming.get(node.id) === 0).map((node) => node.id);
  while (queue.length) {
    const id = queue.shift();
    for (const target of adjacency.get(id) || []) {
      levels.set(target, Math.max(levels.get(target), levels.get(id) + 1));
      incoming.set(target, incoming.get(target) - 1);
      if (incoming.get(target) === 0) queue.push(target);
    }
  }
  return levels;
}

function nodeHeight(node) {
  const selectedFields = state.project.displayPreferences.fields || [];
  const rowCount = Math.max(1, Math.ceil(Math.min(selectedFields.length, 8) / 2));
  return 62 + rowCount * 48 + 42;
}

function edgePath(start, end, rework = false) {
  if (rework || end.x < start.x) {
    const lift = Math.max(90, Math.abs(end.y - start.y) / 2 + 60);
    return `M ${start.x} ${start.y} C ${start.x + 80} ${start.y - lift}, ${end.x - 80} ${end.y - lift}, ${end.x} ${end.y}`;
  }
  const control = Math.max(80, (end.x - start.x) * 0.45);
  return `M ${start.x} ${start.y} C ${start.x + control} ${start.y}, ${end.x - control} ${end.y}, ${end.x} ${end.y}`;
}

function pathMidpoint(start, end) {
  return { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
}

function screenToWorld(clientX, clientY) {
  const rect = elements["canvas-viewport"].getBoundingClientRect();
  return {
    x: (clientX - rect.left - state.viewport.x) / state.viewport.zoom,
    y: (clientY - rect.top - state.viewport.y) / state.viewport.zoom
  };
}

function nestedChange(object, path, value) {
  const parts = path.split(".");
  if (parts.length === 1) return { [parts[0]]: value };
  const [root, ...rest] = parts;
  const next = structuredClone(object[root] || {});
  let cursor = next;
  while (rest.length > 1) {
    const key = rest.shift();
    cursor[key] = structuredClone(cursor[key] || {});
    cursor = cursor[key];
  }
  cursor[rest[0]] = value;
  return { [root]: next };
}

function parseInput(input) {
  if (input.type === "number") return Number(input.value || 0);
  if (input.type === "checkbox") return input.checked;
  return input.value;
}

function field(label, name, value, type = "text", className = "", options = []) {
  if (type === "textarea") {
    return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<textarea name="${escapeAttribute(name)}">${escapeHtml(value || "")}</textarea></label>`;
  }
  if (type === "select") {
    return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<select name="${escapeAttribute(name)}">${options
      .map(
        ([key, text]) =>
          `<option value="${escapeAttribute(key)}" ${value === key ? "selected" : ""}>${escapeHtml(text)}</option>`
      )
      .join("")}</select></label>`;
  }
  return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<input name="${escapeAttribute(name)}" type="${escapeAttribute(type)}" value="${escapeAttribute(value ?? "")}"></label>`;
}

function numberField(label, name, value, className = "") {
  return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<input name="${escapeAttribute(name)}" type="number" step="any" value="${numberValue(value)}"></label>`;
}

function materialInput(index, label, key, value, type = "text", className = "") {
  return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<input data-material-index="${index}" data-material-key="${escapeAttribute(key)}" type="${escapeAttribute(type)}" ${
    type === "number" ? 'step="any"' : ""
  } value="${escapeAttribute(value ?? "")}"></label>`;
}

function qualityInput(index, label, key, value, type = "text", className = "") {
  return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<input data-quality-index="${index}" data-quality-key="${escapeAttribute(key)}" type="${escapeAttribute(type)}" ${
    type === "number" ? 'step="any"' : ""
  } value="${escapeAttribute(value ?? "")}"></label>`;
}

function section(title, content) {
  return `<section class="inspector-section"><h3>${title}</h3>${content}</section>`;
}

function edgeTypeLabel(type) {
  return (
    {
      sequence: "順序",
      parallel: "平行",
      condition: "條件",
      merge: "匯流",
      rework: "返工"
    }[type] || type
  );
}

function edgeDisplayLabel(edge) {
  const transportation = edge.transportation || emptyTransportation();
  const method = transportationMethodLabel(transportation.method);
  const duration = Number(transportation.duration || 0);
  if (method || duration > 0) {
    const parts = [];
    if (method) parts.push(method);
    if (duration > 0) parts.push(`${formatNumber(duration)} ${transportationTimeUnitLabel(transportation.timeUnit)}`);
    return parts.join(" · ");
  }
  if (edge.type === "condition") return edge.label || edge.condition || "條件";
  return edgeTypeLabel(edge.type);
}

function transportationMethodLabel(method) {
  return (
    {
      manual: "人工搬運",
      cart: "推車",
      forklift: "堆高機",
      conveyor: "輸送帶",
      agv: "AGV",
      truck: "卡車",
      other: "其他"
    }[method] || ""
  );
}

function transportationTimeUnitLabel(unit) {
  return { minute: "分", hour: "小時", day: "天" }[unit] || "分";
}

function emptyTransportation() {
  return {
    method: "",
    duration: 0,
    timeUnit: "minute",
    distance: 0,
    distanceUnit: "meter",
    batchSize: 0,
    owner: "",
    notes: ""
  };
}

function statusLabel(status) {
  return (
    {
      active: "運行中",
      paused: "暫停",
      stopped: "停機"
    }[status] || status
  );
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("zh-TW", { maximumFractionDigits: 2 });
}

function numberValue(value) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function displayValue(value) {
  if (typeof value === "boolean") return value ? "是" : "否";
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function sanitizeFilename(value) {
  return value.replace(/[<>:"/\\|?*]/g, "_");
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replaceAll("`", "&#096;");
}

function toast(message, type = "success") {
  const item = document.createElement("div");
  item.className = `toast ${type}`;
  item.textContent = message;
  elements["toast-region"].append(item);
  setTimeout(() => item.remove(), 3500);
}
