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
