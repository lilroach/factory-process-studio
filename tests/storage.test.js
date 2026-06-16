import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_ATTACHMENT_BYTES,
  MAX_PROJECT_ATTACHMENT_BYTES,
  createIndexedDbAdapter,
  createMemoryStorageAdapter,
  createProjectRepository,
  deleteProject,
  getProject,
  listProjects,
  saveProject
} from "../core/storage.js";

test("exports legacy storage functions and repository factories", () => {
  assert.equal(typeof listProjects, "function");
  assert.equal(typeof getProject, "function");
  assert.equal(typeof saveProject, "function");
  assert.equal(typeof deleteProject, "function");
  assert.equal(typeof createProjectRepository, "function");
  assert.equal(typeof createIndexedDbAdapter, "function");
  assert.equal(typeof createMemoryStorageAdapter, "function");
  assert.equal(MAX_ATTACHMENT_BYTES, 25 * 1024 * 1024);
  assert.equal(MAX_PROJECT_ATTACHMENT_BYTES, 250 * 1024 * 1024);
});

test("memory adapter saves, gets and lists cloned projects", async () => {
  const repository = createProjectRepository(createMemoryStorageAdapter());
  const project = { project: { id: "project-1", name: "流程" }, nodes: [] };

  await repository.saveProject(project);
  project.project.name = "mutated";

  const stored = await repository.getProject("project-1");
  stored.project.name = "changed again";

  assert.equal((await repository.getProject("project-1")).project.name, "流程");
  assert.deepEqual(
    (await repository.listProjects()).map((item) => item.project.id),
    ["project-1"]
  );
});

test("stores attachment blobs separately from project metadata", async () => {
  const repository = createProjectRepository(createMemoryStorageAdapter());
  const project = attachmentProject(["attachment-1"]);
  const attachment = attachmentRecord({
    id: "attachment-1",
    projectId: "project-1",
    name: "note.txt",
    type: "text/plain",
    blob: new Blob(["hello"], { type: "text/plain" })
  });

  await repository.saveProject(project);
  await repository.saveAttachment(attachment);

  const storedProject = await repository.getProject("project-1");
  const storedAttachment = await repository.getAttachment("attachment-1");

  assert.equal("blob" in storedProject, false);
  assert.equal(storedAttachment.name, "note.txt");
  assert.equal(storedAttachment.size, 5);
  assert.equal(await storedAttachment.blob.text(), "hello");
  assert.deepEqual(await repository.listAttachments("project-1"), [storedAttachment]);
});

test("rejects single attachment and project total capacity overflow", async () => {
  const repository = createProjectRepository(createMemoryStorageAdapter());
  await repository.saveProject({ project: { id: "project-1", name: "流程" }, nodes: [] });

  await assert.rejects(
    () =>
      repository.saveAttachment(
        attachmentRecord({
          id: "too-large",
          size: MAX_ATTACHMENT_BYTES + 1,
          blob: blobLike(MAX_ATTACHMENT_BYTES + 1)
        })
      ),
    /attachment.*size|too large/i
  );

  for (let index = 0; index < 10; index += 1) {
    await repository.saveAttachment(
      attachmentRecord({
        id: `existing-${index}`,
        size: MAX_ATTACHMENT_BYTES,
        blob: blobLike(MAX_ATTACHMENT_BYTES)
      })
    );
  }
  await assert.rejects(
    () => repository.saveAttachment(attachmentRecord({ id: "overflow", size: 1, blob: blobLike(1) })),
    /project.*attachment.*size|capacity/i
  );
  assert.equal((await repository.listAttachments("project-1")).length, 10);
});

test("replaceProjectBundle rolls back memory writes on validation failure", async () => {
  const repository = createProjectRepository(createMemoryStorageAdapter());
  const originalProject = attachmentProject(["existing"]);
  await repository.replaceProjectBundle({
    project: originalProject,
    attachments: [attachmentRecord({ id: "existing", name: "existing.txt" })]
  });

  await assert.rejects(
    () =>
      repository.replaceProjectBundle({
        project: attachmentProject(["replacement"]),
        attachments: [
          attachmentRecord({ id: "replacement", name: "replacement.txt" }),
          attachmentRecord({ id: "bad", name: "", projectId: "project-1" })
        ]
      }),
    /name/i
  );

  assert.deepEqual(
    (await repository.listAttachments("project-1")).map((item) => item.id),
    ["existing"]
  );
  assert.deepEqual((await repository.getProject("project-1")).nodes[0].propertyValues.files, ["existing"]);
});

