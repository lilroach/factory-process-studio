export function currentGraph(state) {
  return state.project?.graphs?.find((graph) => graph.id === state.currentGraphId) ?? null;
}

export function currentNodes(state) {
  return state.project?.nodes?.filter((node) => node.graphId === state.currentGraphId) ?? [];
}

export function currentEdges(state) {
  return state.project?.edges?.filter((edge) => edge.graphId === state.currentGraphId) ?? [];
}

export function selectedNode(state) {
  const id = state.selectedNodeIds?.values().next().value;
  if (id === undefined) return null;
  return state.project?.nodes?.find((node) => node.id === id) ?? null;
}

export function selectedEdge(state) {
  if (state.selectedEdgeId === null || state.selectedEdgeId === undefined) return null;
  return state.project?.edges?.find((edge) => edge.id === state.selectedEdgeId) ?? null;
}
