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
const SYSTEM_TIMESTAMP_TYPES = new Set(["createdTime", "modifiedTime"]);
const FORMULA_SAFE_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const TYPE_CONFIG_KEYS = {
  number: new Set(["unit", "precision", "min", "max"]),
  select: new Set(["options"]),
  "multi-select": new Set(["options"])
};
const ALL_TYPE_CONFIG_KEYS = new Set(Object.values(TYPE_CONFIG_KEYS).flatMap((keys) => [...keys]));
let builtInOrder = 0;

const BUILT_IN_DEFINITIONS = [
  builtIn("basic.name", "name", "Name", "text", "basic", "name"),
  builtIn("basic.code", "code", "Code", "text", "basic", "code"),
  builtIn("basic.department", "department", "Department", "text", "basic", "department"),
  builtIn("basic.description", "description", "Description", "text", "basic", "description"),
  builtIn("basic.status", "status", "Status", "text", "basic", "status"),
  builtIn("basic.createdAt", "createdTime", "Created time", "createdTime", "basic", "createdAt"),
  builtIn("basic.updatedAt", "modifiedTime", "Modified time", "modifiedTime", "basic", "updatedAt"),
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
const BUILT_IN_REGISTRY = new Map(BUILT_IN_DEFINITIONS.map((definition) => [definition.id, definition]));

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
    config: structuredClone(input.config === undefined ? {} : input.config),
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
  if (!definition.system && definition.id.startsWith("system:")) {
    throw new Error("The system property id namespace is reserved");
  }
  if (!definition.system && !/^[A-Za-z0-9][A-Za-z0-9:_-]{7,}$/.test(definition.id)) {
    throw new Error("Custom property id must be stable");
  }
  if (!FORMULA_SAFE_KEY.test(definition.key || "")) {
    throw new Error("Property key must be formula-safe");
  }
  if (RESERVED_KEYS.has(definition.key)) {
    throw new Error(`Property key is reserved: ${definition.key}`);
  }
  if (!PROPERTY_TYPES.includes(definition.type)) {
    throw new Error(`Unsupported property type: ${definition.type}`);
  }
  if (!definition.system && SYSTEM_TIMESTAMP_TYPES.has(definition.type)) {
    throw new Error(`${definition.type} is reserved for built-in system timestamp properties`);
  }
  if (!definition.name) throw new Error("Property name is required");
  if (definition.system) validateSystemDefinition(definition);
  if (definitions.some((item) => item.id === definition.id && item !== definition)) {
    throw new Error(`Property id already exists: ${definition.id}`);
  }
  if (definitions.some((item) => item.key === definition.key && item.id !== definition.id)) {
    throw new Error(`Property key already exists: ${definition.key}`);
  }
  validatePropertyConfig(definition);
  normalizeDefinitionDefault(definition);
  return true;
}

export function getNodePropertyValue(node, definition) {
  if (definition.system) {
    safePathParts(definition.path);
    validateSystemDefinition(definition);
  }
  const value = definition.system
    ? getPath(node, definition.path)
    : node?.propertyValues?.[definition.id];
  return structuredClone(value === undefined || value === null ? definition.defaultValue : value);
}

export function setNodePropertyValue(node, definition, value) {
  if (definition.system) {
    safePathParts(definition.path);
    validateSystemDefinition(definition);
  }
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
  for (const field of ["id", "system", "path"]) {
    if (Object.hasOwn(changes, field)) {
      throw new Error(`Property ${field} is immutable and cannot be updated`);
    }
  }
  if (current.system && changes.type && changes.type !== current.type) {
    throw new Error("System property type cannot be changed");
  }
  if (current.system && changes.active === false) {
    throw new Error("System properties cannot be deactivated");
  }
  if (!current.system && changes.type && changes.type !== current.type) {
    throw new Error("Use property conversion to change a property type");
  }
  if (Object.hasOwn(changes, "config") && !isPlainObject(changes.config)) {
    throw new Error("Property config must be an object");
  }
  let updated = {
    ...current,
    ...changes,
    display: changes.display ? { ...current.display, ...changes.display } : current.display,
    config: changes.config
      ? { ...current.config, ...structuredClone(changes.config) }
      : current.config
  };
  validatePropertyDefinition(
    updated,
    definitions.filter((item) => item.id !== definitionId)
  );
  updated = {
    ...updated,
    defaultValue: normalizeDefinitionDefault(updated)
  };
  if (Object.hasOwn(changes, "config")) {
    validateExistingPropertyValues(project, updated);
  }
  definitions[index] = updated;
  return next;
}