test("deleteProject cascades attachment deletion", async () => {
  const repository = createProjectRepository(createMemoryStorageAdapter());
  await repository.saveProject({ project: { id: "project-1", name: "流程" }, nodes: [] });
  await repository.saveAttachment(attachmentRecord({ id: "attachment-1" }));

  await repository.deleteProject("project-1");

  assert.equal(await repository.getProject("project-1"), undefined);
  assert.equal(await repository.getAttachment("attachment-1"), undefined);
  assert.deepEqual(await repository.listAttachments("project-1"), []);
});

test("deleteUnreferencedAttachments keeps only IDs referenced by attachment properties", async () => {
  const repository = createProjectRepository(createMemoryStorageAdapter());
  const project = {
    project: { id: "project-1", name: "流程" },
    propertyDefinitions: [
      { id: "files", type: "attachment" },
      { id: "singleFile", type: "attachment" },
      { id: "note", type: "text" }
    ],
    nodes: [
      { id: "node-1", propertyValues: { files: ["keep-array"], singleFile: "keep-single", note: "delete-me" } },
      { id: "node-2", propertyValues: { files: [null, "missing-ok"] } }
    ]
  };
  await repository.saveProject(project);
  for (const id of ["keep-array", "keep-single", "delete-me", "orphan"]) {
    await repository.saveAttachment(attachmentRecord({ id }));
  }

  await repository.deleteUnreferencedAttachments(project);

  assert.deepEqual(
    (await repository.listAttachments("project-1")).map((item) => item.id).sort(),
    ["keep-array", "keep-single"]
  );
});

test("attachment records are cloned defensively while preserving immutable blob reference", async () => {
  const repository = createProjectRepository(createMemoryStorageAdapter());
  const blob = new Blob(["hello"], { type: "text/plain" });
  const record = attachmentRecord({ id: "attachment-1", blob });
  await repository.saveProject({ project: { id: "project-1", name: "流程" }, nodes: [] });
  await repository.saveAttachment(record);
  record.name = "mutated";

  const stored = await repository.getAttachment("attachment-1");
  stored.name = "changed again";

  assert.equal((await repository.getAttachment("attachment-1")).name, "file.txt");
  assert.equal(stored.blob, blob);
});

test("indexeddb adapter exposes repository adapter methods and rejects unavailable indexedDB clearly", async () => {
  const adapter = createIndexedDbAdapter(fakeIndexedDb());

  for (const method of [
    "listProjects",
    "getProject",
    "saveProject",
    "deleteProject",
    "listAttachments",
    "getAttachment",
    "saveAttachment",
    "deleteAttachment",
    "replaceProjectBundle"
  ]) {
    assert.equal(typeof adapter[method], "function");
  }

  await assert.rejects(() => createIndexedDbAdapter(null).listProjects(), /indexeddb.*unavailable/i);
});

function attachmentProject(ids) {
  return {
    project: { id: "project-1", name: "流程" },
    propertyDefinitions: [{ id: "files", type: "attachment" }],
    nodes: [{ id: "node-1", propertyValues: { files: ids } }]
  };
}

function attachmentRecord(overrides = {}) {
  const blob = overrides.blob ?? new Blob(["hello"], { type: overrides.type ?? "text/plain" });
  const size = overrides.size ?? blob.size;
  return {
    id: "attachment-1",
    projectId: "project-1",
    name: "file.txt",
    type: "text/plain",
    size,
    blob,
    ...overrides
  };
}

function blobLike(size, type = "application/octet-stream") {
  return {
    size,
    type,
    async text() {
      return "";
    },
    async arrayBuffer() {
      return new ArrayBuffer(0);
    }
  };
}

function fakeIndexedDb() {
  return {
    open() {
      throw new Error("fake open should not be called by shape test");
    }
  };
}
