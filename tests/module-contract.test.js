import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);

async function source(path) {
  return readFile(new URL(path, root), "utf8");
}

test("app is a small composition root wired to the editor store and feature factories", async () => {
  const app = await source("app.js");
  const lines = app.split(/\r?\n/).length;

  assert.ok(lines < 180, `app.js must stay below 180 lines; received ${lines}`);
  assert.match(app, /import\s*\{\s*createEditorStore\s*\}\s*from\s*["']\.\/editor\/store\.js["']/);
  for (const factory of [
    "createLibraryFeature",
    "createCanvasFeature",
    "createTableFeature",
    "createInspectorFeature",
    "createAnalysisFeature"
  ]) {
    assert.match(app, new RegExp(`\\b${factory}\\b`));
  }
  for (const forbidden of [
    "renderNodeCard",
    "nodeInspectorTemplate",
    "handleGlobalPointerMove",
    "escapeHtml",
    "formatNumber"
  ]) {
    assert.doesNotMatch(app, new RegExp(`function\\s+${forbidden}\\b`));
  }
});

test("feature modules expose uniform lifecycle factories without importing each other", async () => {
  const modules = [
    ["features/library/index.js", "createLibraryFeature"],
    ["features/canvas/index.js", "createCanvasFeature"],
    ["features/table/index.js", "createTableFeature"],
    ["features/inspector/index.js", "createInspectorFeature"],
    ["features/analysis/index.js", "createAnalysisFeature"]
  ];

  for (const [path, factoryName] of modules) {
    const module = await import(new URL(path, root));
    assert.equal(typeof module[factoryName], "function", `${path} must export ${factoryName}`);
    const feature = module[factoryName]({});
    assert.equal(typeof feature.bind, "function", `${factoryName}.bind`);
    assert.equal(typeof feature.render, "function", `${factoryName}.render`);
    assert.equal(typeof feature.destroy, "function", `${factoryName}.destroy`);

    const text = await source(path);
    assert.doesNotMatch(text, /from\s+["']\.\.\/(?:library|canvas|table|inspector|analysis)\//);
  }
});

test("canvas and inspector implementation live in their responsibility modules", async () => {
  const canvas = await source("features/canvas/index.js");
  const render = await source("features/canvas/render.js");
  const interactions = await source("features/canvas/interactions.js");
  const inspector = await source("features/inspector/index.js");
  const templates = await source("features/inspector/templates.js");

  assert.match(canvas, /createCanvasFeature/);
  assert.match(render, /renderNodeCard/);
  assert.match(interactions, /pointermove/);
  assert.match(inspector, /createInspectorFeature/);
  assert.match(templates, /nodeInspectorTemplate/);
  assert.doesNotMatch(templates, /\bstore\b/);
});

test("javascript checker recursively checks modules and ignores generated directories", async () => {
  const checker = await source("scripts/check-js.mjs");
  const packageJson = JSON.parse(await source("package.json"));

  assert.equal(packageJson.scripts.check, "node scripts/check-js.mjs");
  assert.match(checker, /node_modules/);
  assert.match(checker, /\.git/);
  assert.match(checker, /\.superpowers/);
  assert.match(checker, /\.od-skills/);
  assert.match(checker, /--check/);
});
