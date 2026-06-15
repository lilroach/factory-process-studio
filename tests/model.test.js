import test from "node:test";
import assert from "node:assert/strict";

import {
  addEdge,
  addNode,
  createProject,
  createSubflow,
  deserializeProject,
  migrateProject,
  reconnectEdge,
  serializeProject,
  updateNode,
  validateProject
} from "../core/model.js";
import {
  addPropertyDefinition,
  deactivateProperty,
  updatePropertyDefinition
} from "../core/properties.js";

function createLegacyProjectFixture() {
  return {
    schemaVersion: 1,
    project: {
      id: "legacy-project",
      name: "舊版流程",
      product: "Legacy",
      version: "1.0",
      mainGraphId: "legacy-main",
      lastOpenedAt: "2025-01-02T03:04:05.000Z"
    },
    projectParameters: {
      demand: 100,
      targetYield: 95,
      shiftMinutes: 480,
      quantityUnit: "件",
      timeUnit: "分鐘"
    },
    customFieldDefinitions: [],
    graphs: [{ id: "legacy-main", name: "主流程", kind: "main", parentNodeId: null }],
    nodes: [
      {
        id: "legacy-node",
        graphId: "legacy-main",
        type: "process",
        name: "檢驗",
        code: "",
        department: "",
        description: "",
        status: "active",
        position: { x: 320, y: 180 },
        vsm: { cycleTime: 4 },
        machine: {},
        labor: {},
        quality: { item: "尺寸", method: "卡尺", defectRate: 3 },
        materials: [],
        customValues: {},
        subflowId: null
      },
      {
        id: "legacy-node-2",
        graphId: "legacy-main",
        type: "process",
        name: "包裝",
        position: { x: 520, y: 180 },
        vsm: {},
        machine: {},
        labor: {},
        qualityControls: [],
        materials: [],
        customValues: {},
        subflowId: null
      }
    ],
    edges: [
      {
        id: "legacy-edge",
        graphId: "legacy-main",
        source: "legacy-node",
        target: "legacy-node-2",
        type: "sequence"
      }
    ],
    displayPreferences: { fields: [], graphViews: {} },
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-02T03:04:05.000Z"
  };
}

test("creates schema v2 projects with shared property definitions", () => {
  const project = createProject({ name: "馬達產線", product: "M-100" });

  assert.equal(project.schemaVersion, 2);
  assert.equal(project.project.name, "馬達產線");
  assert.equal(project.graphs.length, 1);
  assert.equal(project.graphs[0].kind, "main");
  assert.ok(project.propertyDefinitions.some((item) => item.id === "system:vsm.cycleTime"));
  assert.deepEqual(project.people, []);
  assert.equal("customFieldDefinitions" in project, false);
});

test("rejects cycles on normal edges but allows controlled rework edges", () => {
  let project = createProject({ name: "測試流程" });
  project = addNode(project, project.graphs[0].id, { id: "a", name: "A" });
  project = addNode(project, project.graphs[0].id, { id: "b", name: "B" });
  project = addEdge(project, project.graphs[0].id, {
    source: "a",
    target: "b",
    type: "sequence"
  });

  assert.throws(
    () =>
      addEdge(project, project.graphs[0].id, {
        source: "b",
        target: "a",
        type: "sequence"
      }),
    /循環/
  );

  const withRework = addEdge(project, project.graphs[0].id, {
    source: "b",
    target: "a",
    type: "rework",
    rework: { reason: "尺寸不符", condition: "defectRate > 2", maxAttempts: 2 }
  });
  assert.equal(withRework.edges.at(-1).type, "rework");
});

test("creates one independent subflow per node", () => {
  let project = createProject({ name: "主流程" });
  const graphId = project.graphs[0].id;
  project = addNode(project, graphId, { id: "assembly", name: "組裝" });
  project = createSubflow(project, "assembly");

  const node = project.nodes.find((item) => item.id === "assembly");
  assert.ok(node.subflowId);
  assert.equal(project.graphs.find((graph) => graph.id === node.subflowId).kind, "subflow");
  assert.throws(() => createSubflow(project, "assembly"), /已有子流程/);
});

