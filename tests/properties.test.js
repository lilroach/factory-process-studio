import test from "node:test";
import assert from "node:assert/strict";

import {
  PROPERTY_TYPES,
  addPropertyDefinition,
  convertPropertyType,
  createBuiltInPropertyDefinitions,
  createPropertyDefinition,
  deactivateProperty,
  getNodePropertyValue,
  normalizePropertyValue,
  previewPropertyTypeConversion,
  projectNodeFields,
  restoreProperty,
  setNodePropertyValue,
  updatePropertyDefinition,
  validatePropertyDefinition,
  validatePropertyValue
} from "../core/properties.js";

const CUSTOM_ID = "property-12345678";

function definition(type, overrides = {}) {
  return createPropertyDefinition({
    id: CUSTOM_ID,
    key: "customField",
    name: "Custom field",
    type,
    ...overrides
  });
}

test("exports the exact supported property types", () => {
  assert.deepEqual(PROPERTY_TYPES, [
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
  ]);
});

test("creates stable built-in definitions across basic, VSM, machine and labor groups", () => {
  const definitions = createBuiltInPropertyDefinitions();
  const cycleTime = definitions.find((item) => item.key === "cycleTime");

  assert.equal(cycleTime.id, "system:vsm.cycleTime");
  assert.equal(cycleTime.type, "number");
  assert.equal(cycleTime.system, true);
  assert.equal(cycleTime.config.unit, "minute");
  assert.ok(definitions.some((item) => item.id === "system:basic.name"));
  assert.ok(definitions.some((item) => item.id === "system:machine.count"));
  assert.ok(definitions.some((item) => item.id === "system:labor.actual"));
  assert.equal(new Set(definitions.map((item) => item.id)).size, definitions.length);
  assert.equal(new Set(definitions.map((item) => item.key)).size, definitions.length);
});

test("uses a custom select default without copying it onto the node", () => {
  const priority = definition("select", {
    key: "priority",
    name: "Priority",
    defaultValue: "normal",
    config: {
      options: [
        { id: "normal", name: "Normal" },
        { id: "urgent", name: "Urgent" }
      ]
    }
  });
  const node = { propertyValues: {} };

  assert.equal(getNodePropertyValue(node, priority), "normal");
  assert.deepEqual(node.propertyValues, {});
});

test("requires stable custom IDs and unique formula-safe keys", () => {
  assert.throws(
    () => createPropertyDefinition({ key: "priority", name: "Priority", type: "text" }),
    /id/i
  );
  assert.throws(
    () => definition("text", { key: "not formula safe" }),
    /key/i
  );

  const existing = definition("text", { key: "priority" });
  const duplicate = definition("number", { id: "property-87654321", key: "priority" });
  assert.throws(() => validatePropertyDefinition(duplicate, [existing]), /key/i);
});

test("rejects reserved object keys and unregistered system definitions", () => {
  for (const key of ["__proto__", "prototype", "constructor"]) {
    assert.throws(() => definition("text", { key }), /reserved|key/i);
  }
  assert.throws(
    () =>
      createPropertyDefinition({
        id: "system:unknown.value",
        key: "unknownValue",
        name: "Unknown",
        type: "text",
        system: true,
        path: "unknown.value"
      }),
    /built-in|system/i
  );
  assert.throws(
    () =>
      createPropertyDefinition({
        id: "system:vsm.cycleTime",
        key: "customCycleTime",
        name: "Fake custom system property",
        type: "number"
      }),
    /system|reserved/i
  );
});

test("reserves created and modified timestamps for built-in system definitions", () => {
  for (const type of ["createdTime", "modifiedTime"]) {
    const input = {
      id: `property-${type}`,
      key: `${type}Custom`,
      name: `Custom ${type}`,
      type
    };
    assert.throws(() => createPropertyDefinition(input), /system|timestamp/i);
    assert.throws(
      () => addPropertyDefinition({ propertyDefinitions: [], nodes: [] }, input),
      /system|timestamp/i
    );
  }

  const builtInTimestamps = createBuiltInPropertyDefinitions().filter((item) =>
    ["createdTime", "modifiedTime"].includes(item.type)
  );
  assert.equal(builtInTimestamps.length, 2);
  for (const timestamp of builtInTimestamps) {
    assert.equal(validatePropertyDefinition(timestamp), true);
  }
});

