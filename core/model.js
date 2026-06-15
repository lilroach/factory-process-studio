import {
  createBuiltInPropertyDefinitions,
  createPropertyDefinition,
  validatePropertyDefinition,
  validatePropertyValue
} from "./properties.js";

export const SCHEMA_VERSION = 2;

export function createProject({ name, product = "", version = "1.0" }) {
  const now = new Date().toISOString();
  const mainGraphId = crypto.randomUUID();
  return {
    schemaVersion: SCHEMA_VERSION,
    project: {
      id: crypto.randomUUID(),
      name: name || "未命名流程",
      product,
      version,
      mainGraphId,
      lastOpenedAt: now
    },
    projectParameters: {
      demand: 100,
      targetYield: 95,
      shiftMinutes: 480,
      quantityUnit: "件",
      timeUnit: "分鐘"
    },
    propertyDefinitions: createBuiltInPropertyDefinitions(),
    people: [],
    graphs: [{ id: mainGraphId, name: "主流程", kind: "main", parentNodeId: null }],
    nodes: [],
    edges: [],
    displayPreferences: {
      fields: ["cycleTime", "waitTime", "yieldRate", "effectiveCapacity", "machine", "labor"],
      graphViews: {}
    },
    createdAt: now,
    updatedAt: now
  };
}

export function addNode(project, graphId, input = {}) {
  requireGraph(project, graphId);
  const next = clone(project);
  const now = new Date().toISOString();
  const node = {
    id: input.id || crypto.randomUUID(),
    graphId,
    type: input.type || "process",
    name: input.name || "新工序",
    code: input.code || "",
    department: input.department || "",
    description: input.description || "",
    status: input.status || "active",
    position: input.position || { x: 120, y: 120 },
    vsm: {
      cycleTime: 0,
      changeoverTime: 0,
      utilization: 100,
      batchSize: 1,
      wip: 0,
      waitTime: 0,
      yieldRate: 100,
      shifts: 1,
      availableMinutes: 480,
      demand: 0,
      plannedOutput: 0,
      actualOutput: 0,
      effectiveCapacity: 0,
      ...(input.vsm || {})
    },
    machine: {
      name: "",
      number: "",
      count: 0,
      status: "running",
      theoreticalCapacity: 0,
      utilization: 100,
      maintenanceCycle: "",
      downtime: 0,
      ...(input.machine || {})
    },
    labor: {
      role: "",
      required: 0,
      actual: 0,
      hoursPerShift: 8,
      owner: "",
      ...(input.labor || {})
    },
    qualityControls: (input.qualityControls || (input.quality ? [input.quality] : [])).map(normalizeQualityControl),
    materials: input.materials || [],
    propertyValues: input.propertyValues || {},
    createdAt: now,
    updatedAt: now,
    subflowId: null
  };
  if (next.nodes.some((item) => item.id === node.id)) throw new Error("節點 ID 已存在");
  next.nodes.push(node);
  return touch(next);
}

export function updateNode(project, nodeId, changes) {
  const next = clone(project);
  const index = next.nodes.findIndex((node) => node.id === nodeId);
  if (index < 0) throw new Error("找不到節點");
  const current = next.nodes[index];
  next.nodes[index] = {
    ...current,
    ...changes,
    createdAt: current.createdAt,
    updatedAt: new Date().toISOString(),
    position: changes.position ? { ...changes.position } : current.position,
    vsm: changes.vsm ? { ...current.vsm, ...changes.vsm } : current.vsm,
    machine: changes.machine ? { ...current.machine, ...changes.machine } : current.machine,
    labor: changes.labor ? { ...current.labor, ...changes.labor } : current.labor,
    qualityControls: changes.qualityControls
      ? changes.qualityControls.map(normalizeQualityControl)
      : current.qualityControls
  };
  return touch(next);
}

