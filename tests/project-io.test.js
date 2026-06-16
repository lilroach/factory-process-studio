import test from "node:test";
import assert from "node:assert/strict";

import { addNode, createProject, serializeProject } from "../core/model.js";
import {
  deserializeProjectBundle,
  estimateProjectBundleBytes,
  prepareImportedCopy,
  serializeProjectBundle
} from "../core/project-io.js";
import { createLibraryFeature } from "../features/library/index.js";

test("serializes and deserializes project bundles with attachment bodies", async () => {
  const project = attachmentProject();
  const attachment = attachmentRecord({
    id: "attachment-1",
    blob: new Blob([new Uint8Array([0, 1, 2, 253, 254, 255])], { type: "application/octet-stream" })
  });

  const text = await serializeProjectBundle({ project, attachments: [attachment] });
  const bundle = await deserializeProjectBundle(text);

  assert.equal(bundle.project.project.id, "project-1");
  assert.equal(bundle.attachments.length, 1);
  assert.deepEqual(new Uint8Array(await bundle.attachments[0].blob.arrayBuffer()), new Uint8Array([0, 1, 2, 253, 254, 255]));
  assert.equal(bundle.attachments[0].projectId, "project-1");
  assert.equal(bundle.attachments[0].size, 6);
});

test("rejects malformed attachment base64 before repository writes", async () => {
  const bundle = await bundleFixture();
  bundle.attachments[0].base64 = "not valid base64!!!";

  await assert.rejects(
    () => deserializeProjectBundle(JSON.stringify(bundle)),
    /base64/i
  );
});

test("rejects attachment size mismatches before repository writes", async () => {
  const bundle = await bundleFixture();
  bundle.attachments[0].size += 1;

  await assert.rejects(
    () => deserializeProjectBundle(JSON.stringify(bundle)),
    /size/i
  );
});

test("rejects unsupported bundle versions and duplicate attachment ids", async () => {
  const future = await bundleFixture();
  future.bundleVersion = 99;
  await assert.rejects(() => deserializeProjectBundle(JSON.stringify(future)), /bundle.*version|版本/i);

  const duplicate = await bundleFixture();
  duplicate.attachments.push({
    ...duplicate.attachments[0],
    name: "duplicate.txt"
  });
  await assert.rejects(() => deserializeProjectBundle(JSON.stringify(duplicate)), /duplicate|重複/i);
});

test("rejects invalid project schema and property values through model validation", async () => {
  const future = await bundleFixture();
  future.project.schemaVersion = 99;
  await assert.rejects(() => deserializeProjectBundle(JSON.stringify(future)), /不支援的格式版本/);

  const invalidProperty = await bundleFixture();
  invalidProperty.project.propertyDefinitions = [];
  await assert.rejects(() => deserializeProjectBundle(JSON.stringify(invalidProperty)), /propertyDefinitions/i);
});

test("prepareImportedCopy clones a bundle with a new project id and attachment project ids", async () => {
  const bundle = await deserializeProjectBundle(await serializeProjectBundle({
    project: attachmentProject("原專案 - 匯入"),
    attachments: [attachmentRecord({ id: "attachment-1" })]
  }));

  const copy = prepareImportedCopy(bundle);

  assert.notEqual(copy.project.project.id, bundle.project.project.id);
  assert.equal(copy.project.project.name, "原專案 - 匯入 - 複本");
  assert.equal(copy.attachments[0].projectId, copy.project.project.id);
  assert.equal(bundle.attachments[0].projectId, "project-1");
});

test("prepareImportedCopy rewrites copied attachment ids and node property values", async () => {
  const project = attachmentProject("附件副本");
  project.propertyDefinitions.push({
    id: "property-inactive-files",
    key: "inactiveFiles",
    name: "Inactive files",
    description: "",
    group: "custom",
    type: "attachment",
    required: false,
    active: false,
    system: false,
    defaultValue: null,
    display: { card: false, table: false, inspector: false },
    order: 101,
    config: {}
  });
  project.nodes[0].propertyValues["property-files"] = ["attachment-1", "missing-attachment"];
  project.nodes[0].propertyValues["property-inactive-files"] = ["attachment-2"];
  const bundle = await deserializeProjectBundle(await serializeProjectBundle({
    project,
    attachments: [
      attachmentRecord({ id: "attachment-1", name: "first.txt" }),
      attachmentRecord({ id: "attachment-2", name: "second.txt" })
    ]
  }));
  bundle.project.nodes[0].propertyValues["property-inactive-files"] = "attachment-2";

  const copy = prepareImportedCopy(bundle);
  const copiedIds = copy.attachments.map((attachment) => attachment.id);

  assert.equal(new Set(copiedIds).size, 2);
  assert.ok(copiedIds.every((id) => !["attachment-1", "attachment-2"].includes(id)));
  assert.deepEqual(copy.project.nodes[0].propertyValues["property-files"], [copiedIds[0], "missing-attachment"]);
  assert.equal(copy.project.nodes[0].propertyValues["property-inactive-files"], copiedIds[1]);
  assert.deepEqual(bundle.project.nodes[0].propertyValues["property-files"], ["attachment-1", "missing-attachment"]);
  assert.equal(bundle.project.nodes[0].propertyValues["property-inactive-files"], "attachment-2");
  assert.deepEqual(bundle.attachments.map((attachment) => attachment.id), ["attachment-1", "attachment-2"]);
});

