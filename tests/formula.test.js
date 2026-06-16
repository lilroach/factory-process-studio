import test from "node:test";
import assert from "node:assert/strict";

import { evaluateFields, evaluateFormula } from "../core/formula.js";

test("evaluates arithmetic, project parameters and supported functions", () => {
  const result = evaluateFormula(
    "ROUND(cycleTime * demand / @shiftMinutes, 2)",
    { cycleTime: 3, demand: 420 },
    { shiftMinutes: 480 }
  );

  assert.equal(result, 2.63);
});

test("evaluates boolean visibility formulas", () => {
  assert.equal(
    evaluateFormula("AND(defectRate > 2, NOT(machineStopped))", {
      defectRate: 3.5,
      machineStopped: false
    }),
    true
  );
});

test("reports unknown fields and division by zero", () => {
  assert.throws(() => evaluateFormula("missing + 1", {}), /不存在/);
  assert.throws(() => evaluateFormula("10 / zero", { zero: 0 }), /除以零/);
});

test("detects circular references between formula fields", () => {
  const definitions = [
    { key: "a", type: "formula", formula: "b + 1" },
    { key: "b", type: "formula", formula: "a + 1" }
  ];

  const result = evaluateFields({}, definitions, {});
  assert.match(result.errors.a, /循環引用/);
  assert.match(result.errors.b, /循環引用/);
});