test("normalizes and validates all writable property types", () => {
  const cases = [
    {
      type: "text",
      input: 42,
      expected: "42"
    },
    {
      type: "number",
      input: "12.345",
      expected: 12.35,
      overrides: { config: { precision: 2, min: 10, max: 20 } }
    },
    {
      type: "date",
      input: "2026-06-15",
      expected: "2026-06-15"
    },
    {
      type: "checkbox",
      input: true,
      expected: true
    },
    {
      type: "select",
      input: "option-a",
      expected: "option-a",
      overrides: { config: { options: [{ id: "option-a", name: "A" }] } }
    },
    {
      type: "multi-select",
      input: ["option-a", "option-b"],
      expected: ["option-a", "option-b"],
      overrides: {
        config: {
          options: [
            { id: "option-a", name: "A" },
            { id: "option-b", name: "B" }
          ]
        }
      }
    },
    {
      type: "person",
      input: "person-1",
      expected: "person-1"
    },
    {
      type: "url",
      input: "https://example.com/work",
      expected: "https://example.com/work"
    },
    {
      type: "attachment",
      input: ["attachment-1", "attachment-2"],
      expected: ["attachment-1", "attachment-2"]
    }
  ];

  for (const item of cases) {
    const property = definition(item.type, item.overrides);
    const normalized = normalizePropertyValue(property, item.input);
    assert.deepEqual(normalized, item.expected, item.type);
    assert.equal(validatePropertyValue(property, normalized), true, item.type);
  }
});

test("rejects values that violate type-specific constraints", () => {
  const invalidCases = [
    [definition("number", { config: { min: 1, max: 5 } }), 0, /minimum|min/i],
    [definition("number", { config: { min: 1, max: 5 } }), 6, /maximum|max/i],
    [definition("date"), "15/06/2026", /ISO|date/i],
    [definition("date"), "2026-02-30", /ISO|date/i],
    [definition("checkbox"), "true", /boolean/i],
    [
      definition("select", { config: { options: [{ id: "valid", name: "Valid" }] } }),
      "missing",
      /option/i
    ],
    [
      definition("multi-select", { config: { options: [{ id: "valid", name: "Valid" }] } }),
      ["valid", "missing"],
      /option/i
    ],
    [definition("person"), ["person-1"], /person|string/i],
    [definition("url"), "javascript:alert(1)", /http/i],
    [definition("attachment"), "attachment-1", /array/i]
  ];

  for (const [property, value, pattern] of invalidCases) {
    assert.throws(() => validatePropertyValue(property, value), pattern);
  }
});

test("requires strict dates and timezone-bearing ISO timestamps", () => {
  const date = definition("date");
  assert.equal(validatePropertyValue(date, "2026-06-15"), true);
  assert.throws(() => validatePropertyValue(date, "2026-06-15T00:00:00.000Z"), /date|YYYY-MM-DD/i);

  const timestamps = createBuiltInPropertyDefinitions().filter((item) =>
    ["createdTime", "modifiedTime"].includes(item.type)
  );
  for (const timestamp of timestamps) {
    assert.equal(validatePropertyValue(timestamp, "2026-06-15T00:00:00.000Z"), true);
    assert.equal(validatePropertyValue(timestamp, "2026-06-15T08:00:00+08:00"), true);
    assert.throws(
      () => validatePropertyValue(timestamp, "2026-06-15T08:00:00"),
      /timezone|timestamp|ISO/i
    );
  }
});

test("uses stable select IDs and rejects duplicate option IDs", () => {
  assert.throws(
    () =>
      definition("select", {
        config: {
          options: [
            { id: "same", name: "First" },
            { id: "same", name: "Second" }
          ]
        }
      }),
    /option.*id/i
  );
});

test("rejects malformed type configuration with domain errors", () => {
  const invalidDefinitions = [
    () => definition("text", { config: [] }),
    () => definition("text", { config: null }),
    () => definition("text", { config: "" }),
    () => definition("text", { config: 0 }),
    () => definition("text", { config: false }),
    () => definition("select", { config: { options: {} } }),
    () => definition("select", { config: { options: [{ id: "", name: "Missing ID" }] } }),
    () => definition("select", { config: { options: [{ id: "valid", name: 42 }] } }),
    () => definition("number", { config: { precision: "2" } }),
    () => definition("number", { config: { precision: -1 } }),
    () => definition("number", { config: { min: "1" } }),
    () => definition("number", { config: { max: Number.NaN } }),
    () => definition("number", { config: { min: 10, max: 5 } })
  ];

  for (const createInvalidDefinition of invalidDefinitions) {
    assert.throws(createInvalidDefinition, /config|option|precision|min|max/i);
  }
});