test("round trips project JSON without losing graph positions", () => {
  let project = createProject({ name: "匯出測試" });
  project = addNode(project, project.graphs[0].id, {
    name: "裁切",
    position: { x: 320, y: 180 }
  });
  project.propertyDefinitions.push({
    id: "property-roundtrip",
    key: "workNote",
    name: "Work note",
    description: "",
    group: "custom",
    type: "text",
    required: false,
    active: true,
    system: false,
    defaultValue: null,
    display: { card: false, table: true, inspector: true },
    order: 1,
    config: {}
  });
  project.nodes[0].propertyValues["property-roundtrip"] = "保留";

  const restored = deserializeProject(serializeProject(project));
  assert.deepEqual(restored.nodes[0].position, { x: 320, y: 180 });
  assert.equal(restored.project.name, "匯出測試");
  assert.equal(restored.nodes[0].propertyValues["property-roundtrip"], "保留");
  assert.equal(restored.schemaVersion, 2);
});

test("rejects unsupported future schema versions", () => {
  const project = createProject({ name: "未來格式" });
  project.schemaVersion = 99;

  assert.throws(() => deserializeProject(JSON.stringify(project)), /不支援的格式版本/);
});

test("stores multiple quality control records on a node", () => {
  let project = createProject({ name: "多重品管" });
  project = addNode(project, project.graphs[0].id, {
    name: "組裝",
    qualityControls: [
      { item: "外觀", method: "目視", defectRate: 1 },
      { item: "扭力", method: "扭力計", defectRate: 2 }
    ]
  });

  assert.equal(project.nodes[0].qualityControls.length, 2);
  assert.equal(project.nodes[0].qualityControls[1].item, "扭力");
});

test("migrates a real schema v1 fixture including quality and transportation", () => {
  const restored = deserializeProject(JSON.stringify(createLegacyProjectFixture()));

  assert.equal(restored.schemaVersion, 2);
  assert.equal(restored.nodes[1].status, "active");
  assert.equal(restored.nodes[0].qualityControls.length, 1);
  assert.equal(restored.nodes[0].qualityControls[0].item, "尺寸");
  assert.equal("quality" in restored.nodes[0], false);
  assert.deepEqual(restored.edges[0].transportation, {
    method: "",
    duration: 0,
    timeUnit: "minute",
    distance: 0,
    distanceUnit: "meter",
    batchSize: 0,
    owner: "",
    notes: ""
  });
});

test("does not silently normalize unknown legacy node status", () => {
  const legacy = createLegacyProjectFixture();
  legacy.nodes[0].status = "legacy-running";

  assert.throws(
    () => deserializeProject(JSON.stringify(legacy)),
    /nodes\[0\]\.status/i
  );
});

test("stores product transportation settings on an edge", () => {
  let project = createProject({ name: "運送設定" });
  const graphId = project.graphs[0].id;
  project = addNode(project, graphId, { id: "a", name: "A" });
  project = addNode(project, graphId, { id: "b", name: "B" });
  project = addEdge(project, graphId, {
    source: "a",
    target: "b",
    transportation: {
      method: "agv",
      duration: 12,
      timeUnit: "minute",
      distance: 80,
      distanceUnit: "meter",
      batchSize: 20,
      owner: "物流課",
      notes: "每批配送"
    }
  });

  assert.equal(project.edges[0].transportation.method, "agv");
  assert.equal(project.edges[0].transportation.duration, 12);
  assert.equal(project.edges[0].transportation.owner, "物流課");
});

test("migrates legacy custom definitions and values without mutating input", () => {
  const legacy = createLegacyProjectFixture();
  legacy.customFieldDefinitions = [
    {
      id: "legacy-field",
      key: "temperature",
      label: "溫度",
      type: "percentage",
      formula: "cycleTime * 2",
      visibleWhen: "cycleTime > 0",
      config: { unit: "celsius", precision: 1 }
    },
    { id: "bad legacy id!", key: "approved", label: "核准", type: "boolean" }
  ];
  legacy.nodes[0].customValues = { temperature: 80, approved: true };
  const snapshot = structuredClone(legacy);

  const restored = migrateProject(legacy);
  const temperature = restored.propertyDefinitions.find((item) => item.key === "temperature");
  const approved = restored.propertyDefinitions.find((item) => item.key === "approved");

  assert.equal(restored.schemaVersion, 2);
  assert.equal(temperature.id, "legacy-field");
  assert.equal(temperature.type, "number");
  assert.equal(temperature.formula, "cycleTime * 2");
  assert.equal(temperature.visibleWhen, "cycleTime > 0");
  assert.deepEqual(temperature.config, { unit: "celsius", precision: 1 });
  assert.match(approved.id, /^[A-Za-z0-9][A-Za-z0-9:_-]{7,}$/);
  assert.equal(approved.type, "checkbox");
  assert.equal(restored.nodes[0].propertyValues[temperature.id], 80);
  assert.equal(restored.nodes[0].propertyValues[approved.id], true);
  assert.equal("customValues" in restored.nodes[0], false);
  assert.equal("customFieldDefinitions" in restored, false);
  assert.deepEqual(legacy, snapshot);
  assert.deepEqual(migrateProject(legacy), restored);
});

