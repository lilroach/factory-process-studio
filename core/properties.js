export const PROPERTY_TYPES = [
  "text",
  "number",
  "date",
  "checkbox",
  "select",
  "multi-select",
  "formula",
  "person",
  "url",
  "attachment",
  "createdTime",
  "modifiedTime"
];

const READ_ONLY_TYPES = new Set(["formula", "createdTime", "modifiedTime"]);
const FORMULA_SAFE_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
let builtInOrder = 0;

const BUILT_IN_DEFINITIONS = [
  builtIn("basic.name", "name", "Name", "text", "basic", "name"),
  builtIn("basic.code", "code", "Code", "text", "basic", "code"),
  builtIn("basic.department", "department", "Department", "text", "basic", "department"),
  builtIn("basic.description", "description", "Description", "text", "basic", "description"),
  builtIn("basic.status", "status", "Status", "text", "basic", "status"),
  builtIn("vsm.cycleTime", "cycleTime", "Cycle time", "number", "vsm", "vsm.cycleTime", {
    unit: "minute"
  }),
  builtIn("vsm.changeoverTime", "changeoverTime", "Changeover time", "number", "vsm", "vsm.changeoverTime", {
    unit: "minute"
  }),
  builtIn("vsm.utilization", "utilization", "Utilization", "number", "vsm", "vsm.utilization", {
    unit: "percent"
  }),
  builtIn("vsm.batchSize", "batchSize", "Batch size", "number", "vsm", "vsm.batchSize"),
  builtIn("vsm.wip", "wip", "Work in progress", "number", "vsm", "vsm.wip"),
  builtIn("vsm.waitTime", "waitTime", "Wait time", "number", "vsm", "vsm.waitTime", {
    unit: "minute"
  }),
  builtIn("vsm.yieldRate", "yieldRate", "Yield rate", "number", "vsm", "vsm.yieldRate", {
    unit: "percent"
  }),
  builtIn("vsm.shifts", "shifts", "Shifts", "number", "vsm", "vsm.shifts"),
  builtIn("vsm.availableMinutes", "availableMinutes", "Available minutes", "number", "vsm", "vsm.availableMinutes", {
    unit: "minute"
  }),
  builtIn("vsm.demand", "demand", "Demand", "number", "vsm", "vsm.demand"),
  builtIn("vsm.plannedOutput", "plannedOutput", "Planned output", "number", "vsm", "vsm.plannedOutput"),
  builtIn("vsm.actualOutput", "actualOutput", "Actual output", "number", "vsm", "vsm.actualOutput"),
  builtIn("vsm.effectiveCapacity", "effectiveCapacity", "Effective capacity", "number", "vsm", "vsm.effectiveCapacity"),
  builtIn("machine.name", "machineName", "Machine name", "text", "machine", "machine.name"),
  builtIn("machine.number", "machineNumber", "Machine number", "text", "machine", "machine.number"),
  builtIn("machine.count", "machineCount", "Machine count", "number", "machine", "machine.count"),
  builtIn("machine.status", "machineStatus", "Machine status", "text", "machine", "machine.status"),
  builtIn(
    "machine.theoreticalCapacity",
    "theoreticalCapacity",
    "Theoretical capacity",
    "number",
    "machine",
    "machine.theoreticalCapacity"
  ),
  builtIn(
    "machine.utilization",
    "machineUtilization",
    "Machine utilization",
    "number",
    "machine",
    "machine.utilization",
    { unit: "percent" }
  ),
  builtIn(
    "machine.maintenanceCycle",
    "maintenanceCycle",
    "Maintenance cycle",
    "text",
    "machine",
    "machine.maintenanceCycle"
  ),
  builtIn("machine.downtime", "machineDowntime", "Machine downtime", "number", "machine", "machine.downtime", {
    unit: "minute"
  }),
  builtIn("labor.role", "laborRole", "Labor role", "text", "labor", "labor.role"),
  builtIn("labor.required", "requiredLabor", "Required labor", "number", "labor", "labor.required"),
  builtIn("labor.actual", "actualLabor", "Actual labor", "number", "labor", "labor.actual"),
  builtIn(
    "labor.hoursPerShift",
    "hoursPerShift",
    "Hours per shift",
    "number",
    "labor",
    "labor.hoursPerShift",
    { unit: "hour" }
  ),
  builtIn("labor.owner", "laborOwner", "Labor owner", "person", "labor", "labor.owner")
];

