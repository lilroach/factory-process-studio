import { displayValue, escapeAttribute, escapeHtml } from "../../ui/format.js";

const NODE_MARKS = { process: "P", inspection: "Q", inventory: "I", supplier: "S", customer: "C" };

export function createTableFeature({
  store, elements = {}, domain = {}
} = {}) {
  const controller = new AbortController();

  function render(state = store?.getState?.()) {
    if (!state?.project || !elements["process-table-body"]) return;
    const rows = domain.buildTableRows(state.project);
    const columns = tablePropertyDefinitions(state.project);
    renderTableHead(elements["process-table-body"], columns);
    const visibleRows = rows.filter((row) => isTableRowVisible(row, rows, state.expandedTableNodes));
    elements["process-table-body"].innerHTML = visibleRows.map((row) => {
      const node = row.node;
      const detail = state.expandedDetails.get(node.id);
      return tableProcessRow(
        row,
        columns,
        Boolean(node.subflowId),
        state.expandedTableNodes.has(node.id),
        detail,
        state.selectedNodeIds,
        state.project
      ) + (detail ? tableDetailRow(node, detail, columns.length + 3) : "");
    }).join("");
  }

  function handleTableClick(event) {
    const row = event.target.closest("[data-table-node-id]");
    if (!row) return;
    const nodeId = row.dataset.tableNodeId;
    const action = event.target.closest("[data-table-action]")?.dataset.tableAction;
    const state = store.getState();
    if (action === "toggle-children") {
      const expandedTableNodes = new Set(state.expandedTableNodes);
      expandedTableNodes.has(nodeId) ? expandedTableNodes.delete(nodeId) : expandedTableNodes.add(nodeId);
      store.updateEphemeral({ expandedTableNodes });
      return;
    }
    if (action === "toggle-quality" || action === "toggle-materials") {
      if (event.target.disabled) return;
      const detail = action === "toggle-quality" ? "quality" : "materials";
      const expandedDetails = new Map(state.expandedDetails);
      expandedDetails.set(nodeId, expandedDetails.get(nodeId) === detail ? null : detail);
      store.updateEphemeral({ expandedDetails });
      return;
    }
    store.updateEphemeral({ selectedNodeIds: new Set([nodeId]), selectedEdgeId: null });
  }

  function bind() {
    elements["process-table-body"]?.addEventListener("click", handleTableClick, { signal: controller.signal });
  }
  return { bind, render, destroy: () => controller.abort() };
}

export function isTableRowVisible(row, rows, expandedTableNodes) {
  let parentId = row.parentNodeId;
  while (parentId) {
    if (!expandedTableNodes.has(parentId)) return false;
    parentId = rows.find((candidate) => candidate.node.id === parentId)?.parentNodeId || null;
  }
  return true;
}

export function tableProcessRow(row, columns, hasChildren, expanded, detail, selectedNodeIds, project = {}) {
  const node = row.node;
  const qualityCount = node.qualityControls?.length || 0;
  const materialCount = node.materials?.length || 0;
  return `<tr class="process-row ${selectedNodeIds.has(node.id) ? "selected" : ""}" data-table-node-id="${escapeAttribute(node.id)}">
    <td><div class="process-tree-cell" style="padding-left:${row.depth * 26}px">
      ${hasChildren ? `<button class="tree-toggle" data-table-action="toggle-children" title="${expanded ? "收合" : "展開"}">${expanded ? "▼" : "▶"}</button>` : '<span class="tree-toggle placeholder">•</span>'}
      <span class="tree-node-icon">${NODE_MARKS[node.type] || "P"}</span>
      <span class="tree-name">${escapeHtml(node.name)}</span>
      ${row.depth ? `<span class="tree-path">L${row.depth + 1}</span>` : ""}</div></td>
    ${columns.map((definition)=>tableCell(node,definition,project)).join("")}
    <td><button class="detail-toggle ${detail === "quality" ? "active" : ""}" data-table-action="toggle-quality" ${qualityCount ? "" : "disabled"}>${qualityCount} 項 ${detail === "quality" ? "⌃" : "⌄"}</button></td>
    <td><button class="detail-toggle ${detail === "materials" ? "active" : ""}" data-table-action="toggle-materials" ${materialCount ? "" : "disabled"}>${materialCount} 項 ${detail === "materials" ? "⌃" : "⌄"}</button></td></tr>`;
}