test("rejects invalid or duplicate legacy custom keys instead of dropping values", () => {
  for (const definitions of [
    [{ id: "legacy-one", key: "not valid", label: "Invalid", type: "text" }],
    [
      { id: "legacy-one", key: "sameKey", label: "First", type: "text" },
      { id: "legacy-two", key: "sameKey", label: "Second", type: "number" }
    ]
  ]) {
    const legacy = createLegacyProjectFixture();
    legacy.customFieldDefinitions = definitions;
    assert.throws(() => migrateProject(legacy), /migration|key|duplicate/i);
  }
});

test("adds node property storage and preserves createdAt when updating", () => {
  let project = createProject({ name: "節點時間" });
  project = addNode(project, project.graphs[0].id, { id: "timed-node" });
  const createdAt = project.nodes[0].createdAt;
  project.nodes[0].updatedAt = "2000-01-01T00:00:00.000Z";

  project = updateNode(project, "timed-node", { name: "已更新" });

  assert.deepEqual(project.nodes[0].propertyValues, {});
  assert.equal(project.nodes[0].createdAt, createdAt);
  assert.notEqual(project.nodes[0].updatedAt, "2000-01-01T00:00:00.000Z");
});

test("validates v2 project structure and property definitions", () => {
  const project = createProject({ name: "驗證" });
  assert.equal(validateProject(project), true);

  const invalidPeople = structuredClone(project);
  invalidPeople.people = null;
  assert.throws(() => validateProject(invalidPeople), /people/i);

  for (const key of ["graphs", "edges"]) {
    const invalidCollection = structuredClone(project);
    invalidCollection[key] = [null];
    assert.throws(() => validateProject(invalidCollection), new RegExp(key, "i"));
  }

  const invalidValues = addNode(project, project.graphs[0].id, { id: "invalid-values" });
  invalidValues.nodes[0].propertyValues = [];
  assert.throws(() => validateProject(invalidValues), /propertyValues/i);

  const invalidDefinition = structuredClone(project);
  invalidDefinition.propertyDefinitions.find((item) => item.id === "system:vsm.cycleTime").type = "text";
  assert.throws(() => validateProject(invalidDefinition), /system|built-in|type/i);
});

test("rejects missing required system definitions during validation and deserialization", () => {
  const emptyDefinitions = createProject({ name: "空定義" });
  emptyDefinitions.propertyDefinitions = [];
  assert.throws(() => validateProject(emptyDefinitions), /propertyDefinitions|system/i);

  const missingSystem = createProject({ name: "缺系統定義" });
  missingSystem.propertyDefinitions = missingSystem.propertyDefinitions.filter(
    (item) => item.id !== "system:vsm.cycleTime"
  );
  assert.throws(() => validateProject(missingSystem), /system:vsm\.cycleTime/);
  assert.throws(() => deserializeProject(JSON.stringify(missingSystem)), /system:vsm\.cycleTime/);

  for (const [field, value] of [
    ["key", "changedCycleTime"],
    ["type", "text"],
    ["path", "vsm.waitTime"],
    ["system", false]
  ]) {
    const changedSystem = createProject({ name: `修改 ${field}` });
    changedSystem.propertyDefinitions.find((item) => item.id === "system:vsm.cycleTime")[field] = value;
    assert.throws(() => validateProject(changedSystem), /system:vsm\.cycleTime|system|built-in/i);
  }
});