export function removeNodes(project, nodeIds) {
  const ids = new Set(nodeIds);
  const next = clone(project);
  const subflowIds = next.nodes
    .filter((node) => ids.has(node.id) && node.subflowId)
    .map((node) => node.subflowId);
  next.nodes = next.nodes.filter((node) => !ids.has(node.id) && !subflowIds.includes(node.graphId));
  next.edges = next.edges.filter(
    (edge) => !ids.has(edge.source) && !ids.has(edge.target) && !subflowIds.includes(edge.graphId)
  );
  next.graphs = next.graphs.filter((graph) => !subflowIds.includes(graph.id));
  return touch(next);
}

export function addEdge(project, graphId, input) {
  const type = input.type || "sequence";
  validateEdgeConnection(project, graphId, input.source, input.target, type);
  if (type === "rework") {
    const rework = input.rework || {};
    if (!rework.reason || !rework.condition || !Number(rework.maxAttempts)) {
      throw new Error("返工線必須設定原因、條件與最大次數");
    }
  }
  const next = clone(project);
  next.edges.push({
    id: input.id || crypto.randomUUID(),
    graphId,
    source: input.source,
    target: input.target,
    type,
    label: input.label || "",
    condition: input.condition || "",
    probability: Number(input.probability || 0),
    isDefault: Boolean(input.isDefault),
    rework: input.rework || null,
    transportation: normalizeTransportation(input.transportation)
  });
  return touch(next);
}

export function reconnectEdge(project, edgeId, endpoint, nodeId) {
  const edge = project.edges.find((item) => item.id === edgeId);
  if (!edge) throw new Error("找不到連線");
  if (!["source", "target"].includes(endpoint)) throw new Error("連線端點無效");
  const source = endpoint === "source" ? nodeId : edge.source;
  const target = endpoint === "target" ? nodeId : edge.target;
  validateEdgeConnection(project, edge.graphId, source, target, edge.type, edge.id);
  return updateEdge(project, edgeId, { [endpoint]: nodeId });
}

export function updateEdge(project, edgeId, changes) {
  const next = clone(project);
  const index = next.edges.findIndex((edge) => edge.id === edgeId);
  if (index < 0) throw new Error("找不到連線");
  next.edges[index] = { ...next.edges[index], ...changes };
  return touch(next);
}

export function removeEdges(project, edgeIds) {
  const ids = new Set(edgeIds);
  const next = clone(project);
  next.edges = next.edges.filter((edge) => !ids.has(edge.id));
  return touch(next);
}

export function createSubflow(project, nodeId) {
  const next = clone(project);
  const node = next.nodes.find((item) => item.id === nodeId);
  if (!node) throw new Error("找不到主工序");
  if (node.subflowId) throw new Error("此工序已有子流程");
  const graphId = crypto.randomUUID();
  node.subflowId = graphId;
  next.graphs.push({
    id: graphId,
    name: `${node.name} / 子流程`,
    kind: "subflow",
    parentNodeId: nodeId
  });
  return touch(next);
}

export function serializeProject(project) {
  return JSON.stringify({ ...project, updatedAt: new Date().toISOString() }, null, 2);
}

export function deserializeProject(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("JSON 格式無效");
  }
  const migrated = migrateProject(value);
  validateProject(migrated);
  return migrated;
}

export function migrateProject(value) {
  if (!isPlainObject(value)) throw new Error("專案資料無效");
  if (value.schemaVersion !== 1 && value.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`不支援的格式版本：${value.schemaVersion ?? "未知"}`);
  }
  const next = clone(value);
  const isLegacy = next.schemaVersion === 1;
  if (isLegacy) migrateLegacyProject(next);
  if (Array.isArray(next.nodes)) {
    next.nodes = next.nodes.map((node, nodeIndex) => {
      if (!isPlainObject(node)) return node;
      const qualityControls = Array.isArray(node.qualityControls)
        ? node.qualityControls
        : node.quality
          ? [node.quality]
          : [];
      const migrated = {
        ...node,
        qualityControls: qualityControls.map((quality, qualityIndex) =>
          isPlainObject(quality)
            ? normalizeQualityControl(quality, `legacy-quality:${stableToken(node.id || nodeIndex)}:${qualityIndex}`)
            : quality
        )
      };
      delete migrated.quality;
      return migrated;
    });
  }
  if (Array.isArray(next.edges)) {
    next.edges = next.edges.map((edge) =>
      isPlainObject(edge)
        ? {
            ...edge,
            transportation:
              isLegacy || isPlainObject(edge.transportation)
                ? normalizeTransportation(edge.transportation || {})
                : edge.transportation
          }
        : edge
    );
  }
  return next;
}

