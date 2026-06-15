import { currentEdges, currentNodes } from "../../editor/selectors.js";
import { escapeAttribute, escapeHtml } from "../../ui/format.js";

export function createAnalysisFeature({ store, elements = {}, domain = {}, toast = () => {} } = {}) {
  const controller = new AbortController();

  function render(state = store?.getState?.()) {
    if (!state?.project || !elements["metric-strip"]) return;
    const nodes = currentNodes(state);
    const definitions = customDefinitions(state.project);
    const formulaErrors = {};
    for (const node of nodes) {
      const fields = domain.projectNodeFields
        ? domain.projectNodeFields(node, definitions)
        : flattenNodeFields(node, definitions);
      const evaluated = domain.evaluateFields?.(
        fields, definitions, state.project.projectParameters
      ) || { errors: {} };
      for (const [key, message] of Object.entries(evaluated.errors || {})) {
        formulaErrors[`${node.name}.${key}`] = message;
      }
    }
    const result = domain.analyzeGraph({
      nodes,
      edges: currentEdges(state),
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
    elements["metric-strip"].innerHTML = metrics.map(([label, value]) =>
      `<div class="dock-metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("");
    const errorCount = result.warnings.filter((item) => item.severity === "error").length;
    elements["warning-summary"].textContent = result.warnings.length
      ? `${result.warnings.length} 項警示${errorCount ? ` / ${errorCount} 項嚴重` : ""}`
      : "流程狀態正常";
    elements["warning-list"].innerHTML = result.warnings.length
      ? result.warnings.map((item) => `<button class="warning-item ${escapeAttribute(item.severity)}"
          data-warning-node="${escapeAttribute(item.nodeId || "")}">
          <span class="warning-dot"></span><span>${escapeHtml(item.message)}</span></button>`).join("")
      : '<div class="warning-item"><span class="warning-dot" style="background:var(--accent)"></span>目前沒有警示</div>';
    const processingWidth = result.leadTime ? (result.processingTime / result.leadTime) * 100 : 0;
    elements["time-bar"].innerHTML = `<span class="time-value processing" style="width:${processingWidth}%"></span>
      <span class="time-value waiting" style="width:${100 - processingWidth}%"></span>`;
    elements["time-legend"].innerHTML =
      `<span>增值 ${result.valueAddedRatio}%</span><span>非增值 ${result.nonValueAddedRatio}%</span>`;
  }

  function bind() {
    elements["analyze-button"]?.addEventListener("click", () => {
      render();
      toast("分析結果已更新");
    }, { signal: controller.signal });
    elements["dock-toggle"]?.addEventListener("click", () => {
      elements["analysis-detail"].hidden = !elements["analysis-detail"].hidden;
      elements["dock-toggle"].textContent =
        elements["analysis-detail"].hidden ? "分析摘要⌃" : "收合分析⌄";
    }, { signal: controller.signal });
    elements["warning-list"]?.addEventListener("click", (event) => {
      const id = event.target.closest("[data-warning-node]")?.dataset.warningNode;
      if (id) store.updateEphemeral({ selectedNodeIds: new Set([id]), selectedEdgeId: null });
    }, { signal: controller.signal });
  }
  return { bind, render, destroy: () => controller.abort() };
}

function customDefinitions(project) {
  return (project.propertyDefinitions || []).filter((definition) => !definition.system)
    .map((definition) => ({ ...definition, label: definition.name || definition.key }));
}

function flattenNodeFields(node, definitions) {
  const defectRates = (node.qualityControls || []).map((item) => Number(item.defectRate || 0));
  return {
    ...node.vsm,
    ...Object.fromEntries(definitions.map((definition) => [
      definition.key, node.propertyValues[definition.id]
    ])),
    machineCount: node.machine.count,
    machineUtilization: node.machine.utilization,
    machineStopped: node.machine.status === "stopped",
    requiredLabor: node.labor.required,
    actualLabor: node.labor.actual,
    defectRate: defectRates.length ? Math.max(...defectRates) : 0,
    qualityControlCount: (node.qualityControls || []).length
  };
}