test("validates project identity and main graph references", () => {
  for (const field of ["id", "name", "mainGraphId"]) {
    const project = createProject({ name: "專案欄位" });
    project.project[field] = "";
    assert.throws(() => validateProject(project), new RegExp(`project\\.${field}`, "i"));
  }

  const danglingMainGraph = createProject({ name: "主流程參照" });
  danglingMainGraph.project.mainGraphId = "missing-graph";
  assert.throws(() => validateProject(danglingMainGraph), /project\.mainGraphId|missing-graph/i);
});

test("validates graph and node structure with locatable field errors", () => {
  for (const [field, value, pattern] of [
    ["id", "", /graphs\[0\]\.id/i],
    ["name", "", /graphs\[0\]\.name/i],
    ["kind", "other", /graphs\[0\]\.kind/i]
  ]) {
    const invalidGraph = createProject({ name: "圖結構" });
    invalidGraph.graphs[0][field] = value;
    assert.throws(() => validateProject(invalidGraph), pattern);
  }
});

test("validates main and subflow graph relationship integrity", () => {
  let valid = createProject({ name: "子流程關係" });
  valid = addNode(valid, valid.graphs[0].id, { id: "parent-node", name: "母工序" });
  valid = createSubflow(valid, "parent-node");
  assert.equal(validateProject(valid), true);

  const subflowId = valid.nodes[0].subflowId;
  const invalidCases = [
    [
      "mainGraphId points to subflow",
      (project) => {
        project.project.mainGraphId = subflowId;
      },
      /project\.mainGraphId.*main/i
    ],
    [
      "duplicate main graph",
      (project) => {
        const graph = project.graphs.find((item) => item.id === subflowId);
        graph.kind = "main";
        graph.parentNodeId = null;
      },
      /graphs.*exactly one main/i
    ],
    [
      "main graph parent",
      (project) => {
        project.graphs.find((graph) => graph.kind === "main").parentNodeId = "parent-node";
      },
      /parentNodeId.*main/i
    ],
    [
      "dangling subflow parent",
      (project) => {
        project.graphs.find((graph) => graph.id === subflowId).parentNodeId = "missing-node";
      },
      /parentNodeId.*missing-node/i
    ],
    [
      "node subflow mismatch",
      (project) => {
        project.nodes[0].subflowId = "missing-subflow";
      },
      /subflowId|missing-subflow/i
    ],
    [
      "graph parent mismatch",
      (project) => {
        project.graphs.find((graph) => graph.id === subflowId).parentNodeId = "other-parent";
        project.nodes.push({
          ...structuredClone(project.nodes[0]),
          id: "other-parent",
          name: "其他母工序",
          subflowId: null
        });
      },
      /parentNodeId|subflowId/i
    ]
  ];

  for (const [label, mutate, pattern] of invalidCases) {
    const invalid = structuredClone(valid);
    mutate(invalid);
    assert.throws(() => validateProject(invalid), pattern, label);
  }
});

test("rejects malformed nodes and dangling node graph references", () => {
  let project = createProject({ name: "節點結構" });
  project = addNode(project, project.graphs[0].id, { id: "node-1" });

  const invalidCases = [
    ["id", "", /nodes\[0\]\.id/i],
    ["graphId", "", /nodes\[0\]\.graphId/i],
    ["type", "", /nodes\[0\]\.type/i],
    ["name", "", /nodes\[0\]\.name/i],
    ["status", undefined, /nodes\[0\]\.status/i],
    ["status", '<img src=x onerror="alert(1)">', /nodes\[0\]\.status/i],
    ["position", { x: Number.NaN, y: 0 }, /nodes\[0\]\.position\.x/i],
    ["vsm", [], /nodes\[0\]\.vsm/i],
    ["machine", null, /nodes\[0\]\.machine/i],
    ["labor", "invalid", /nodes\[0\]\.labor/i],
    ["qualityControls", {}, /nodes\[0\]\.qualityControls/i],
    ["materials", {}, /nodes\[0\]\.materials/i],
    ["propertyValues", [], /nodes\[0\]\.propertyValues/i],
    ["createdAt", "2026-06-15T00:00:00", /nodes\[0\]\.createdAt/i],
    ["createdAt", "2026-02-30T00:00:00.000Z", /nodes\[0\]\.createdAt/i],
    ["updatedAt", "not-a-date", /nodes\[0\]\.updatedAt/i]
  ];
  for (const [field, value, pattern] of invalidCases) {
    const invalid = structuredClone(project);
    invalid.nodes[0][field] = value;
    assert.throws(() => validateProject(invalid), pattern);
  }

  const danglingGraph = structuredClone(project);
  danglingGraph.nodes[0].graphId = "missing-graph";
  assert.throws(() => validateProject(danglingGraph), /nodes\[0\]\.graphId|missing-graph/i);
});