export function validateProject(value) {
  if (!isPlainObject(value)) throw new Error("專案資料無效");
  if (value.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`不支援的格式版本：${value.schemaVersion ?? "未知"}`);
  }
  if (!isPlainObject(value.project)) throw new Error("專案缺少必要欄位：project");
  for (const field of ["id", "name", "mainGraphId"]) {
    requireNonEmptyString(value.project[field], `project.${field}`);
  }
  for (const key of ["graphs", "nodes", "edges", "propertyDefinitions", "people"]) {
    if (!Array.isArray(value[key])) throw new Error(`專案欄位必須是陣列：${key}`);
  }

  const definitions = [];
  for (const [index, definition] of value.propertyDefinitions.entries()) {
    try {
      validatePropertyDefinition(definition, definitions);
    } catch (error) {
      throw new Error(`propertyDefinitions[${index}]: ${error.message}`);
    }
    definitions.push(definition);
  }
  const definitionsById = new Map(definitions.map((definition) => [definition.id, definition]));
  for (const required of createBuiltInPropertyDefinitions()) {
    const actual = definitionsById.get(required.id);
    if (!actual) throw new Error(`propertyDefinitions missing required system definition: ${required.id}`);
    for (const field of ["id", "key", "type", "path", "system"]) {
      if (actual[field] !== required[field]) {
        throw new Error(`propertyDefinitions ${required.id}.${field} must match the built-in registry`);
      }
    }
  }

  const peopleIds = new Set();
  for (const [index, person] of value.people.entries()) {
    const path = `people[${index}]`;
    if (!isPlainObject(person)) throw new Error(`${path} must be an object`);
    requireNonEmptyString(person.id, `${path}.id`);
    requireNonEmptyString(person.name, `${path}.name`);
    requireUniqueId(peopleIds, person.id, `${path}.id`);
  }
  for (const [index, definition] of definitions.entries()) {
    if (definition.type !== "person") continue;
    validatePersonReference(
      definition.defaultValue,
      peopleIds,
      `propertyDefinitions[${index}].defaultValue (${definition.id})`
    );
  }

  const graphIds = new Set();
  const graphsById = new Map();
  let mainGraphCount = 0;
  for (const [index, graph] of value.graphs.entries()) {
    const path = `graphs[${index}]`;
    if (!isPlainObject(graph)) throw new Error(`${path} must be an object`);
    requireNonEmptyString(graph.id, `${path}.id`);
    requireNonEmptyString(graph.name, `${path}.name`);
    if (!["main", "subflow"].includes(graph.kind)) {
      throw new Error(`${path}.kind must be main or subflow`);
    }
    if (graph.kind === "main") {
      mainGraphCount += 1;
      if (graph.parentNodeId !== null) throw new Error(`${path}.parentNodeId must be null for main graph`);
    } else {
      requireNonEmptyString(graph.parentNodeId, `${path}.parentNodeId`);
    }
    requireUniqueId(graphIds, graph.id, `${path}.id`);
    graphsById.set(graph.id, graph);
  }
  if (mainGraphCount !== 1) throw new Error("graphs must contain exactly one main graph");
  const mainGraph = graphsById.get(value.project.mainGraphId);
  if (!mainGraph) {
    throw new Error(`project.mainGraphId references missing graph: ${value.project.mainGraphId}`);
  }
  if (mainGraph.kind !== "main") {
    throw new Error(`project.mainGraphId must reference the main graph: ${value.project.mainGraphId}`);
  }

  const nodeIds = new Set();
  const nodesById = new Map();
  for (const [index, node] of value.nodes.entries()) {
    const path = `nodes[${index}]`;
    if (!isPlainObject(node)) throw new Error(`${path} must be an object`);
    for (const field of ["id", "graphId", "type", "name"]) {
      requireNonEmptyString(node[field], `${path}.${field}`);
    }
    if (!["active", "paused", "stopped"].includes(node.status)) {
      throw new Error(`${path}.status must be active, paused, or stopped`);
    }
    if (!graphIds.has(node.graphId)) {
      throw new Error(`${path}.graphId references missing graph: ${node.graphId}`);
    }
    if (!isPlainObject(node.position)) throw new Error(`${path}.position must be an object`);
    for (const coordinate of ["x", "y"]) {
      if (!Number.isFinite(node.position[coordinate])) {
        throw new Error(`${path}.position.${coordinate} must be a finite number`);
      }
    }
    for (const field of ["vsm", "machine", "labor", "propertyValues"]) {
      if (!isPlainObject(node[field])) throw new Error(`${path}.${field} must be an object`);
    }
    for (const field of ["createdAt", "updatedAt"]) {
      requireNonEmptyString(node[field], `${path}.${field}`);
    }
    for (const field of ["qualityControls", "materials"]) {
      if (!Array.isArray(node[field])) throw new Error(`${path}.${field} must be an array`);
    }
    validateQualityControls(node.qualityControls, path);
    validateMaterials(node.materials, path);
    for (const definitionId of Object.keys(node.propertyValues)) {
      const definition = definitionsById.get(definitionId);
      if (!definition) {
        throw new Error(`${path}.propertyValues references unknown definition: ${definitionId}`);
      }
      if (definition.system) {
        throw new Error(`${path}.propertyValues cannot store system definition: ${definitionId}`);
      }
      try {
        validatePropertyValue(definition, node.propertyValues[definitionId]);
      } catch (error) {
        throw new Error(`${path}.propertyValues.${definitionId}: ${error.message}`);
      }
      const personId = node.propertyValues[definitionId];
      if (definition.type === "person") {
        validatePersonReference(personId, peopleIds, `${path}.propertyValues.${definitionId}`);
      }
    }
    for (const definition of definitions) {
      if (!definition.system) continue;
      const systemValue = getPathValue(node, definition.path);
      try {
        validatePropertyValue(definition, systemValue);
      } catch (error) {
        throw new Error(`${path}.${definition.path} (${definition.id}): ${error.message}`);
      }
      if (definition.type === "person") {
        validatePersonReference(
          systemValue,
          peopleIds,
          `${path}.${definition.path} (${definition.id})`
        );
      }
    }
    if (node.subflowId !== null && node.subflowId !== undefined) {
      requireNonEmptyString(node.subflowId, `${path}.subflowId`);
    }
    requireUniqueId(nodeIds, node.id, `${path}.id`);
    nodesById.set(node.id, node);
  }

  for (const [index, graph] of value.graphs.entries()) {
    if (graph.kind !== "subflow") continue;
    const path = `graphs[${index}]`;
    const parentNode = nodesById.get(graph.parentNodeId);
    if (!parentNode) {
      throw new Error(`${path}.parentNodeId references missing node: ${graph.parentNodeId}`);
    }
    if (parentNode.subflowId !== graph.id) {
      throw new Error(`${path}.parentNodeId node subflowId must reference graph: ${graph.id}`);
    }
  }
  for (const [index, node] of value.nodes.entries()) {
    if (node.subflowId === null || node.subflowId === undefined) continue;
    const graph = graphsById.get(node.subflowId);
    if (!graph || graph.kind !== "subflow") {
      throw new Error(`nodes[${index}].subflowId references missing subflow graph: ${node.subflowId}`);
    }
    if (graph.parentNodeId !== node.id) {
      throw new Error(`nodes[${index}].subflowId graph parentNodeId must reference node: ${node.id}`);
    }
  }

  const edgeIds = new Set();
  for (const [index, edge] of value.edges.entries()) {
    const path = `edges[${index}]`;
    if (!isPlainObject(edge)) throw new Error(`${path} must be an object`);
    for (const field of ["id", "graphId", "source", "target", "type"]) {
      requireNonEmptyString(edge[field], `${path}.${field}`);
    }
    if (!["sequence", "parallel", "condition", "merge", "rework"].includes(edge.type)) {
      throw new Error(`${path}.type is unsupported: ${edge.type}`);
    }
    validateTransportation(edge.transportation, path);
    if (edge.type === "rework") validateRework(edge.rework, path);
    if (!graphIds.has(edge.graphId)) {
      throw new Error(`${path}.graphId references missing graph: ${edge.graphId}`);
    }
    for (const endpoint of ["source", "target"]) {
      const node = nodesById.get(edge[endpoint]);
      if (!node) throw new Error(`${path}.${endpoint} references missing node: ${edge[endpoint]}`);
      if (node.graphId !== edge.graphId) {
        throw new Error(`${path}.${endpoint} references a node outside ${path}.graphId`);
      }
    }
    requireUniqueId(edgeIds, edge.id, `${path}.id`);
  }

  return true;
}

