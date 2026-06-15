import { escapeAttribute, escapeHtml, formatNumber, statusLabel } from "../../ui/format.js";

const NODE_MARKS = { process: "P", inspection: "Q", inventory: "I", supplier: "S", customer: "C" };

export function createTableFeature({
  store, elements = {}, domain = {}, document: documentRef = globalThis.document
} = {}) {
  const controller = new AbortController();

  function render(state = store?.getState?.()) {
    if (!state?.project || !elements["process-table-body"]) return;
    const rows = domain.buildTableRows(state.project);
    const visibleRows = rows.filter((row) => isTableRowVisible(row, rows, state.expandedTableNodes));
    elements["process-table-body"].innerHTML = visibleRows.map((row) => {
      const node = row.node;
      const detail = state.expandedDetails.get(node.id);
      return tableProcessRow(
        row,
        Boolean(node.subflowId),
        state.expandedTableNodes.has(node.id),
        detail,
        state.selectedNodeIds
      ) + (detail ? tableDetailRow(node, detail) : "");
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
    documentRef?.querySelectorAll?.("[data-view-mode]").forEach((button) =>
      button.addEventListener("click", () => store.updateEphemeral({ viewMode: button.dataset.viewMode }),
        { signal: controller.signal }));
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

export function tableProcessRow(row, hasChildren, expanded, detail, selectedNodeIds) {
  const node = row.node;
  const qualityCount = node.qualityControls?.length || 0;
  const materialCount = node.materials?.length || 0;
  return `<tr class="process-row ${selectedNodeIds.has(node.id) ? "selected" : ""}" data-table-node-id="${escapeAttribute(node.id)}">
    <td><div class="process-tree-cell" style="padding-left:${row.depth * 26}px">
      ${hasChildren ? `<button class="tree-toggle" data-table-action="toggle-children" title="${expanded ? "收合" : "展開"}">${expanded ? "▼" : "▶"}</button>` : '<span class="tree-toggle placeholder">•</span>'}
      <span class="tree-node-icon">${NODE_MARKS[node.type] || "P"}</span>
      <span class="tree-name">${escapeHtml(node.name)}</span>
      ${row.depth ? `<span class="tree-path">L${row.depth + 1}</span>` : ""}</div></td>
    <td>${escapeHtml(node.code || "—")}</td><td>${escapeHtml(node.department || "—")}</td>
    <td>${formatNumber(node.vsm.cycleTime)} 分</td><td>${formatNumber(node.vsm.effectiveCapacity)} 件</td>
    <td>${formatNumber(node.labor.actual)} / ${formatNumber(node.labor.required)}</td>
    <td>${formatNumber(node.vsm.yieldRate)}%</td>
    <td><button class="detail-toggle ${detail === "quality" ? "active" : ""}" data-table-action="toggle-quality" ${qualityCount ? "" : "disabled"}>${qualityCount} 項 ${detail === "quality" ? "⌃" : "⌄"}</button></td>
    <td><button class="detail-toggle ${detail === "materials" ? "active" : ""}" data-table-action="toggle-materials" ${materialCount ? "" : "disabled"}>${materialCount} 項 ${detail === "materials" ? "⌃" : "⌄"}</button></td>
    <td><span class="table-status ${escapeAttribute(node.status)}">${escapeHtml(statusLabel(node.status))}</span></td></tr>`;
}

export function tableDetailRow(node, detail) {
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
  return `<tr class="detail-row"><td colspan="10"><div class="row-detail-panel">
    <div class="row-detail-heading"><strong>${detail === "quality" ? "品質管制明細" : "原物料與耗材明細"}</strong>
    <span class="table-value-muted">${cards.length} 項</span></div><div class="detail-grid">${cards.join("")}</div>
    </div></td></tr>`;
}