export function createBuiltInPropertyDefinitions() {
  return structuredClone(BUILT_IN_DEFINITIONS);
}

export function createPropertyDefinition(input = {}) {
  const definition = {
    id: input.id,
    key: input.key,
    name: input.name || input.key || "",
    description: input.description || "",
    group: input.group || "custom",
    type: input.type,
    required: Boolean(input.required),
    active: input.active !== false,
    system: Boolean(input.system),
    defaultValue: input.defaultValue ?? null,
    display: {
      card: false,
      table: true,
      inspector: true,
      ...(input.display || {})
    },
    order: Number.isFinite(input.order) ? input.order : 0,
    config: structuredClone(input.config || {}),
    ...(input.path ? { path: input.path } : {}),
    ...(input.formula !== undefined ? { formula: String(input.formula) } : {})
  };
  validatePropertyDefinition(definition);
  if (definition.defaultValue !== null) {
    definition.defaultValue = normalizePropertyValue(definition, definition.defaultValue);
  }
  return definition;
}

export function validatePropertyDefinition(definition, definitions = []) {
  if (!definition?.id || typeof definition.id !== "string") {
    throw new Error("Property id is required");
  }
  if (!definition.system && !/^[A-Za-z0-9][A-Za-z0-9:_-]{7,}$/.test(definition.id)) {
    throw new Error("Custom property id must be stable");
  }
  if (!FORMULA_SAFE_KEY.test(definition.key || "")) {
    throw new Error("Property key must be formula-safe");
  }
  if (!PROPERTY_TYPES.includes(definition.type)) {
    throw new Error(`Unsupported property type: ${definition.type}`);
  }
  if (!definition.name) throw new Error("Property name is required");
  if (definitions.some((item) => item.id === definition.id && item !== definition)) {
    throw new Error(`Property id already exists: ${definition.id}`);
  }
  if (definitions.some((item) => item.key === definition.key && item.id !== definition.id)) {
    throw new Error(`Property key already exists: ${definition.key}`);
  }
  validateOptions(definition);
  return true;
}

export function getNodePropertyValue(node, definition) {
  const value = definition.system
    ? getPath(node, definition.path)
    : node?.propertyValues?.[definition.id];
  return value === undefined || value === null ? structuredClone(definition.defaultValue) : value;
}

export function setNodePropertyValue(node, definition, value) {
  if (READ_ONLY_TYPES.has(definition.type)) {
    throw new Error(`${definition.type} properties are read-only`);
  }
  const normalized = normalizePropertyValue(definition, value);
  const next = structuredClone(node);
  if (definition.system) {
    if (!definition.path) throw new Error("System property path is required");
    setPath(next, definition.path, normalized);
  } else {
    next.propertyValues ||= {};
    next.propertyValues[definition.id] = normalized;
  }
  return next;
}

export function normalizePropertyValue(definition, value) {
  if (value === null || value === undefined || value === "") {
    if (definition.required) throw new Error(`${definition.name} is required`);
    if (definition.type === "text" && value === "") return "";
    return null;
  }

  let normalized = value;
  if (definition.type === "text") normalized = String(value);
  if (definition.type === "number") {
    if ((typeof value !== "number" && typeof value !== "string") || !Number.isFinite(Number(value))) {
      throw new Error("Number property requires a finite number");
    }
    normalized = Number(value);
    const precision = definition.config?.precision;
    if (Number.isInteger(precision) && precision >= 0) {
      normalized = Number(normalized.toFixed(precision));
    }
  }
  validatePropertyValue(definition, normalized);
  return Array.isArray(normalized) ? [...normalized] : normalized;
}