function migrateLegacyProject(project) {
  const definitions = createBuiltInPropertyDefinitions();
  const legacyDefinitions = Array.isArray(project.customFieldDefinitions)
    ? project.customFieldDefinitions
    : [];
  const definitionByKey = new Map();
  const occupiedDefinitionIds = new Set(definitions.map((definition) => definition.id));
  const reservedLegacyIds = new Set(
    legacyDefinitions
      .map((definition) => definition?.id)
      .filter((id) => typeof id === "string" && isSafeCustomPropertyId(id))
  );
  for (const [index, legacy] of legacyDefinitions.entries()) {
    if (!isPlainObject(legacy)) throw new Error(`Migration error: custom definition ${index} is invalid`);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(legacy.key || "")) {
      throw new Error(`Migration error: invalid custom property key: ${legacy.key ?? ""}`);
    }
    if (definitionByKey.has(legacy.key)) {
      throw new Error(`Migration error: duplicate custom property key: ${legacy.key}`);
    }
    const definition = migrateLegacyDefinition(
      legacy,
      index,
      occupiedDefinitionIds,
      reservedLegacyIds
    );
    validatePropertyDefinition(definition, definitions);
    definitions.push(definition);
    occupiedDefinitionIds.add(definition.id);
    definitionByKey.set(legacy.key, definition);
  }

  project.schemaVersion = SCHEMA_VERSION;
  project.propertyDefinitions = definitions;
  project.people = Array.isArray(project.people) ? project.people : [];
  migrateLegacyLaborOwners(project);
  if (Array.isArray(project.nodes)) {
    project.nodes = project.nodes.map((node) => {
      if (!isPlainObject(node)) return node;
      const customValues = isPlainObject(node.customValues) ? node.customValues : {};
      const propertyValues = isPlainObject(node.propertyValues) ? { ...node.propertyValues } : {};
      for (const [key, value] of Object.entries(customValues)) {
        const definition = definitionByKey.get(key);
        if (!definition) throw new Error(`Migration error: custom value has no definition: ${key}`);
        propertyValues[definition.id] = clone(value);
      }
      const createdAt = node.createdAt || project.createdAt || project.project?.lastOpenedAt || "1970-01-01T00:00:00.000Z";
      const updatedAt = node.updatedAt || project.updatedAt || createdAt;
      const status = node.status === undefined || node.status === null || node.status === "" ? "active" : node.status;
      const migrated = { ...node, status, propertyValues, createdAt, updatedAt };
      delete migrated.customValues;
      return migrated;
    });
  }
  delete project.customFieldDefinitions;
}