test("deserialization reports malformed v2 nodes through project validation", () => {
  const project = createProject({ name: "反序列化驗證" });
  project.nodes = [null];

  assert.throws(() => deserializeProject(JSON.stringify(project)), /nodes\[0\]/i);
});

test("deserialization does not mask null node or edge collections", () => {
  for (const field of ["nodes", "edges"]) {
    const project = createProject({ name: "集合驗證" });
    project[field] = null;
    assert.throws(() => deserializeProject(JSON.stringify(project)), new RegExp(field, "i"));
  }
});

test("validates people records and unique IDs", () => {
  const invalidPeople = [
    [null, /people\[0\]/i],
    [{ id: "", name: "No ID" }, /people\[0\]\.id/i],
    [{ id: "person-1", name: "" }, /people\[0\]\.name/i]
  ];
  for (const [person, pattern] of invalidPeople) {
    const project = createProject({ name: "人員" });
    project.people = [person];
    assert.throws(() => validateProject(project), pattern);
  }

  const duplicate = createProject({ name: "重複人員" });
  duplicate.people = [
    { id: "person-1", name: "甲" },
    { id: "person-1", name: "乙", role: "owner", active: true }
  ];
  assert.throws(() => validateProject(duplicate), /people\[1\]\.id|duplicate/i);
});

test("allows presentation customization on required system definitions", () => {
  const project = createProject({ name: "系統欄位顯示" });
  const cycleTime = project.propertyDefinitions.find((item) => item.id === "system:vsm.cycleTime");
  cycleTime.name = "節拍";
  cycleTime.config.unit = "second";
  cycleTime.display.card = true;
  cycleTime.order = 999;

  assert.equal(validateProject(project), true);
});

test("rejects duplicate definition IDs and keys", () => {
  for (const field of ["id", "key"]) {
    const project = createProject({ name: "重複定義" });
    const duplicate = structuredClone(project.propertyDefinitions.at(-1));
    duplicate.id = "property-duplicate";
    duplicate.key = "duplicateKey";
    duplicate.system = false;
    delete duplicate.path;
    duplicate[field] = project.propertyDefinitions[0][field];
    project.propertyDefinitions.push(duplicate);
    assert.throws(() => validateProject(project), /propertyDefinitions|already exists/i);
  }
});

test("rejects dangling edge references and unknown custom property values", () => {
  let project = createProject({ name: "參照驗證" });
  const graphId = project.graphs[0].id;
  project = addNode(project, graphId, { id: "a" });
  project = addNode(project, graphId, { id: "b" });
  project = addEdge(project, graphId, { id: "edge-1", source: "a", target: "b" });

  for (const field of ["id", "graphId", "source", "target", "type"]) {
    const invalid = structuredClone(project);
    invalid.edges[0][field] = "";
    assert.throws(() => validateProject(invalid), new RegExp(`edges\\[0\\]\\.${field}`, "i"));
  }

  for (const [field, value, pattern] of [
    ["graphId", "missing-graph", /edges\[0\]\.graphId/i],
    ["source", "missing-node", /edges\[0\]\.source/i],
    ["target", "missing-node", /edges\[0\]\.target/i]
  ]) {
    const invalid = structuredClone(project);
    invalid.edges[0][field] = value;
    assert.throws(() => validateProject(invalid), pattern);
  }

  const unknownProperty = structuredClone(project);
  unknownProperty.nodes[0].propertyValues["property-missing"] = "lost";
  assert.throws(() => validateProject(unknownProperty), /nodes\[0\]\.propertyValues.*property-missing/i);
});

test("allows only custom property IDs in node propertyValues", () => {
  let project = createProject({ name: "系統值儲存" });
  project = addNode(project, project.graphs[0].id, { id: "node-1" });
  project.nodes[0].propertyValues["system:vsm.cycleTime"] = 12;

  assert.throws(
    () => validateProject(project),
    /nodes\[0\]\.propertyValues.*system:vsm\.cycleTime|system/i
  );
});

