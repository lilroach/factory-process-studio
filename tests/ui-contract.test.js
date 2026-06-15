import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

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
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

  assert.match(
    app,
    /const nextProject = reconnectEdge\([^;]+;[\s\S]*?recordHistory\(\);[\s\S]*?state\.project = nextProject;/
  );
});

test("editor consumes schema v2 custom definitions and values without legacy fields", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

  assert.doesNotMatch(app, /\.customFieldDefinitions\b/);
  assert.doesNotMatch(app, /\.customValues\b/);
  assert.match(app, /\.propertyDefinitions\b/);
  assert.match(app, /\.propertyValues\b/);
  assert.match(app, /addPropertyDefinition/);
  assert.match(app, /definition\.id/);
});

test("custom property editor renders typed controls and normalizes typed values", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

  assert.match(app, /definition\.type\s*===\s*"number"[\s\S]*?type="number"/);
  assert.match(app, /definition\.type\s*===\s*"checkbox"[\s\S]*?type="checkbox"/);
  assert.match(app, /definition\.type\s*===\s*"multi-select"[\s\S]*?<select[^>]*multiple/);
  assert.match(app, /definition\.type\s*===\s*"select"[\s\S]*?definition\.config\?\.options/);
  assert.match(app, /definition\.type\s*===\s*"person"[\s\S]*?project\.people/);
  assert.match(app, /definition\.type\s*===\s*"attachment"[\s\S]*?附件功能待啟用/);
  assert.match(app, /input\.type\s*===\s*"checkbox"[\s\S]*?input\.checked/);
  assert.match(app, /input\.multiple[\s\S]*?selectedOptions/);
  assert.match(app, /definition\.type\s*===\s*"number"[\s\S]*?input\.value\s*===\s*""\s*\?\s*null/);
  assert.match(app, /normalizePropertyValue\(definition,\s*raw\)/);
  assert.doesNotMatch(
    app,
    /\[input\.dataset\.propertyDefinitionId\]\s*:\s*parseInput\(input\)/
  );
});

test("invalid custom property input is rejected before state updates", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

  assert.match(
    app,
    /try\s*\{[\s\S]*?normalizePropertyValue\(definition,\s*raw\)[\s\S]*?\}\s*catch\s*\(error\)\s*\{[\s\S]*?toast\([^;]+;[\s\S]*?return;/
  );
  assert.match(
    app,
    /normalizePropertyValue\(definition,\s*raw\)[\s\S]*?updateSelectedNodeDebounced/
  );
});

test("autosave validates the project before writing storage", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  const persistBody = app.match(/async function persistNow\(\)\s*\{([\s\S]*?)\n\}/)?.[1] || "";

  assert.match(app, /validateProject/);
  assert.match(persistBody, /validateProject\(state\.project\)/);
  assert.match(persistBody, /validateProject\(state\.project\)[\s\S]*?saveProject\(state\.project\)/);
  assert.match(persistBody, /catch\s*\(error\)[\s\S]*?保存失敗[\s\S]*?toast/);
});

test("imported identifiers are escaped before entering HTML and SVG attributes", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

  assert.match(app, /data-project-id="\$\{escapeAttribute\(project\.project\.id\)\}"/);
  assert.match(app, /data-graph-id="\$\{escapeAttribute\(crumb\.id\)\}"/);
  assert.match(app, /data-table-node-id="\$\{escapeAttribute\(node\.id\)\}"/);
  assert.match(app, /data-node-id="\$\{escapeAttribute\(node\.id\)\}"/);
  assert.match(app, /data-edge-id="\$\{escapeAttribute\(edge\.id\)\}"/);
  assert.match(app, /data-warning-node="\$\{escapeAttribute\(item\.nodeId\s*\|\|\s*""\)\}"/);
  assert.match(app, /data-property-id="\$\{id\}"/);
  assert.match(app, /<option value="\$\{escapeAttribute\(option\.id\)\}"/);
  assert.match(app, /value="\$\{escapeAttribute\(key\)\}"/);
});

test("node status labels are escaped before entering HTML text", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

  assert.match(app, /escapeHtml\(statusLabel\(node\.status\)\)/);
  assert.doesNotMatch(app, /\$\{statusLabel\(node\.status\)\}/);
});

test("external node IDs are never interpolated into CSS selectors", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

  assert.match(app, /function findNodeCard\(nodeId\)/);
  assert.match(
    app,
    /querySelectorAll\("\[data-node-id\]"\)[\s\S]*?card\.dataset\.nodeId\s*===\s*String\(nodeId\)/
  );
  assert.doesNotMatch(app, /querySelector\(`\[data-node-id="\$\{/);

  const redrawBody = app.match(/function redrawEdgesFromDom\(\)\s*\{([\s\S]*?)\n\}/)?.[1] || "";
  const portBody = app.match(/function getPortCenter\(nodeId,\s*portType\)\s*\{([\s\S]*?)\n\}/)?.[1] || "";
  assert.match(redrawBody, /findNodeCard\(node\.id\)/);
  assert.match(portBody, /findNodeCard\(nodeId\)/);
});
