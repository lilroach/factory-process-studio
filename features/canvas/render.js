import { evaluateFields } from "../../core/formula.js";
import { currentEdges, currentGraph, currentNodes } from "../../editor/selectors.js";
import {
  edgeDisplayLabel, escapeAttribute, escapeHtml, formatNumber, statusLabel
} from "../../ui/format.js";

export const FIELD_OPTIONS = [
  ["cycleTime", "週期時間"], ["changeoverTime", "換線時間"], ["waitTime", "等待時間"],
  ["wip", "在製品"], ["yieldRate", "良率"], ["effectiveCapacity", "有效產能"],
  ["machine", "機台"], ["labor", "人力"], ["quality", "品質"], ["materials", "物料耗材"]
];
const NODE_LABELS = {
  process: ["P", "工序"], inspection: ["Q", "品質檢驗"], inventory: ["I", "庫存"],
  supplier: ["S", "供應來源"], customer: ["C", "客戶需求"]
};

export function renderNodeCard(node, selectedFields, project, selected = false) {
  const [icon, typeLabel] = NODE_LABELS[node.type] || ["P", "工序"];
  const values = evaluateFields(node, project.propertyDefinitions || []);
  const metrics = {
    cycleTime: `${formatNumber(node.vsm.cycleTime)} 分`,
    changeoverTime: `${formatNumber(node.vsm.changeoverTime)} 分`,
    waitTime: `${formatNumber(node.vsm.waitTime)} 分`,
    wip: formatNumber(node.vsm.wip),
    yieldRate: `${formatNumber(node.vsm.yieldRate)}%`,
    effectiveCapacity: formatNumber(node.vsm.effectiveCapacity),
    machine: node.machine.name || "—",
    labor: `${formatNumber(node.labor.actual)}/${formatNumber(node.labor.required)}`,
    quality: `${node.qualityControls?.length || 0} 項`,
    materials: `${node.materials?.length || 0} 項`
  };
  return `<article class="node-card ${selected ? "selected" : ""}" data-node-id="${escapeAttribute(node.id)}"
    style="transform:translate(${node.position.x}px,${node.position.y}px)">
    <button class="port input" data-port="input" title="輸入"></button>
    <div class="node-card-header"><span class="node-type-icon ${escapeAttribute(node.type)}">${icon}</span>
      <div><strong>${escapeHtml(node.name)}</strong>
      <span>${escapeHtml(node.code || typeLabel)}${node.department ? ` / ${escapeHtml(node.department)}` : ""}</span></div>
      <span class="status-dot ${escapeAttribute(node.status)}" title="${escapeHtml(statusLabel(node.status))}"></span>
    </div>
    <div class="node-metrics">${selectedFields.map((key) => {
      const label = FIELD_OPTIONS.find(([id]) => id === key)?.[1] || key;
      const value = values[key] ?? metrics[key] ?? "—";
      return `<div class="node-metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong></div>`;
    }).join("")}</div>
    ${node.subflowId ? '<button class="subflow-button" data-open-subflow>開啟子流程 →</button>' : ""}
    <button class="port output" data-port="output" title="輸出"></button></article>`;
}

function nodeCenter(node) {
  return { x: node.position.x + 120, y: node.position.y + 65 };
}

function edgePath(start, end, rework = false) {
  const bend = Math.max(70, Math.abs(end.x - start.x) * 0.45);
  if (rework) return `M ${start.x} ${start.y} C ${start.x + bend} ${start.y + 100}, ${end.x - bend} ${end.y + 100}, ${end.x} ${end.y}`;
  return `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}`;
}

export function renderEdge(edge, nodes, selected = false) {
  const source = nodes.find((node) => node.id === edge.source);
  const target = nodes.find((node) => node.id === edge.target);
  if (!source || !target) return "";
  const start = { x: source.position.x + 240, y: source.position.y + 65 };
  const end = { x: target.position.x, y: target.position.y + 65 };
  const mid = nodeCenter({ position: { x: (start.x + end.x) / 2 - 120, y: (start.y + end.y) / 2 - 65 } });
  return `<g class="flow-edge ${escapeAttribute(edge.type)} ${selected ? "selected" : ""}" data-edge-id="${escapeAttribute(edge.id)}">
    <path d="${edgePath(start, end, edge.type === "rework")}"></path>
    <text class="edge-label" x="${mid.x}" y="${mid.y - 7}">${escapeHtml(edgeDisplayLabel(edge))}</text></g>`;
}

export function findNodeCard(nodeId, root = document) {
  return [...root.querySelectorAll("[data-node-id]")]
    .find((card) => card.dataset.nodeId === String(nodeId)) || null;
}

export function redrawEdgesFromDom(state, elements) {
  for (const node of currentNodes(state)) findNodeCard(node.id, elements["node-layer"]);
}

export function renderCanvas(state, elements) {
  if (!state?.project || !elements["node-layer"]) return;
  const graph = currentGraph(state);
  const nodes = currentNodes(state);
  const edges = currentEdges(state);
  const fields = state.project.displayPreferences?.fields || [];
  elements["graph-title"].textContent = graph?.name || "流程";
  elements["node-layer"].innerHTML = nodes.map((node) =>
    renderNodeCard(node, fields, state.project, state.selectedNodeIds.has(node.id))).join("");
  elements["edge-paths"].innerHTML = edges.map((edge) =>
    renderEdge(edge, nodes, state.selectedEdgeId === edge.id)).join("");
  elements["canvas-world"].style.transform =
    `translate(${state.viewport.x}px, ${state.viewport.y}px) scale(${state.viewport.zoom})`;
  elements["zoom-label"].textContent = `${Math.round(state.viewport.zoom * 100)}%`;
  redrawEdgesFromDom(state, elements);
}
