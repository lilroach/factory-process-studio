import { currentEdges, currentNodes } from "../../editor/selectors.js";
import { escapeAttribute, escapeHtml, formatNumber } from "../../ui/format.js";

export function createAnalysisFeature({ store, elements = {}, domain = {}, toast = () => {} } = {}) {
  const controller = new AbortController();
  function render(state = store?.getState?.()) {
    if (!state?.project || !elements["metric-strip"]) return;
    const result = domain.analyzeGraph({
      nodes: currentNodes(state), edges: currentEdges(state),
      projectParameters: state.project.projectParameters
    });
    const metrics = [
      ["總工序", currentNodes(state).length], ["總週期", `${formatNumber(result.processingTime)} 分`],
      ["總等待", `${formatNumber(result.waitingTime)} 分`], ["整體良率", `${formatNumber(result.yieldRate)}%`]
    ];
    elements["metric-strip"].innerHTML = metrics.map(([label, value]) =>
      `<div class="dock-metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("");
    elements["warning-summary"].textContent = `${result.warnings.length} 項警示`;
    elements["warning-list"].innerHTML = result.warnings.map((item) =>
      `<button data-warning-node="${escapeAttribute(item.nodeId || "")}"><span class="warning-dot"></span><span>${escapeHtml(item.message)}</span></button>`).join("");
  }
  function bind() {
    elements["analyze-button"]?.addEventListener("click", () => { render(); toast("分析結果已更新"); },
      { signal: controller.signal });
    elements["dock-toggle"]?.addEventListener("click", () => {
      elements["analysis-detail"].hidden = !elements["analysis-detail"].hidden;
      elements["dock-toggle"].textContent = elements["analysis-detail"].hidden ? "分析摘要⌃" : "收合分析⌄";
    }, { signal: controller.signal });
    elements["warning-list"]?.addEventListener("click", (event) => {
      const id = event.target.closest("[data-warning-node]")?.dataset.warningNode;
      if (id) store.updateEphemeral({ selectedNodeIds: new Set([id]), selectedEdgeId: null });
    }, { signal: controller.signal });
  }
  return { bind, render, destroy: () => controller.abort() };
}
