import test from "node:test";
import assert from "node:assert/strict";

import { analyzeGraph } from "../core/analysis.js";

test("calculates sequential VSM totals and bottleneck", () => {
  const nodes = [
    node("a", "裁切", { cycleTime: 4, waitTime: 20, wip: 10, yieldRate: 98, effectiveCapacity: 120 }),
    node("b", "組裝", { cycleTime: 6, waitTime: 15, wip: 5, yieldRate: 95, effectiveCapacity: 80 })
  ];
  const edges = [{ source: "a", target: "b", type: "sequence" }];

  const result = analyzeGraph({ nodes, edges, projectParameters: { demand: 100, targetYield: 95 } });

  assert.equal(result.processingTime, 10);
  assert.equal(result.waitingTime, 35);
  assert.equal(result.leadTime, 45);
  assert.equal(result.wip, 15);
  assert.equal(result.effectiveCapacity, 80);
  assert.equal(result.yieldRate, 93.1);
  assert.equal(result.bottleneck.nodeId, "b");
  assert.ok(result.warnings.some((warning) => warning.code === "CAPACITY_BELOW_DEMAND"));
});

test("uses the longest required parallel branch for lead time", () => {
  const nodes = [
    node("start", "開始", { cycleTime: 1 }),
    node("a", "A路徑", { cycleTime: 8 }),
    node("b", "B路徑", { cycleTime: 5 }),
    node("join", "匯流", { cycleTime: 2 })
  ];
  const edges = [
    { source: "start", target: "a", type: "parallel" },
    { source: "start", target: "b", type: "parallel" },
    { source: "a", target: "join", type: "merge" },
    { source: "b", target: "join", type: "merge" }
  ];

  const result = analyzeGraph({ nodes, edges, projectParameters: {} });
  assert.equal(result.processingTime, 11);
});

test("reports staffing, stock and machine warnings", () => {
  const nodes = [
    {
      ...node("a", "加工", { cycleTime: 2 }),
      labor: { required: 3, actual: 2 },
      machine: { status: "stopped", utilization: 40 },
      materials: [{ name: "刀具", stock: 2, safetyStock: 5 }]
    }
  ];

  const result = analyzeGraph({ nodes, edges: [], projectParameters: {} });
  const codes = result.warnings.map((warning) => warning.code);
  assert.ok(codes.includes("LABOR_SHORTAGE"));
  assert.ok(codes.includes("MACHINE_STOPPED"));
  assert.ok(codes.includes("LOW_STOCK"));
});

test("adds transportation duration to waiting and lead time", () => {
  const nodes = [
    node("a", "裁切", { cycleTime: 4, waitTime: 5 }),
    node("b", "組裝", { cycleTime: 6, waitTime: 10 })
  ];
  const edges = [
    {
      source: "a",
      target: "b",
      type: "sequence",
      transportation: { method: "forklift", duration: 0.5, timeUnit: "hour" }
    }
  ];

  const result = analyzeGraph({ nodes, edges, projectParameters: {} });

  assert.equal(result.processingTime, 10);
  assert.equal(result.transportationTime, 30);
  assert.equal(result.waitingTime, 45);
  assert.equal(result.leadTime, 55);
});

function node(id, name, vsm) {
  return {
    id,
    name,
    graphId: "main",
    vsm: {
      cycleTime: 0,
      waitTime: 0,
      wip: 0,
      yieldRate: 100,
      effectiveCapacity: 0,
      ...vsm
    },
    labor: {},
    machine: {},
    materials: []
  };
}
