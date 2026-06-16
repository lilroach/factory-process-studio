export function buildTableRows(project) {
  const rows = [];
  const visitedGraphs = new Set();

  const appendGraph = (graphId, depth, parentNodeId) => {
    if (visitedGraphs.has(graphId)) return;
    visitedGraphs.add(graphId);
    const graphNodes = project.nodes.filter((node) => node.graphId === graphId);
    const graphEdges = project.edges.filter((edge) => edge.graphId === graphId && edge.type !== "rework");
    for (const node of orderGraphNodes(graphNodes, graphEdges)) {
      rows.push({ node, depth, parentNodeId, graphId });
      if (node.subflowId) appendGraph(node.subflowId, depth + 1, node.id);
    }
  };

  appendGraph(project.project.mainGraphId, 0, null);
  return rows;
}

export function orderGraphNodes(nodes, edges) {
  if (!edges.length) return positionOrder(nodes);
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const incoming = new Map(nodes.map((node) => [node.id, 0]));
  const adjacency = new Map(nodes.map((node) => [node.id, []]));

  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
    adjacency.get(edge.source).push(edge.target);
    incoming.set(edge.target, incoming.get(edge.target) + 1);
  }

  for (const targets of adjacency.values()) {
    targets.sort((left, right) => comparePosition(nodeMap.get(left), nodeMap.get(right)));
  }

  const queue = positionOrder(nodes.filter((node) => incoming.get(node.id) === 0));
  const result = [];
  const seen = new Set();
  while (queue.length) {
    const node = queue.shift();
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    result.push(node);
    for (const targetId of adjacency.get(node.id)) {
      incoming.set(targetId, incoming.get(targetId) - 1);
      if (incoming.get(targetId) === 0) {
        queue.push(nodeMap.get(targetId));
        queue.sort(comparePosition);
      }
    }
  }
  return [...result, ...positionOrder(nodes.filter((node) => !seen.has(node.id)))];
}

function positionOrder(nodes) {
  return [...nodes].sort(comparePosition);
}

function comparePosition(left, right) {
  return (left.position?.x || 0) - (right.position?.x || 0) || (left.position?.y || 0) - (right.position?.y || 0);
}