export function previewPropertyTypeConversion(project, definitionId, nextType) {
  if (!PROPERTY_TYPES.includes(nextType)) throw new Error(`Unsupported property type: ${nextType}`);
  const definition = project.propertyDefinitions?.find((item) => item.id === definitionId);
  if (!definition) throw new Error("Property definition not found");
  if (!definition.system && SYSTEM_TIMESTAMP_TYPES.has(nextType)) {
    throw new Error(`${nextType} is reserved for built-in system timestamp properties`);
  }
  if (definition.system && definition.type !== nextType) {
    throw new Error("System property type cannot be changed");
  }
  if (definition.type === nextType) {
    return { compatible: true, incompatibleNodeIds: [], convertedProject: structuredClone(project) };
  }

  const convertedProject = structuredClone(project);
  const convertedDefinition = convertedProject.propertyDefinitions.find((item) => item.id === definitionId);
  convertedDefinition.type = nextType;
  convertedDefinition.config = convertPropertyConfig(convertedDefinition.config, nextType);
  const incompatibleNodeIds = [];

  try {
    convertedDefinition.defaultValue =
      definition.defaultValue === null || definition.defaultValue === undefined
        ? null
        : normalizeConversionValue(convertedDefinition, definition.defaultValue);
    validatePropertyDefinition(
      convertedDefinition,
      convertedProject.propertyDefinitions.filter((item) => item.id !== definitionId)
    );
  } catch {
    return {
      compatible: false,
      incompatibleNodeIds,
      convertedProject: structuredClone(project)
    };
  }

  for (const node of convertedProject.nodes || []) {
    if (!Object.hasOwn(node.propertyValues || {}, definitionId)) continue;
    const currentValue = node.propertyValues[definitionId];
    try {
      node.propertyValues[definitionId] = normalizeConversionValue(convertedDefinition, currentValue);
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
  const fields = Object.create(null);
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

function validatePropertyConfig(definition) {
  if (!isPlainObject(definition.config)) {
    throw new Error("Property config must be an object");
  }
  if (definition.type === "number") validateNumberConfig(definition.config);
  if (!["select", "multi-select"].includes(definition.type)) return;
  const options = definition.config.options ?? [];
  if (!Array.isArray(options)) throw new Error("Select config options must be an array");
  const ids = new Set();
  for (const option of options) {
    if (!isPlainObject(option)) throw new Error("Select option must be an object");
    if (!option.id || typeof option.id !== "string") {
      throw new Error("Select option id is required");
    }
    if (typeof option.name !== "string" || !option.name) {
      throw new Error("Select option name is required");
    }
    if (option.color !== undefined && typeof option.color !== "string") {
      throw new Error("Select option color must be a string");
    }
    if (option.order !== undefined && !Number.isFinite(option.order)) {
      throw new Error("Select option order must be a finite number");
    }
    if (ids.has(option.id)) throw new Error(`Select option id must be unique: ${option.id}`);
    ids.add(option.id);
  }
}

function validateNumberConfig(config) {
  if (config.precision !== undefined) {
    if (!Number.isInteger(config.precision) || config.precision < 0 || config.precision > 15) {
      throw new Error("Number config precision must be an integer from 0 to 15");
    }
  }
  for (const field of ["min", "max"]) {
    if (config[field] !== undefined && !Number.isFinite(config[field])) {
      throw new Error(`Number config ${field} must be a finite number`);
    }
  }
  if (config.min !== undefined && config.max !== undefined && config.min > config.max) {
    throw new Error("Number config min cannot exceed max");
  }
  if (config.unit !== undefined && typeof config.unit !== "string") {
    throw new Error("Number config unit must be a string");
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
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && isValidCalendarDate(value);
}

function isIsoTimestamp(value) {
  return (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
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
  const keys = safePathParts(path);
  return keys.reduce((value, key) => value?.[key], object);
}

function setPath(object, path, value) {
  const keys = safePathParts(path);
  let target = object;
  for (const key of keys.slice(0, -1)) {
    target[key] ||= {};
    target = target[key];
  }
  target[keys.at(-1)] = value;
}

function safePathParts(path) {
  if (typeof path !== "string" || !path) throw new Error("System property path is required");
  const keys = path.split(".");
  if (keys.some((key) => !key || RESERVED_KEYS.has(key))) {
    throw new Error("Unsafe system property path");
  }
  return keys;
}

function validateSystemDefinition(definition) {
  const builtInDefinition = BUILT_IN_REGISTRY.get(definition.id);
  if (!builtInDefinition) throw new Error(`System property is not a registered built-in: ${definition.id}`);
  for (const field of ["key", "type", "path"]) {
    if (definition[field] !== builtInDefinition[field]) {
      throw new Error(`System property ${field} must match the built-in registry`);
    }
  }
}

function normalizeDefinitionDefault(definition) {
  if (definition.defaultValue === null || definition.defaultValue === undefined) return null;
  try {
    return normalizePropertyValue(definition, definition.defaultValue);
  } catch (error) {
    throw new Error(`Invalid defaultValue: ${error.message}`);
  }
}

function normalizeConversionValue(definition, value) {
  if (definition.type === "number" && typeof value === "string" && value.trim() === "") {
    throw new Error("Empty text cannot be converted to a number");
  }
  return normalizePropertyValue(definition, value);
}

function convertPropertyConfig(config, nextType) {
  const converted = structuredClone(config || {});
  const allowedKeys = TYPE_CONFIG_KEYS[nextType] || new Set();
  for (const key of ALL_TYPE_CONFIG_KEYS) {
    if (!allowedKeys.has(key)) delete converted[key];
  }
  return converted;
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function validateExistingPropertyValues(project, definition) {
  for (const node of project.nodes || []) {
    let value;
    if (definition.system) {
      value = getPath(node, definition.path);
      if (value === undefined) continue;
    } else {
      if (!Object.hasOwn(node.propertyValues || {}, definition.id)) continue;
      value = node.propertyValues[definition.id];
    }
    try {
      validatePropertyValue(definition, value);
    } catch (error) {
      throw new Error(`Config invalidates existing value on node ${node.id}: ${error.message}`);
    }
  }
}

function updateActive(project, definitionId, active) {
  const next = structuredClone(project);
  const definition = next.propertyDefinitions?.find((item) => item.id === definitionId);
  if (!definition) throw new Error("Property definition not found");
  definition.active = active;
  return next;
}