test("validates person property references while allowing inactive people", () => {
  let valid = createProject({ name: "人員屬性" });
  valid.people = [{ id: "person-1", name: "王小明", active: false }];
  valid = addPropertyDefinition(valid, {
    id: "property-person-owner",
    key: "processOwner",
    name: "Process owner",
    type: "person"
  });
  valid = addNode(valid, valid.graphs[0].id, {
    id: "node-1",
    propertyValues: { "property-person-owner": "person-1" }
  });

  assert.equal(validateProject(valid), true);

  const dangling = structuredClone(valid);
  dangling.nodes[0].propertyValues["property-person-owner"] = "person-missing";
  assert.throws(
    () => validateProject(dangling),
    /nodes\[0\]\.propertyValues.*property-person-owner.*person-missing/i
  );
});

test("validates person defaults and structured system person values", () => {
  let valid = createProject({ name: "人員預設值" });
  valid.people = [{ id: "person-1", name: "王小明", active: false }];
  valid = addPropertyDefinition(valid, {
    id: "property-default-owner",
    key: "defaultOwner",
    name: "Default owner",
    type: "person",
    defaultValue: "person-1"
  });
  valid = addNode(valid, valid.graphs[0].id, {
    id: "node-1",
    labor: { owner: "person-1" }
  });
  assert.equal(validateProject(valid), true);

  const danglingDefault = structuredClone(valid);
  danglingDefault.propertyDefinitions.find((item) => item.id === "property-default-owner").defaultValue =
    "person-missing";
  assert.throws(
    () => validateProject(danglingDefault),
    /propertyDefinitions.*property-default-owner.*person-missing/i
  );

  const danglingSystem = structuredClone(valid);
  danglingSystem.nodes[0].labor.owner = "person-missing";
  assert.throws(
    () => validateProject(danglingSystem),
    /nodes\[0\].*system:labor\.owner.*person-missing/i
  );

  for (const empty of ["", null, undefined]) {
    const emptyOwner = structuredClone(valid);
    emptyOwner.nodes[0].labor.owner = empty;
    assert.equal(validateProject(emptyOwner), true);
  }
});

test("validates built-in values from canonical node paths", () => {
  let project = createProject({ name: "系統欄位值" });
  project = addNode(project, project.graphs[0].id, { id: "node-1" });

  for (const field of ["createdAt", "updatedAt"]) {
    const missing = structuredClone(project);
    delete missing.nodes[0][field];
    assert.throws(() => validateProject(missing), new RegExp(`nodes\\[0\\]\\.${field}`, "i"));
  }

  for (const value of ["12", Number.POSITIVE_INFINITY]) {
    const invalid = structuredClone(project);
    invalid.nodes[0].vsm.cycleTime = value;
    assert.throws(
      () => validateProject(invalid),
      /nodes\[0\]\.vsm\.cycleTime.*system:vsm\.cycleTime|number/i
    );
  }
});

test("validates quality controls and materials records", () => {
  let project = createProject({ name: "結構化節點資料" });
  project = addNode(project, project.graphs[0].id, { id: "node-1" });

  const cases = [
    ["qualityControls", [null], /nodes\[0\]\.qualityControls\[0\]/i],
    ["qualityControls", [{ id: "qc-1", sampleSize: Number.NaN }], /sampleSize/i],
    ["qualityControls", [{ id: "qc-1", defectRate: Number.POSITIVE_INFINITY }], /defectRate/i],
    ["materials", [null], /nodes\[0\]\.materials\[0\]/i],
    ["materials", [{ id: "material-1", usage: Number.NaN }], /usage/i],
    ["materials", [{ id: "material-1", lossRate: Number.POSITIVE_INFINITY }], /lossRate/i],
    ["materials", [{ id: "material-1", stock: Number.NaN }], /stock/i],
    ["materials", [{ id: "material-1", safetyStock: Number.NaN }], /safetyStock/i]
  ];
  for (const [field, value, pattern] of cases) {
    const invalid = structuredClone(project);
    invalid.nodes[0][field] = value;
    assert.throws(() => validateProject(invalid), pattern);
  }
});

