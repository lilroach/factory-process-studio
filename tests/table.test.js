import test from "node:test";
import assert from "node:assert/strict";

import { buildTableRows } from "../core/table.js";

test("builds parent and nested subflow rows in process order", () => {
  const project = {
    project: { mainGraphId: "main" },
    graphs: [
      { id: "main", kind: "main", parentNodeId: null },
      { id: "sub-a", kind: "subflow", parentNodeId: "a" },
      { id: "sub-a1", kind: "subflow", parentNodeId: "a1" }
    ],
    nodes: [
      node("b", "main", "流程 B", 500),
      { ...node("a", "main", "流程 A", 100), subflowId: "sub-a" },
      { ...node("a2", "sub-a", "子流程 A2", 400) },
      { ...node("a1", "sub-a", "子流程 A1", 100), subflowId: "sub-a1" },
      node("a1x", "sub-a1", "孫流程 A1-X", 100)
    ],
    edges: [
      { graphId: "main", source: "a", target: "b", type: "sequence" },
      { graphId: "sub-a", source: "a1", target: "a2", type: "sequence" }
    ]
  };

  const rows = buildTableRows(project);

  assert.deepEqual(
    rows.map((row) => [row.node.id, row.depth, row.parentNodeId]),
    [
      ["a", 0, null],
      ["a1", 1, "a"],
      ["a1x", 2, "a1"],
      ["a2", 1, "a"],
      ["b", 0, null]
    ]
  );
});

test("falls back to node position when a graph has no connecting edges", () => {
  const project = {
    project: { mainGraphId: "main" },
    graphs: [{ id: "main", kind: "main", parentNodeId: null }],
    nodes: [node("right", "main", "右", 500), node("left", "main", "左", 100)],
    edges: []
  };

  assert.deepEqual(
    buildTableRows(project).map((row) => row.node.id),
    ["left", "right"]
  );
});

function node(id, graphId, name, x) {
  return {
    id,
    graphId,
    name,
    position: { x, y: 100 },
    qualityControls: [],
    materials: []
  };
}