function migrateLegacyDefinition(legacy, index, occupiedIds, reservedIds) {
  const type = migrateLegacyType(legacy.type);
  const requestedId = typeof legacy.id === "string" ? legacy.id : "";
  const baseId = isSafeCustomPropertyId(requestedId)
    ? requestedId
    : `legacy:${stableToken(`${legacy.key}:${requestedId}:${index}`)}`;
  const blockedIds = isSafeCustomPropertyId(requestedId)
    ? occupiedIds
    : new Set([...occupiedIds, ...reservedIds]);
  const id = uniqueDeterministicId(baseId, blockedIds);
  const config = isPlainObject(legacy.config) ? clone(legacy.config) : {};
  if (legacy.unit !== undefined && config.unit === undefined) config.unit = legacy.unit;
  const definition = createPropertyDefinition({
    id,
    key: legacy.key,
    name: legacy.name || legacy.label || legacy.key,
    description: legacy.description || "",
    group: legacy.group || "custom",
    type,
    required: legacy.required,
    active: legacy.active,
    defaultValue: legacy.defaultValue,
    display: legacy.display,
    order: Number.isFinite(legacy.order) ? legacy.order : index,
    config,
    ...(legacy.formula !== undefined ? { formula: legacy.formula } : {})
  });
  if (legacy.visibleWhen !== undefined) definition.visibleWhen = clone(legacy.visibleWhen);
  return definition;
}