export function validatePropertyValue(definition, value) {
  if (value === null || value === undefined || value === "") {
    if (definition.required) throw new Error(`${definition.name} is required`);
    return true;
  }

  switch (definition.type) {
    case "text":
      if (typeof value !== "string") throw new Error("Text property requires a string");
      break;
    case "number":
      validateNumber(definition, value);
      break;
    case "date":
      if (typeof value !== "string" || !isIsoDate(value)) {
        throw new Error("Date property requires an ISO date");
      }
      break;
    case "checkbox":
      if (typeof value !== "boolean") throw new Error("Checkbox property requires a boolean");
      break;
    case "select":
      validateOptionValue(definition, value);
      break;
    case "multi-select":
      if (!Array.isArray(value)) throw new Error("Multi-select property requires an array");
      for (const optionId of value) validateOptionValue(definition, optionId);
      break;
    case "person":
      if (typeof value !== "string") throw new Error("Person property requires a person ID string");
      break;
    case "url":
      validateUrl(value);
      break;
    case "attachment":
      if (!Array.isArray(value) || value.some((id) => typeof id !== "string")) {
        throw new Error("Attachment property requires an array of attachment IDs");
      }
      break;
    case "createdTime":
    case "modifiedTime":
      if (typeof value !== "string" || !isIsoTimestamp(value)) {
        throw new Error("Timestamp property requires an ISO timestamp");
      }
      break;
    case "formula":
      break;
  }
  return true;
}

export function addPropertyDefinition(project, input) {
  const next = structuredClone(project);
  next.propertyDefinitions ||= [];
  const definition = createPropertyDefinition(input);
  validatePropertyDefinition(definition, next.propertyDefinitions);
  next.propertyDefinitions.push(definition);
  return next;
}

export function updatePropertyDefinition(project, definitionId, changes) {
  const next = structuredClone(project);
  const definitions = next.propertyDefinitions || [];
  const index = definitions.findIndex((item) => item.id === definitionId);
  if (index < 0) throw new Error("Property definition not found");
  const current = definitions[index];
  if (current.system && changes.type && changes.type !== current.type) {
    throw new Error("System property type cannot be changed");
  }
  if (current.system && changes.active === false) {
    throw new Error("System properties cannot be deactivated");
  }
  if (!current.system && changes.type && changes.type !== current.type) {
    throw new Error("Use property conversion to change a property type");
  }
  const updated = {
    ...current,
    ...changes,
    display: changes.display ? { ...current.display, ...changes.display } : current.display,
    config: changes.config ? { ...current.config, ...changes.config } : current.config
  };
  validatePropertyDefinition(
    updated,
    definitions.filter((item) => item.id !== definitionId)
  );
  definitions[index] = updated;
  return next;
}

export function previewPropertyTypeConversion(project, definitionId, nextType) {
  if (!PROPERTY_TYPES.includes(nextType)) throw new Error(`Unsupported property type: ${nextType}`);
  const definition = project.propertyDefinitions?.find((item) => item.id === definitionId);
  if (!definition) throw new Error("Property definition not found");
  if (definition.system && definition.type !== nextType) {
    throw new Error("System property type cannot be changed");
  }
  if (definition.type === nextType) {
    return { compatible: true, incompatibleNodeIds: [], convertedProject: structuredClone(project) };
  }

  const convertedProject = structuredClone(project);
  const convertedDefinition = convertedProject.propertyDefinitions.find((item) => item.id === definitionId);
  convertedDefinition.type = nextType;
  convertedDefinition.config = {};
  convertedDefinition.defaultValue = null;
  const incompatibleNodeIds = [];

  for (const node of convertedProject.nodes || []) {
    if (!Object.hasOwn(node.propertyValues || {}, definitionId)) continue;
    const currentValue = node.propertyValues[definitionId];
    try {
      node.propertyValues[definitionId] = normalizePropertyValue(convertedDefinition, currentValue);
    } catch {
      incompatibleNodeIds.push(node.id);
    }
  }

  if (incompatibleNodeIds.length > 0) {
    return {
      compatible: false,
      incompatibleNodeIds,
      convertedProject: structuredClone(project)
    };
  }
  return { compatible: true, incompatibleNodeIds, convertedProject };
}