test("definition validation includes default value validation", () => {
  const invalidDefault = {
    ...definition("number"),
    defaultValue: "not-a-number"
  };
  assert.throws(() => validatePropertyDefinition(invalidDefault), /default|number/i);
});

test("sets custom values immutably and reads system values from their paths", () => {
  const custom = definition("text");
  const node = {
    name: "Assembly",
    vsm: { cycleTime: 4 },
    propertyValues: {}
  };
  const updated = setNodePropertyValue(node, custom, "note");
  const cycleTime = createBuiltInPropertyDefinitions().find((item) => item.key === "cycleTime");

  assert.notEqual(updated, node);
  assert.deepEqual(node.propertyValues, {});
  assert.equal(updated.propertyValues[CUSTOM_ID], "note");
  assert.equal(getNodePropertyValue(node, cycleTime), 4);

  const systemUpdated = setNodePropertyValue(node, cycleTime, 5.5);
  assert.equal(systemUpdated.vsm.cycleTime, 5.5);
  assert.equal(node.vsm.cycleTime, 4);
});

test("property reads clone stored arrays and objects", () => {
  const attachments = definition("attachment", { key: "files" });
  const metadata = definition("formula", {
    id: "property-metadata",
    key: "metadata",
    formula: "0"
  });
  const node = {
    propertyValues: {
      [CUSTOM_ID]: ["attachment-1"],
      "property-metadata": { nested: { value: 1 } }
    }
  };

  const files = getNodePropertyValue(node, attachments);
  const object = getNodePropertyValue(node, metadata);
  files.push("attachment-2");
  object.nested.value = 2;

  assert.deepEqual(node.propertyValues[CUSTOM_ID], ["attachment-1"]);
  assert.deepEqual(node.propertyValues["property-metadata"], { nested: { value: 1 } });

  const fields = projectNodeFields(node, [attachments, metadata]);
  fields.files.push("attachment-3");
  fields.metadata.nested.value = 3;
  assert.deepEqual(node.propertyValues[CUSTOM_ID], ["attachment-1"]);
  assert.deepEqual(node.propertyValues["property-metadata"], { nested: { value: 1 } });
});

test("rejects unsafe system paths without polluting object prototypes", () => {
  const unsafeDefinitions = [
    { id: "system:unsafe", key: "unsafe", type: "text", system: true, path: "__proto__.polluted" },
    { id: "system:unsafe", key: "unsafe", type: "text", system: true, path: "value.prototype.polluted" },
    { id: "system:unsafe", key: "unsafe", type: "text", system: true, path: "value.constructor.polluted" }
  ];

  for (const unsafe of unsafeDefinitions) {
    assert.throws(() => getNodePropertyValue({}, unsafe), /unsafe|path/i);
    assert.throws(() => setNodePropertyValue({}, unsafe, "yes"), /unsafe|path/i);
  }
  assert.equal({}.polluted, undefined);
});

test("property access rejects forged system definitions", () => {
  const forged = {
    id: "system:unknown.value",
    key: "unknownValue",
    name: "Unknown",
    type: "text",
    system: true,
    path: "name",
    config: {}
  };

  assert.throws(() => getNodePropertyValue({ name: "secret" }, forged), /built-in|system/i);
  assert.throws(() => setNodePropertyValue({ name: "secret" }, forged, "changed"), /built-in|system/i);
});

test("formula and timestamp properties are read-only", () => {
  const timestampProperties = createBuiltInPropertyDefinitions().filter((item) =>
    ["createdTime", "modifiedTime"].includes(item.type)
  );
  const formula = definition("formula", { formula: "cycleTime * 2" });
  for (const property of [formula, ...timestampProperties]) {
    assert.throws(
      () => setNodePropertyValue({ propertyValues: {} }, property, "2026-06-15T00:00:00.000Z"),
      /read-only/i
    );
  }
});

test("adds and updates definitions without mutating the project", () => {
  const project = { propertyDefinitions: [], nodes: [] };
  const added = addPropertyDefinition(project, {
    id: CUSTOM_ID,
    key: "priority",
    name: "Priority",
    type: "text"
  });
  const updated = updatePropertyDefinition(added, CUSTOM_ID, { name: "Work priority" });

  assert.deepEqual(project.propertyDefinitions, []);
  assert.equal(added.propertyDefinitions[0].name, "Priority");
  assert.equal(updated.propertyDefinitions[0].name, "Work priority");
});