test("validates edge type transportation and rework records", () => {
  let project = createProject({ name: "連線結構" });
  const graphId = project.graphs[0].id;
  project = addNode(project, graphId, { id: "a" });
  project = addNode(project, graphId, { id: "b" });
  project = addEdge(project, graphId, { id: "edge-1", source: "a", target: "b" });

  const invalidType = structuredClone(project);
  invalidType.edges[0].type = "unknown";
  assert.throws(() => validateProject(invalidType), /edges\[0\]\.type/i);

  for (const [transportation, pattern] of [
    [null, /edges\[0\]\.transportation/i],
    [{ duration: Number.NaN, distance: 0, batchSize: 0 }, /duration/i],
    [{ duration: 0, distance: Number.POSITIVE_INFINITY, batchSize: 0 }, /distance/i],
    [{ duration: 0, distance: 0, batchSize: Number.NaN }, /batchSize/i]
  ]) {
    const invalid = structuredClone(project);
    invalid.edges[0].transportation = transportation;
    assert.throws(() => validateProject(invalid), pattern);
  }

  const invalidRework = structuredClone(project);
  invalidRework.edges[0].type = "rework";
  invalidRework.edges[0].rework = {
    reason: "瑕疵",
    condition: "defectRate > 1",
    maxAttempts: 0
  };
  assert.throws(() => validateProject(invalidRework), /edges\[0\]\.rework\.maxAttempts/i);

  for (const field of ["reason", "condition"]) {
    const missing = structuredClone(project);
    missing.edges[0].type = "rework";
    missing.edges[0].rework = {
      reason: "瑕疵",
      condition: "defectRate > 1",
      maxAttempts: 2,
      [field]: ""
    };
    assert.throws(() => validateProject(missing), new RegExp(`edges\\[0\\]\\.rework\\.${field}`, "i"));
  }
});

test("deserialization reports malformed structured records through validation", () => {
  let project = createProject({ name: "結構反序列化" });
  const graphId = project.graphs[0].id;
  project = addNode(project, graphId, { id: "a" });
  project = addNode(project, graphId, { id: "b" });
  project = addEdge(project, graphId, { source: "a", target: "b" });

  const invalidQuality = structuredClone(project);
  invalidQuality.nodes[0].qualityControls = [null];
  assert.throws(
    () => deserializeProject(JSON.stringify(invalidQuality)),
    /nodes\[0\]\.qualityControls\[0\]/i
  );

  const invalidTransportation = structuredClone(project);
  invalidTransportation.edges[0].transportation = null;
  assert.throws(
    () => deserializeProject(JSON.stringify(invalidTransportation)),
    /edges\[0\]\.transportation/i
  );
});

test("migrates legacy labor owner names into deterministic project people", () => {
  const legacy = createLegacyProjectFixture();
  legacy.people = [{ id: "existing-person", name: "既有人員", active: false }];
  legacy.nodes[0].labor.owner = " 王小明 ";
  legacy.nodes[1].labor.owner = "王小明";
  legacy.nodes.push({
    ...structuredClone(legacy.nodes[1]),
    id: "legacy-node-3",
    name: "既有人員節點",
    labor: { owner: "既有人員" }
  });

  const first = migrateProject(legacy);
  const second = migrateProject(legacy);
  const migratedPerson = first.people.find((person) => person.name === "王小明");

  assert.ok(migratedPerson);
  assert.match(migratedPerson.id, /^legacy-person-[a-f0-9]{8}$/);
  assert.equal(migratedPerson.role, "owner");
  assert.equal(migratedPerson.active, true);
  assert.equal(first.nodes[0].labor.owner, migratedPerson.id);
  assert.equal(first.nodes[1].labor.owner, migratedPerson.id);
  assert.equal(first.nodes[2].labor.owner, "existing-person");
  assert.equal(first.people.filter((person) => person.name === "王小明").length, 1);
  assert.deepEqual(second, first);
  assert.equal(validateProject(first), true);
});

test("migrates legacy owner text by normalized name instead of matching person IDs", () => {
  const legacy = createLegacyProjectFixture();
  legacy.people = [{ id: "Alice", name: "Bob" }];
  legacy.nodes[0].labor.owner = "Alice";

  const migrated = migrateProject(legacy);
  const alice = migrated.people.find((person) => person.name === "Alice");

  assert.ok(alice);
  assert.notEqual(alice.id, "Alice");
  assert.equal(migrated.nodes[0].labor.owner, alice.id);
});

