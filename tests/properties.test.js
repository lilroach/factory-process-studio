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

test("formula and timestamp properties are read-only", () => {
  for (const type of ["formula", "createdTime", "modifiedTime"]) {
    const property = createPropertyDefinition({
      id: `system:${type}`,
      key: `${type}Value`,
      name: type,
      type,
      system: true,
      path: type === "createdTime" ? "createdAt" : "updatedAt"
    });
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
});