function migrateLegacyType(type) {
  const types = {
    text: "text",
    number: "number",
    percentage: "number",
    boolean: "checkbox",
    date: "date",
    select: "select",
    unit: "number",
    formula: "formula"
  };
  if (!types[type]) throw new Error(`Migration error: unsupported legacy property type: ${type}`);
  return types[type];
}

function isSafeCustomPropertyId(id) {
  return !id.startsWith("system:") && /^[A-Za-z0-9][A-Za-z0-9:_-]{7,}$/.test(id);
}

function stableToken(value) {
  return `property-${stableHash(value)}`;
}

function uniqueDeterministicId(baseId, occupiedIds) {
  if (!occupiedIds.has(baseId)) return baseId;
  let suffix = 2;
  while (occupiedIds.has(`${baseId}-${suffix}`)) suffix += 1;
  return `${baseId}-${suffix}`;
}

function normalizeQualityControl(value = {}, fallbackId) {
  return {
    id: value.id || fallbackId || crypto.randomUUID(),
    item: value.item || "",
    method: value.method || "",
    standard: value.standard || "",
    sampleFrequency: value.sampleFrequency || "",
    sampleSize: Number(value.sampleSize || 0),
    defectRate: Number(value.defectRate || 0),
    owner: value.owner || "",
    action: value.action || ""
  };
}

function normalizeTransportation(value = {}) {
  return {
    method: value.method || "",
    duration: Number(value.duration || 0),
    timeUnit: value.timeUnit || "minute",
    distance: Number(value.distance || 0),
    distanceUnit: value.distanceUnit || "meter",
    batchSize: Number(value.batchSize || 0),
    owner: value.owner || "",
    notes: value.notes || ""
  };
}

function validateEdgeConnection(project, graphId, source, target, type, excludeEdgeId = null) {
  requireGraph(project, graphId);
  if (!source || !target || source === target) {
    throw new Error("連線起點與終點無效");
  }
  const nodes = project.nodes.filter((node) => node.graphId === graphId);
  if (!nodes.some((node) => node.id === source) || !nodes.some((node) => node.id === target)) {
    throw new Error("連線節點不在目前流程");
  }
  if (type !== "rework" && createsCycle(project, graphId, source, target, excludeEdgeId)) {
    throw new Error("一般流程不可形成循環，請改用受控返工線");
  }
}

function createsCycle(project, graphId, source, target, excludeEdgeId = null) {
  const adjacency = new Map();
  for (const edge of project.edges) {
    if (edge.id === excludeEdgeId || edge.graphId !== graphId || edge.type === "rework") continue;
    if (!adjacency.has(edge.source)) adjacency.set(edge.source, []);
    adjacency.get(edge.source).push(edge.target);
  }
  if (!adjacency.has(source)) adjacency.set(source, []);
  adjacency.get(source).push(target);
  const seen = new Set();
  const visit = (nodeId) => {
    if (nodeId === source && seen.size > 0) return true;
    if (seen.has(nodeId)) return false;
    seen.add(nodeId);
    return (adjacency.get(nodeId) || []).some(visit);
  };
  return visit(target);
}

function requireGraph(project, graphId) {
  if (!project.graphs.some((graph) => graph.id === graphId)) throw new Error("找不到流程圖");
}

function touch(project) {
  project.updatedAt = new Date().toISOString();
  return project;
}