test("rejects ambiguous normalized legacy owner names", () => {
  const legacy = createLegacyProjectFixture();
  legacy.people = [
    { id: "person-1", name: "Alice" },
    { id: "person-2", name: " Alice " }
  ];
  legacy.nodes[0].labor.owner = "Alice";

  assert.throws(() => migrateProject(legacy), /ambiguous.*Alice|Alice.*ambiguous/i);
});

test("resolves deterministic legacy property ID collisions without data loss", () => {
  const legacy = createLegacyProjectFixture();
  legacy.customFieldDefinitions = [
    { key: "a_7197", label: "A", type: "text" },
    { id: "legacy:property-26fcb967", key: "b_46640", label: "B", type: "text" }
  ];
  legacy.nodes[0].customValues = { a_7197: "first", b_46640: "second" };

  const first = migrateProject(legacy);
  const second = migrateProject(legacy);
  const definitions = first.propertyDefinitions.filter((item) => !item.system);

  assert.equal(definitions.length, 2);
  assert.notEqual(definitions[0].id, definitions[1].id);
  assert.equal(first.nodes[0].propertyValues[definitions[0].id], "first");
  assert.equal(first.nodes[0].propertyValues[definitions[1].id], "second");
  assert.deepEqual(second, first);
});

test("migrated system definitions cannot be removed or change type", () => {
  const project = migrateProject(createLegacyProjectFixture());
  const cycleTime = project.propertyDefinitions.find((item) => item.id === "system:vsm.cycleTime");

  assert.throws(() => deactivateProperty(project, cycleTime.id), /system/i);
  assert.throws(() => updatePropertyDefinition(project, cycleTime.id, { type: "text" }), /system/i);
});

test("reconnects either edge endpoint without losing edge metadata", () => {
  let project = createProject({ name: "改接測試" });
  const graphId = project.graphs[0].id;
  project = addNode(project, graphId, { id: "a", name: "A" });
  project = addNode(project, graphId, { id: "b", name: "B" });
  project = addNode(project, graphId, { id: "c", name: "C" });
  project = addEdge(project, graphId, {
    id: "edge-1",
    source: "a",
    target: "b",
    type: "condition",
    label: "合格",
    condition: "yieldRate >= 95",
    probability: 80,
    transportation: {
      method: "agv",
      duration: 8,
      owner: "物流課"
    }
  });

  project = reconnectEdge(project, "edge-1", "target", "c");
  project = reconnectEdge(project, "edge-1", "source", "b");

  assert.deepEqual(
    {
      id: project.edges[0].id,
      source: project.edges[0].source,
      target: project.edges[0].target,
      type: project.edges[0].type,
      label: project.edges[0].label,
      condition: project.edges[0].condition,
      method: project.edges[0].transportation.method,
      duration: project.edges[0].transportation.duration,
      owner: project.edges[0].transportation.owner
    },
    {
      id: "edge-1",
      source: "b",
      target: "c",
      type: "condition",
      label: "合格",
      condition: "yieldRate >= 95",
      method: "agv",
      duration: 8,
      owner: "物流課"
    }
  );
});

test("allows multiple edges on the same input and output ports", () => {
  let project = createProject({ name: "多線端點" });
  const graphId = project.graphs[0].id;
  for (const id of ["a", "b", "c", "d"]) {
    project = addNode(project, graphId, { id, name: id.toUpperCase() });
  }

  project = addEdge(project, graphId, { source: "a", target: "c" });
  project = addEdge(project, graphId, { source: "b", target: "c" });
  project = addEdge(project, graphId, { source: "a", target: "d" });

  assert.equal(project.edges.length, 3);
  assert.equal(project.edges.filter((edge) => edge.target === "c").length, 2);
  assert.equal(project.edges.filter((edge) => edge.source === "a").length, 2);
});

test("rejects invalid endpoint reconnections", () => {
  let project = createProject({ name: "無效改接" });
  const graphId = project.graphs[0].id;
  for (const id of ["a", "b", "c"]) {
    project = addNode(project, graphId, { id, name: id.toUpperCase() });
  }
  project = addEdge(project, graphId, { id: "ab", source: "a", target: "b" });
  project = addEdge(project, graphId, { id: "bc", source: "b", target: "c" });

  assert.throws(() => reconnectEdge(project, "ab", "target", "a"), /無效/);
  assert.throws(() => reconnectEdge(project, "ab", "source", "c"), /循環/);
  assert.throws(() => reconnectEdge(project, "ab", "side", "c"), /端點無效/);
});