test("accepts project-only JSON as a backward-compatible empty bundle", async () => {
  const project = attachmentProject();

  const bundle = await deserializeProjectBundle(serializeProject(project));

  assert.equal(bundle.project.project.id, "project-1");
  assert.deepEqual(bundle.attachments, []);
});

test("estimates bundle JSON bytes including base64 attachment expansion", () => {
  const project = attachmentProject();

  assert.ok(estimateProjectBundleBytes(project, [attachmentRecord({ size: 3 })]) >= 4);
});

test("library export downloads a complete backup bundle with attachments", async () => {
  const project = attachmentProject();
  let downloadedBlob = null;
  const link = {
    set href(value) { this._href = value; },
    get href() { return this._href; },
    click() { downloadedBlob = createdBlob; }
  };
  let createdBlob = null;
  const previousUrl = globalThis.URL;
  globalThis.URL = {
    createObjectURL(blob) {
      createdBlob = blob;
      return "blob:backup";
    },
    revokeObjectURL() {}
  };
  const toasts = [];

  try {
    const feature = createLibraryFeature({
      store: { getState: () => ({ project }) },
      repository: {
        listAttachments: async () => [attachmentRecord({ id: "attachment-1" })]
      },
      window: { confirm: () => true },
      document: { createElement: () => link },
      toast: (message) => toasts.push(message)
    });

    await feature.exportProject();
    const bundle = await deserializeProjectBundle(await downloadedBlob.text());

    assert.equal(link.download, "流程.vsm.json");
    assert.equal(bundle.attachments.length, 1);
    assert.match(toasts.at(-1), /完整備份/);
  } finally {
    globalThis.URL = previousUrl;
  }
});

test("library import requires explicit replace choice when a project id already exists", async () => {
  const project = attachmentProject("匯入流程");
  const importedText = await serializeProjectBundle({
    project,
    attachments: [attachmentRecord({ id: "attachment-1" })]
  });
  const writes = [];
  const prompts = [];
  const feature = createLibraryFeature({
    store: { updateEphemeral() {} },
    repository: {
      getProject: async () => ({ ...project, updatedAt: "2025-01-01T00:00:00.000Z" }),
      replaceProjectBundle: async (bundle) => writes.push(bundle),
      listProjects: async () => []
    },
    window: {
      prompt(message, fallback) {
        prompts.push(message);
        return fallback;
      }
    },
    toast: () => {}
  });

  await feature.importFile(fileEvent(importedText));

  assert.equal(writes.length, 1);
  assert.equal(writes[0].project.project.id, "project-1");
  assert.match(prompts[0], /覆蓋|複製/);
  assert.match(prompts[0], /2025-01-01/);
});

test("library import copies instead of silently overwriting when requested", async () => {
  const project = attachmentProject("匯入流程");
  const importedText = await serializeProjectBundle({
    project,
    attachments: [attachmentRecord({ id: "attachment-1" })]
  });
  const writes = [];
  const feature = createLibraryFeature({
    store: { updateEphemeral() {} },
    repository: {
      getProject: async () => project,
      replaceProjectBundle: async (bundle) => writes.push(bundle),
      listProjects: async () => []
    },
    window: { prompt: () => "copy" },
    toast: () => {}
  });

  await feature.importFile(fileEvent(importedText));

  assert.equal(writes.length, 1);
  assert.notEqual(writes[0].project.project.id, "project-1");
  assert.equal(writes[0].attachments[0].projectId, writes[0].project.project.id);
});

function attachmentProject(name = "流程") {
  let project = createProject({ name });
  project.project.id = "project-1";
  project.graphs[0].id = "main";
  project.project.mainGraphId = "main";
  project = addNode(project, "main", { id: "node-1", name: "檢驗" });
  project.propertyDefinitions.push({
    id: "property-files",
    key: "files",
    name: "Files",
    description: "",
    group: "custom",
    type: "attachment",
    required: false,
    active: true,
    system: false,
    defaultValue: [],
    display: { card: false, table: true, inspector: true },
    order: 100,
    config: {}
  });
  project.nodes[0].propertyValues["property-files"] = ["attachment-1"];
  return project;
}

function attachmentRecord(overrides = {}) {
  const blob = overrides.blob ?? new Blob(["hello"], { type: overrides.type ?? "text/plain" });
  return {
    id: "attachment-1",
    projectId: "project-1",
    name: "file.txt",
    type: blob.type || "text/plain",
    size: blob.size,
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
    blob,
    ...overrides
  };
}

async function bundleFixture() {
  return JSON.parse(await serializeProjectBundle({
    project: attachmentProject(),
    attachments: [attachmentRecord({ id: "attachment-1" })]
  }));
}

function fileEvent(text) {
  return {
    target: {
      value: "project.vsm.json",
      files: [{ text: async () => text }]
    }
  };
}
