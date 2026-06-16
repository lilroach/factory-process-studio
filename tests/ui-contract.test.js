import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  clamp,
  displayValue,
  escapeAttribute,
  escapeHtml,
  sanitizeFilename
} from "../ui/format.js";
import { field, numberField } from "../ui/forms.js";

test("shared UI formatters escape imported values and normalize display output", () => {
  assert.equal(escapeHtml(`<script x="'">&</script>`), "&lt;script x=&quot;&#039;&quot;&gt;&amp;&lt;/script&gt;");
  assert.equal(escapeAttribute("`\"<&"), "&#096;&quot;&lt;&amp;");
  assert.equal(displayValue(null), "—");
  assert.equal(displayValue(["A", "B"]), "A、B");
  assert.doesNotMatch(sanitizeFilename('  A/B:*?"<>|  '), /[<>:"/\\|?*]/);
  assert.equal(clamp(12, 0, 10), 10);
});

test("shared form helpers escape labels, names, values, and options", () => {
  const text = field("<Name>", `x"`, `<value>`, "text", `wide"`);
  const number = numberField("Count", "count", 12.5);

  assert.match(text, /&lt;Name&gt;/);
  assert.match(text, /name="x&quot;"/);
  assert.match(text, /value="&lt;value&gt;"/);
  assert.match(number, /type="number"/);
  assert.match(number, /value="12.5"/);
});

test("transparent node layer lets pointer events reach flow edges", async () => {
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

  assert.match(css, /\.node-layer\s*\{[^}]*pointer-events:\s*none/s);
  assert.match(css, /\.node-card\s*\{[^}]*pointer-events:\s*auto/s);
});

test("selected edge endpoint handles can receive drag interactions", async () => {
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

  assert.match(css, /\.edge-handle\s*\{[^}]*pointer-events:\s*all/s);
  assert.match(css, /\.edge-handle\s*\{[^}]*cursor:\s*grab/s);
});

test("edge reconnection validates before changing undo and redo history", async () => {
  const app = await readFile(
    new URL("../features/canvas/interactions.js", import.meta.url),
    "utf8"
  );

  assert.match(
    app,
    /store\.transact\("重新連線",\s*\(draft\)\s*=>\s*model\.reconnectEdge\(draft,[^)]+\)\)/
  );
});

test("editor consumes schema v2 custom definitions and values without legacy fields", async () => {
  const templates = await readFile(
    new URL("../features/inspector/templates.js", import.meta.url),
    "utf8"
  );
  const inspector = await readFile(
    new URL("../features/inspector/index.js", import.meta.url),
    "utf8"
  );
  const app = `${templates}\n${inspector}`;

  assert.doesNotMatch(app, /\.customFieldDefinitions\b/);
  assert.doesNotMatch(app, /\.customValues\b/);
  assert.match(app, /\.propertyDefinitions\b/);
  assert.match(app, /\.propertyValues\b/);
  assert.match(app, /addPropertyDefinition/);
  assert.match(app, /definition\.id/);
});

test("custom property editor renders typed controls and normalizes typed values", async () => {
  const templates = await readFile(
    new URL("../features/inspector/templates.js", import.meta.url),
    "utf8"
  );
  const app = await readFile(
    new URL("../features/inspector/index.js", import.meta.url),
    "utf8"
  );

  assert.match(templates, /definition\.type\s*===\s*"number"[\s\S]*?type="number"/);
  assert.match(templates, /definition\.type\s*===\s*"checkbox"[\s\S]*?type="checkbox"/);
  assert.match(templates, /definition\.type\s*===\s*"multi-select"[\s\S]*?<select[^>]*multiple/);
  assert.match(templates, /definition\.type\s*===\s*"select"[\s\S]*?definition\.config\?\.options/);
  assert.match(templates, /definition\.type\s*===\s*"person"[\s\S]*?project\.people/);
  assert.match(templates, /definition\.type\s*===\s*"attachment"[\s\S]*?type="file"/);
  assert.match(templates, /definition\.type\s*===\s*"attachment"[\s\S]*?data-property-id/);
  assert.match(app, /input\.type\s*===\s*"checkbox"[\s\S]*?input\.checked/);
  assert.match(app, /input\.multiple[\s\S]*?selectedOptions/);
  assert.match(app, /definition\?\.type\s*===\s*"number"[\s\S]*?input\.value\s*===\s*""\s*\?\s*null/);
  assert.match(app, /domain\.normalizePropertyValue\(definition,\s*parseInput\(input,\s*definition\)\)/);
  assert.doesNotMatch(
    app,
    /\[input\.dataset\.propertyDefinitionId\]\s*:\s*parseInput\(input\)/
  );
});

test("card and table renderers derive visible fields from property definitions", async () => {
  const canvas = await readFile(
    new URL("../features/canvas/render.js", import.meta.url),
    "utf8"
  );
  const table = await readFile(
    new URL("../features/table/index.js", import.meta.url),
    "utf8"
  );

  assert.doesNotMatch(canvas, /FIELD_OPTIONS/);
  assert.match(canvas, /cardPropertyDefinitions/);
  assert.match(canvas, /definition\.display\?\.card/);
  assert.match(table, /tablePropertyDefinitions/);
  assert.match(table, /definition\.display\?\.table/);
});

test("invalid custom property input is rejected before state updates", async () => {
  const app = await readFile(
    new URL("../features/inspector/index.js", import.meta.url),
    "utf8"
  );

  assert.match(
    app,
    /try\s*\{[\s\S]*?domain\.normalizePropertyValue\(definition,\s*parseInput\(input,\s*definition\)\)[\s\S]*?\}\s*catch\s*\(error\)\s*\{[\s\S]*?toast\([^;]+;[\s\S]*?return;/
  );
  assert.match(
    app,
    /domain\.normalizePropertyValue\(definition,\s*parseInput\(input,\s*definition\)\)[\s\S]*?store\.transact/
  );
});

test("composition root injects validation before writing storage", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

  assert.match(app, /validateProject/);
  assert.match(app, /createEditorStore\(\{[\s\S]*?saveProject:[\s\S]*?validateProject/);
});

test("property manager exposes shared definition and people controls", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

  for (const id of [
    "property-manager-button",
    "property-dialog",
    "property-definition-list",
    "property-editor-form",
    "property-people-list"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `missing #${id}`);
  }
  assert.match(app, /createPropertiesFeature/);
  assert.match(app, /addPropertyDefinition/);
  assert.match(app, /updatePropertyDefinition/);
  assert.match(app, /deactivateProperty/);
  assert.match(app, /restoreProperty/);
});

test("imported identifiers are escaped before entering HTML and SVG attributes", async () => {
  const sources = await Promise.all([
    "../features/library/index.js",
    "../features/canvas/index.js",
    "../features/properties/index.js",
    "../features/canvas/render.js",
    "../features/table/index.js",
    "../features/inspector/templates.js",
    "../features/analysis/index.js"
  ].map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  const app = sources.join("\n");

  assert.match(app, /data-project-id="\$\{escapeAttribute\(project\.project\.id\)\}"/);
  assert.match(app, /data-graph-id="\$\{escapeAttribute\(crumb\.id\)\}"/);
  assert.match(app, /data-table-node-id="\$\{escapeAttribute\(node\.id\)\}"/);
  assert.match(app, /data-node-id="\$\{escapeAttribute\(node\.id\)\}"/);
  assert.match(app, /data-edge-id="\$\{escapeAttribute\(edge\.id\)\}"/);
  assert.match(app, /data-warning-node="\$\{escapeAttribute\(item\.nodeId\s*\|\|\s*""\)\}"/);
  assert.match(app, /data-property-id="\$\{escapeAttribute\(definition\.id\)\}"/);
  assert.match(app, /<option value="\$\{escapeAttribute\(option\.id\)\}"/);
  assert.match(app, /value="\$\{escapeAttribute\(key\)\}"/);
});

test("node status values are escaped before entering HTML attributes", async () => {
  const app = await readFile(
    new URL("../features/canvas/render.js", import.meta.url),
    "utf8"
  );

  assert.match(app, /node-status \$\{escapeAttribute\(node\.status\)\}/);
  assert.doesNotMatch(app, /node-status \$\{node\.status\}/);
});

test("external node IDs are never interpolated into CSS selectors", async () => {
  const app = await readFile(
    new URL("../features/canvas/render.js", import.meta.url),
    "utf8"
  );

  assert.match(app, /function findNodeCard\(nodeId,\s*elements\)/);
  assert.match(
    app,
    /querySelectorAll\?\.\("\[data-node-id\]"\)[\s\S]*?card\.dataset\.nodeId\s*===\s*String\(nodeId\)/
  );
  assert.doesNotMatch(app, /querySelector\(`\[data-node-id="\$\{/);

  const redrawBody = app.match(/function redrawEdgesFromDom\(state,\s*elements,\s*geometry\)\s*\{([\s\S]*?)\n\}/)?.[1] || "";
  assert.match(redrawBody, /findNodeCard\(node\.id,\s*elements\)/);
});