test("definition updates renormalize defaults and reject defaults invalidated by config", () => {
  const numeric = definition("number", {
    defaultValue: 1.234,
    config: { precision: 3 }
  });
  const numericProject = { propertyDefinitions: [numeric], nodes: [] };
  const rounded = updatePropertyDefinition(numericProject, CUSTOM_ID, {
    config: { precision: 1 }
  });
  assert.equal(rounded.propertyDefinitions[0].defaultValue, 1.2);

  const select = definition("select", {
    defaultValue: "normal",
    config: {
      options: [
        { id: "normal", name: "Normal" },
        { id: "urgent", name: "Urgent" }
      ]
    }
  });
  const selectProject = { propertyDefinitions: [select], nodes: [] };
  assert.throws(
    () =>
      updatePropertyDefinition(selectProject, CUSTOM_ID, {
        config: { options: [{ id: "urgent", name: "Urgent" }] }
      }),
    /default|option/i
  );
  assert.throws(
    () => updatePropertyDefinition(numericProject, CUSTOM_ID, { defaultValue: "not-a-number" }),
    /number|default/i
  );

  const usedOptionProject = {
    propertyDefinitions: [
      definition("select", {
        config: {
          options: [
            { id: "normal", name: "Normal" },
            { id: "urgent", name: "Urgent" }
          ]
        }
      })
    ],
    nodes: [{ id: "node-1", propertyValues: { [CUSTOM_ID]: "normal" } }]
  };
  assert.throws(
    () =>
      updatePropertyDefinition(usedOptionProject, CUSTOM_ID, {
        config: { options: [{ id: "urgent", name: "Urgent" }] }
      }),
    /existing|node-1|option/i
  );
});

test("definition updates cannot change identity, ownership or storage path", () => {
  const custom = definition("text");
  const project = { propertyDefinitions: [custom], nodes: [] };

  for (const changes of [
    { id: "property-replaced" },
    { system: true },
    { path: "vsm.cycleTime" }
  ]) {
    assert.throws(() => updatePropertyDefinition(project, CUSTOM_ID, changes), /cannot|immutable/i);
  }
});

test("system properties cannot be deactivated or have their type changed", () => {
  const system = createBuiltInPropertyDefinitions().find((item) => item.key === "cycleTime");
  const project = { propertyDefinitions: [system], nodes: [] };

  assert.throws(() => updatePropertyDefinition(project, system.id, { type: "text" }), /system/i);
  assert.throws(() => updatePropertyDefinition(project, system.id, { active: false }), /system/i);
  assert.throws(() => deactivateProperty(project, system.id), /system/i);
});

test("previews compatible conversion without mutation and converts only when every value is safe", () => {
  const number = definition("number");
  const project = {
    propertyDefinitions: [number],
    nodes: [
      { id: "a", propertyValues: { [CUSTOM_ID]: 12 } },
      { id: "b", propertyValues: { [CUSTOM_ID]: 3.5 } }
    ]
  };
  const snapshot = structuredClone(project);
  const preview = previewPropertyTypeConversion(project, CUSTOM_ID, "text");

  assert.equal(preview.compatible, true);
  assert.deepEqual(preview.incompatibleNodeIds, []);
  assert.equal(preview.convertedProject.propertyDefinitions[0].type, "text");
  assert.equal(preview.convertedProject.nodes[0].propertyValues[CUSTOM_ID], "12");
  assert.deepEqual(project, snapshot);

  const converted = convertPropertyType(project, CUSTOM_ID, "text");
  assert.deepEqual(converted, preview.convertedProject);
  assert.deepEqual(project, snapshot);
});

test("reports incompatible nodes and refuses partial conversion", () => {
  const text = definition("text");
  const project = {
    propertyDefinitions: [text],
    nodes: [
      { id: "ok", propertyValues: { [CUSTOM_ID]: "12" } },
      { id: "bad", propertyValues: { [CUSTOM_ID]: "twelve" } }
    ]
  };
  const preview = previewPropertyTypeConversion(project, CUSTOM_ID, "number");

  assert.equal(preview.compatible, false);
  assert.deepEqual(preview.incompatibleNodeIds, ["bad"]);
  assert.deepEqual(preview.convertedProject, project);
  assert.throws(() => convertPropertyType(project, CUSTOM_ID, "number"), /incompatible/i);
});

