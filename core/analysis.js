export function analyzeGraph({ nodes, edges, projectParameters = {}, formulaErrors = {} }) {
  const normalEdges = edges.filter((edge) => edge.type !== "rework");
  const activeNodes = nodes.filter((node) => node.type !== "note");
  const processingTime = longestPath(activeNodes, normalEdges, (node) => number(node.vsm?.cycleTime));
  const transportationTime = normalEdges.reduce(
    (sum, edge) => sum + transportationMinutes(edge.transportation),
    0
  );
  const waitingTime =
    activeNodes.reduce((sum, node) => sum + number(node.vsm?.waitTime), 0) + transportationTime;
  const wip = activeNodes.reduce((sum, node) => sum + number(node.vsm?.wip), 0);
  const capacities = activeNodes
    .map((node) => ({ node, value: effectiveCapacity(node) }))
    .filter((entry) => entry.value > 0);
  const bottleneckEntry = capacities.toSorted((a, b) => a.value - b.value)[0] || null;
  const effectiveCapacityValue = bottleneckEntry?.value || 0;
  const yieldRate = round(
    activeNodes.reduce((result, node) => result * (number(node.vsm?.yieldRate, 100) / 100), 1) * 100,
    2
  );
  const leadTime = round(processingTime + waitingTime, 2);
  const valueAddedRatio = leadTime ? round((processingTime / leadTime) * 100, 2) : 0;
  const warnings = collectWarnings({
    nodes: activeNodes,
    edges,
    projectParameters,
    capacity: effectiveCapacityValue,
    yieldRate,
    formulaErrors
  });

  return {
    processingTime: round(processingTime, 2),
    transportationTime: round(transportationTime, 2),
    waitingTime: round(waitingTime, 2),
    leadTime,
    wip,
    effectiveCapacity: effectiveCapacityValue,
    yieldRate,
    valueAddedRatio,
    nonValueAddedRatio: round(100 - valueAddedRatio, 2),
    bottleneck: bottleneckEntry
      ? { nodeId: bottleneckEntry.node.id, name: bottleneckEntry.node.name, capacity: bottleneckEntry.value }
      : null,
    warnings
  };
}

function collectWarnings({ nodes, edges, projectParameters, capacity, yieldRate, formulaErrors }) {
  const warnings = [];
  const demand = number(projectParameters.demand);
  if (demand > 0 && capacity > 0 && capacity < demand) {
    warnings.push(warning("CAPACITY_BELOW_DEMAND", "error", `有效產能 ${capacity} 低於需求 ${demand}`));
  }
  if (number(projectParameters.targetYield) > 0 && yieldRate < number(projectParameters.targetYield)) {
    warnings.push(
      warning("YIELD_BELOW_TARGET", "warning", `整體良率 ${yieldRate}% 低於目標 ${projectParameters.targetYield}%`)
    );
  }
  for (const node of nodes) {
    if (!node.name?.trim()) warnings.push(warning("MISSING_REQUIRED", "warning", "工序名稱不可空白", node.id));
    if (number(node.labor?.actual) < number(node.labor?.required)) {
      warnings.push(warning("LABOR_SHORTAGE", "warning", `${node.name} 人力不足`, node.id));
    }
    if (node.machine?.status === "stopped") {
      warnings.push(warning("MACHINE_STOPPED", "error", `${node.name} 機台停機`, node.id));
    } else if (node.machine?.count > 0 && number(node.machine?.utilization, 100) < 50) {
      warnings.push(warning("LOW_UTILIZATION", "warning", `${node.name} 機台稼動率偏低`, node.id));
    }
    for (const material of node.materials || []) {
      if (number(material.stock) < number(material.safetyStock)) {
        warnings.push(warning("LOW_STOCK", "warning", `${node.name} 的 ${material.name || "物料"} 低於安全庫存`, node.id));
      }
    }
  }
  const incoming = new Set(edges.filter((edge) => edge.type !== "rework").map((edge) => edge.target));
  const outgoing = new Set(edges.filter((edge) => edge.type !== "rework").map((edge) => edge.source));
  if (nodes.length > 1) {
    for (const node of nodes) {
      if (!incoming.has(node.id) && !outgoing.has(node.id)) {
        warnings.push(warning("UNREACHABLE_NODE", "info", `${node.name} 尚未連接流程`, node.id));
      }
    }
  }
  for (const [field, message] of Object.entries(formulaErrors)) {
    warnings.push(warning("FORMULA_ERROR", "error", `${field}: ${message}`));
  }
  return warnings;
}

function longestPath(nodes, edges, weight) {
  if (!nodes.length) return 0;
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const incomingCount = new Map(nodes.map((node) => [node.id, 0]));
  const adjacency = new Map(nodes.map((node) => [node.id, []]));
  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
    adjacency.get(edge.source).push(edge.target);
    incomingCount.set(edge.target, incomingCount.get(edge.target) + 1);
  }
  const queue = nodes.filter((node) => incomingCount.get(node.id) === 0).map((node) => node.id);
  const distances = new Map(nodes.map((node) => [node.id, weight(node)]));
  while (queue.length) {
    const current = queue.shift();
    for (const target of adjacency.get(current)) {
      distances.set(target, Math.max(distances.get(target), distances.get(current) + weight(nodeMap.get(target))));
      incomingCount.set(target, incomingCount.get(target) - 1);
      if (incomingCount.get(target) === 0) queue.push(target);
    }
  }
  return Math.max(...distances.values());
}

function effectiveCapacity(node) {
  const explicit = number(node.vsm?.effectiveCapacity);
  if (explicit > 0) return explicit;
  const theoretical = number(node.machine?.theoreticalCapacity);
  const utilization = number(node.machine?.utilization, number(node.vsm?.utilization, 100));
  const count = Math.max(1, number(node.machine?.count, 1));
  return round(theoretical * count * (utilization / 100), 2);
}

function warning(code, severity, message, nodeId = null) {
  return { id: `${code}-${nodeId || message}`, code, severity, message, nodeId };
}

function number(value, fallback = 0) {
  const result = Number(value);
  return Number.isFinite(result) ? result : fallback;
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function transportationMinutes(transportation = {}) {
  const duration = number(transportation.duration);
  if (transportation.timeUnit === "hour") return duration * 60;
  if (transportation.timeUnit === "day") return duration * 1440;
  return duration;
}
