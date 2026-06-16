import test from "node:test";
import assert from "node:assert/strict";

import { arrowHeadPoints, connectPortCenters, screenRectCenterToWorld } from "../core/geometry.js";

test("connects a horizontal path from port center to port center", () => {
  const result = connectPortCenters({ x: 100, y: 80 }, { x: 300, y: 80 });

  assert.deepEqual(result.start, { x: 100, y: 80 });
  assert.deepEqual(result.end, { x: 300, y: 80 });
});

test("connects a diagonal path from port center to port center", () => {
  const result = connectPortCenters({ x: 0, y: 0 }, { x: 30, y: 40 });

  assert.deepEqual(result.start, { x: 0, y: 0 });
  assert.deepEqual(result.end, { x: 30, y: 40 });
});

test("places the arrow tip exactly at the target port center", () => {
  const points = arrowHeadPoints({ x: 100, y: 80 }, { x: 300, y: 80 }, 16, 7);

  assert.equal(points.split(" ")[0], "300,80");
});

test("converts the transformed port rectangle center back into world coordinates", () => {
  const point = screenRectCenterToWorld(
    { left: 646.3, top: 345.675, width: 14.3, height: 14.3 },
    { left: 252.5, top: 83.6 },
    1.1
  );

  assert.deepEqual(point, { x: 364.5, y: 244.75 });
});
