import { currentNodes } from "../../editor/selectors.js";
import { escapeAttribute, escapeHtml, formatNumber, statusLabel } from "../../ui/format.js";

export function createTableFeature({ store, elements = {}, domain = {} } = {}) {
  const controller = new AbortController();

  function render(state = store?.getState?.()) {
    if (!state?.project || !elements["process-table-body"]) return;
    const rows = domain.buildTableRows(state.project, state.currentGraphId);
    elements["process-table-body"].innerHTML = rows.map((row) => {
      const node = currentNodes(state).find((item) => item.id === row.node.id) || row.node;
      return `<tr class="process-row ${state.selectedNodeIds.has(node.id) ? "selected" : ""}"
        data-table-node-id="${escapeAttribute(node.id)}">
        <td class="tree-column"><span class="tree-name">${escapeHtml(node.name)}</span></td>
        <td>${escapeHtml(node.code || "—")}</td><td>${escapeHtml(node.department || "—")}</td>
        <td>${formatNumber(node.vsm.cycleTime)}</td><td>${formatNumber(node.vsm.effectiveCapacity)}</td>
        <td>${formatNumber(node.labor.actual)}/${formatNumber(node.labor.required)}</td>
        <td>${formatNumber(node.vsm.yieldRate)}%</td>
        <td><button class="detail-toggle" data-table-action="toggle-quality">${node.qualityControls?.length || 0}</button></td>
        <td><button class="detail-toggle" data-table-action="toggle-materials">${node.materials?.length || 0}</button></td>
        <td><span class="table-status ${escapeAttribute(node.status)}">${escapeHtml(statusLabel(node.status))}</span></td>
      </tr>`;
    }).join("");
  }

  function click(event) {
    const row = event.target.closest("[data-table-node-id]");
    if (!row) return;
    store.updateEphemeral({ selectedNodeIds: new Set([row.dataset.tableNodeId]), selectedEdgeId: null });
  }

  function bind() {
    elements["process-table-body"]?.addEventListener("click", click, { signal: controller.signal });
    document.querySelectorAll("[data-view-mode]").forEach((button) =>
      button.addEventListener("click", () => store.updateEphemeral({ viewMode: button.dataset.viewMode }),
        { signal: controller.signal }));
  }
  return { bind, render, destroy: () => controller.abort() };
}