function clone(value) {
  return structuredClone(value);
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requireNonEmptyString(value, path) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${path} must be a non-empty string`);
  }
}

function requireUniqueId(ids, id, path) {
  if (ids.has(id)) throw new Error(`${path} must be unique; duplicate ID: ${id}`);
  ids.add(id);
}

function validatePersonReference(value, peopleIds, path) {
  if (value === null || value === undefined || value === "") return;
  if (typeof value !== "string" || !peopleIds.has(value)) {
    throw new Error(`${path} references missing person: ${value}`);
  }
}

function validateQualityControls(records, nodePath) {
  for (const [index, record] of records.entries()) {
    const path = `${nodePath}.qualityControls[${index}]`;
    if (!isPlainObject(record)) throw new Error(`${path} must be an object`);
    if (typeof record.id !== "string") throw new Error(`${path}.id must be a string`);
    validateOptionalFiniteNumber(record.sampleSize, `${path}.sampleSize`);
    validateOptionalFiniteNumber(record.defectRate, `${path}.defectRate`);
  }
}

function validateMaterials(records, nodePath) {
  for (const [index, record] of records.entries()) {
    const path = `${nodePath}.materials[${index}]`;
    if (!isPlainObject(record)) throw new Error(`${path} must be an object`);
    for (const field of ["usage", "lossRate", "stock", "safetyStock"]) {
      validateOptionalFiniteNumber(record[field], `${path}.${field}`);
    }
  }
}

function validateTransportation(value, edgePath) {
  const path = `${edgePath}.transportation`;
  if (!isPlainObject(value)) throw new Error(`${path} must be an object`);
  for (const field of ["duration", "distance", "batchSize"]) {
    if (!Number.isFinite(value[field])) throw new Error(`${path}.${field} must be a finite number`);
  }
}

function validateRework(value, edgePath) {
  const path = `${edgePath}.rework`;
  if (!isPlainObject(value)) throw new Error(`${path} must be an object`);
  for (const field of ["reason", "condition"]) {
    requireNonEmptyString(value[field], `${path}.${field}`);
  }
  if (!Number.isFinite(value.maxAttempts) || value.maxAttempts <= 0) {
    throw new Error(`${path}.maxAttempts must be a positive finite number`);
  }
}

function validateOptionalFiniteNumber(value, path) {
  if (value !== undefined && !Number.isFinite(value)) {
    throw new Error(`${path} must be a finite number`);
  }
}

function getPathValue(object, path) {
  return String(path)
    .split(".")
    .reduce((value, key) => value?.[key], object);
}

function migrateLegacyLaborOwners(project) {
  if (!Array.isArray(project.nodes)) return;
  const peopleByName = new Map();
  const usedIds = new Set();
  for (const person of project.people) {
    if (!isPlainObject(person) || typeof person.id !== "string") continue;
    usedIds.add(person.id);
    const normalizedName = normalizeLegacyPersonName(person.name);
    if (!normalizedName) continue;
    if (!peopleByName.has(normalizedName)) peopleByName.set(normalizedName, []);
    peopleByName.get(normalizedName).push(person);
  }

  for (const node of project.nodes) {
    const owner = node?.labor?.owner;
    if (typeof owner !== "string" || !owner.trim()) continue;
    const normalizedName = normalizeLegacyPersonName(owner);
    const matches = peopleByName.get(normalizedName) || [];
    const uniqueMatches = [...new Map(matches.map((person) => [person.id, person])).values()];
    if (uniqueMatches.length > 1) {
      throw new Error(`Migration error: ambiguous legacy labor owner name: ${owner.trim()}`);
    }
    let person = uniqueMatches[0];
    if (!person) {
      const baseId = `legacy-person-${stableHash(normalizedName)}`;
      let id = baseId;
      let suffix = 2;
      while (usedIds.has(id)) id = `${baseId}-${suffix++}`;
      person = { id, name: owner.trim(), role: "owner", active: true };
      project.people.push(person);
      peopleByName.set(normalizedName, [person]);
      usedIds.add(id);
    }
    node.labor.owner = person.id;
  }
}

function normalizeLegacyPersonName(value) {
  return typeof value === "string" ? value.trim().normalize("NFKC") : "";
}

function stableHash(value) {
  let hash = 2166136261;
  for (const character of String(value)) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