test("conversion includes defaults and avoids lossy empty-number conversion", () => {
  const numeric = definition("number", {
    defaultValue: 2.5,
    config: {
      precision: 1,
      min: 0,
      max: 10,
      unit: "minute",
      presentation: "compact"
    }
  });
  const numericProject = {
    propertyDefinitions: [numeric],
    nodes: [{ id: "a", propertyValues: { [CUSTOM_ID]: 3 } }]
  };
  const toText = previewPropertyTypeConversion(numericProject, CUSTOM_ID, "text");

  assert.equal(toText.compatible, true);
  assert.equal(toText.convertedProject.propertyDefinitions[0].defaultValue, "2.5");
  assert.deepEqual(toText.convertedProject.propertyDefinitions[0].config, {
    presentation: "compact"
  });

  const invalidDefault = definition("text", { defaultValue: "not-a-number" });
  const invalidDefaultProject = { propertyDefinitions: [invalidDefault], nodes: [] };
  const defaultPreview = previewPropertyTypeConversion(invalidDefaultProject, CUSTOM_ID, "number");
  assert.equal(defaultPreview.compatible, false);
  assert.deepEqual(defaultPreview.incompatibleNodeIds, []);
  assert.deepEqual(defaultPreview.convertedProject, invalidDefaultProject);

  const emptyText = definition("text");
  const emptyProject = {
    propertyDefinitions: [emptyText],
    nodes: [
      { id: "empty", propertyValues: { [CUSTOM_ID]: "" } },
      { id: "whitespace", propertyValues: { [CUSTOM_ID]: "   " } }
    ]
  };
  const emptyPreview = previewPropertyTypeConversion(emptyProject, CUSTOM_ID, "number");
  assert.equal(emptyPreview.compatible, false);
  assert.deepEqual(emptyPreview.incompatibleNodeIds, ["empty", "whitespace"]);
  assert.deepEqual(emptyPreview.convertedProject, emptyProject);
});

test("custom properties cannot convert into system timestamp types", () => {
  const custom = definition("text");
  const project = {
    propertyDefinitions: [custom],
    nodes: [{ id: "a", propertyValues: { [CUSTOM_ID]: "2026-06-15T00:00:00.000Z" } }]
  };

  for (const type of ["createdTime", "modifiedTime"]) {
    assert.throws(
      () => previewPropertyTypeConversion(project, CUSTOM_ID, type),
      /system|timestamp/i
    );
    assert.throws(
      () => convertPropertyType(project, CUSTOM_ID, type),
      /system|timestamp/i
    );
  }
});

test("soft deactivate and restore preserve node values", () => {
  const custom = definition("text");
  const project = {
    propertyDefinitions: [custom],
    nodes: [{ id: "a", propertyValues: { [CUSTOM_ID]: "keep me" } }]
  };

  const inactive = deactivateProperty(project, CUSTOM_ID);
  const restored = restoreProperty(inactive, CUSTOM_ID);

  assert.equal(inactive.propertyDefinitions[0].active, false);
  assert.equal(restored.propertyDefinitions[0].active, true);
  assert.equal(restored.nodes[0].propertyValues[CUSTOM_ID], "keep me");
});

test("projects formula-safe keys from system paths and custom values", () => {
  const builtIns = createBuiltInPropertyDefinitions();
  const custom = definition("text", { key: "workNote", defaultValue: "none" });
  const inactive = definition("text", {
    id: "property-inactive",
    key: "hiddenValue",
    active: false
  });
  const node = {
    name: "Assembly",
    vsm: { cycleTime: 7.5 },
    machine: { count: 2 },
    labor: { actual: 3 },
    propertyValues: { [CUSTOM_ID]: "ready", "property-inactive": "secret" }
  };

  const fields = projectNodeFields(node, [...builtIns, custom, inactive]);

  assert.equal(fields.name, "Assembly");
  assert.equal(fields.cycleTime, 7.5);
  assert.equal(fields.machineCount, 2);
  assert.equal(fields.actualLabor, 3);
  assert.equal(fields.workNote, "ready");
  assert.equal("hiddenValue" in fields, false);
  assert.equal(Object.getPrototypeOf(fields), null);
});
