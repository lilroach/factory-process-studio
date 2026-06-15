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