export function convertPropertyType(project, definitionId, nextType) {
  const preview = previewPropertyTypeConversion(project, definitionId, nextType);
  if (!preview.compatible) {
    throw new Error(`Property conversion has incompatible values: ${preview.incompatibleNodeIds.join(", ")}`);
  }
  return preview.convertedProject;
}

export function deactivateProperty(project, definitionId) {
  const definition = project.propertyDefinitions?.find((item) => item.id === definitionId);
  if (!definition) throw new Error("Property definition not found");
  if (definition.system) throw new Error("System properties cannot be deactivated");
  return updateActive(project, definitionId, false);
}

export function restoreProperty(project, definitionId) {
  return updateActive(project, definitionId, true);
}

export function projectNodeFields(node, definitions, parameters = {}) {
  void parameters;
  const fields = {};
  for (const definition of definitions || []) {
    if (definition.active === false) continue;
    fields[definition.key] = getNodePropertyValue(node, definition);
  }
  return fields;
}

function builtIn(idSuffix, key, name, type, group, path, config = {}) {
  return {
    id: `system:${idSuffix}`,
    key,
    name,
    description: "",
    group,
    type,
    required: false,
    active: true,
    system: true,
    defaultValue: null,
    display: { card: false, table: true, inspector: true },
    order: builtInOrder++,
    config,
    path
  };
}

function validateOptions(definition) {
  if (!["select", "multi-select"].includes(definition.type)) return;
  const options = definition.config?.options || [];
  const ids = new Set();
  for (const option of options) {
    if (!option?.id || typeof option.id !== "string") {
      throw new Error("Select option id is required");
    }
    if (ids.has(option.id)) throw new Error(`Select option id must be unique: ${option.id}`);
    ids.add(option.id);
  }
}

function validateNumber(definition, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("Number property requires a finite number");
  }
  if (definition.config?.min !== undefined && value < definition.config.min) {
    throw new Error(`Number is below minimum ${definition.config.min}`);
  }
  if (definition.config?.max !== undefined && value > definition.config.max) {
    throw new Error(`Number is above maximum ${definition.config.max}`);
  }
}

function validateOptionValue(definition, value) {
  if (typeof value !== "string") throw new Error("Select property requires an option ID");
  const options = definition.config?.options || [];
  if (!options.some((option) => option.id === value)) {
    throw new Error(`Unknown select option ID: ${value}`);
  }
}

function validateUrl(value) {
  if (typeof value !== "string") throw new Error("URL property requires an http/https URL");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("URL property requires an http/https URL");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("URL property allows only http/https protocols");
  }
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}(?:T.*Z)?$/.test(value)) return false;
  if (!isValidCalendarDate(value.slice(0, 10))) return false;
  return !Number.isNaN(Date.parse(value));
}

function isIsoTimestamp(value) {
  return (
    /^\d{4}-\d{2}-\d{2}T/.test(value) &&
    isValidCalendarDate(value.slice(0, 10)) &&
    !Number.isNaN(Date.parse(value))
  );
}

function isValidCalendarDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function getPath(object, path) {
  if (!path) return undefined;
  return path.split(".").reduce((value, key) => value?.[key], object);
}

function setPath(object, path, value) {
  const keys = path.split(".");
  let target = object;
  for (const key of keys.slice(0, -1)) {
    target[key] ||= {};
    target = target[key];
  }
  target[keys.at(-1)] = value;
}

function updateActive(project, definitionId, active) {
  const next = structuredClone(project);
  const definition = next.propertyDefinitions?.find((item) => item.id === definitionId);
  if (!definition) throw new Error("Property definition not found");
  definition.active = active;
  return next;
}