export function tableDetailRow(node, detail, colspan = 10) {
  const cards = detail === "quality"
    ? (node.qualityControls || []).map((control, index) => `<article class="detail-card">
      <strong>${index + 1}. ${escapeHtml(control.item || "未命名管制項目")}</strong><dl>
      <dt>檢驗方法</dt><dd>${escapeHtml(control.method || "—")}</dd>
      <dt>品質標準</dt><dd>${escapeHtml(control.standard || "—")}</dd>
      <dt>抽樣頻率</dt><dd>${escapeHtml(control.sampleFrequency || "—")}</dd>
      <dt>抽樣數量</dt><dd>${formatNumber(control.sampleSize)}</dd>
      <dt>缺陷率</dt><dd>${formatNumber(control.defectRate)}%</dd>
      <dt>責任人</dt><dd>${escapeHtml(control.owner || "—")}</dd>
      <dt>異常處理</dt><dd>${escapeHtml(control.action || "—")}</dd></dl></article>`)
    : (node.materials || []).map((material, index) => `<article class="detail-card">
      <strong>${index + 1}. ${escapeHtml(material.name || "未命名物料")}</strong><dl>
      <dt>料號</dt><dd>${escapeHtml(material.partNo || "—")}</dd><dt>類型</dt><dd>${escapeHtml(material.type || "—")}</dd>
      <dt>單位用量</dt><dd>${formatNumber(material.usage)} ${escapeHtml(material.unit || "")}</dd>
      <dt>損耗率</dt><dd>${formatNumber(material.lossRate)}%</dd><dt>現有庫存</dt><dd>${formatNumber(material.stock)}</dd>
      <dt>安全庫存</dt><dd>${formatNumber(material.safetyStock)}</dd><dt>供應來源</dt><dd>${escapeHtml(material.supplier || "—")}</dd></dl></article>`);
  return `<tr class="detail-row"><td colspan="${colspan}"><div class="row-detail-panel">
    <div class="row-detail-heading"><strong>${detail === "quality" ? "品質管制明細" : "原物料與耗材明細"}</strong>
    <span class="table-value-muted">${cards.length} 項</span></div><div class="detail-grid">${cards.join("")}</div>
    </div></td></tr>`;
}

export function tablePropertyDefinitions(project) {
  return [...(project?.propertyDefinitions || [])]
    .filter((definition)=>definition.active !== false && definition.display?.table !== false)
    .sort((a,b)=>(a.order || 0)-(b.order || 0));
}

function renderTableHead(body, columns) {
  const header = body?.closest?.("table")?.querySelector?.("thead tr");
  if (!header) return;
  header.innerHTML = `<th class="tree-column">流程 / 子流程</th>${columns.map((definition)=>
    `<th>${escapeHtml(definition.name || definition.key)}</th>`).join("")}<th>品質</th><th>物料</th>`;
}

function tableCell(node, definition, project) {
  if (definition.id === "system:basic.status") {
    return `<td><span class="table-status ${escapeAttribute(node.status)}">${escapeHtml(displayValue(node.status))}</span></td>`;
  }
  const value = definition.system ? getPath(node, definition.path) : node.propertyValues?.[definition.id];
  if (definition.type === "attachment") {
    return `<td>${Array.isArray(value) ? `${value.length} 個附件` : "—"}</td>`;
  }
  if (definition.type === "person") {
    const person = (project.people || []).find((item)=>item.id === value);
    return `<td>${escapeHtml(person?.name || displayValue(value))}</td>`;
  }
  const unit = definition.config?.unit ? ` ${definition.config.unit}` : "";
  return `<td>${escapeHtml(`${displayValue(value)}${unit}`)}</td>`;
}

function getPath(object, path) {
  return String(path || "").split(".").reduce((value, key)=>value?.[key], object);
}
