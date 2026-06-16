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

test("memory adapter replaceProjectBundle rolls back write-stage failures", async () => {
  const adapter = createMemoryStorageAdapter();
  const originalProject = attachmentProject(["existing"]);
  await adapter.replaceProjectBundle({
    project: originalProject,
    attachments: [attachmentRecord({ id: "existing", name: "existing.txt" })]
  });

  const projectThatFailsAfterAttachmentWrites = {
    project: { id: "project-1", name: "流程" },
    nodes: [{ id: "node-1", propertyValues: { files: ["replacement"] } }],
    get failDuringFinalProjectClone() {
      throw new Error("forced write-stage failure");
    }
  };

  await assert.rejects(
    () => adapter.replaceProjectBundle({
      project: projectThatFailsAfterAttachmentWrites,
      attachments: [attachmentRecord({ id: "replacement", name: "replacement.txt" })]
    }),
    /forced write-stage failure/i
  );

  assert.deepEqual(
    (await adapter.listAttachments("project-1")).map((item) => item.id),
    ["existing"]
  );
  assert.deepEqual((await adapter.getProject("project-1")).nodes[0].propertyValues.files, ["existing"]);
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

test("indexeddb adapter upgrades to v2 and transactions project attachment bundles", async () => {
  const indexedDb = createFakeIndexedDb({ requireProjectIdIndex: true });
  const adapter = createIndexedDbAdapter(indexedDb);
  const repository = createProjectRepository(adapter);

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

  await repository.replaceProjectBundle({
    project: attachmentProject(["new-a", "new-b"]),
    attachments: [
      attachmentRecord({ id: "new-a", name: "new-a.txt" }),
      attachmentRecord({ id: "new-b", name: "new-b.txt" })
    ]
  });

  assert.deepEqual(indexedDb.openCalls, [{ name: "factory-flow-master", version: 2 }]);
  assert.deepEqual(indexedDb.database.storeDefinitions.projects, { keyPath: "project.id", indexes: {} });
  assert.deepEqual(indexedDb.database.storeDefinitions.attachments, {
    keyPath: "id",
    indexes: { projectId: { keyPath: "projectId", options: { unique: false } } }
  });
  assert.ok(indexedDb.database.indexReads > 0);
  assert.deepEqual(
    (await repository.listAttachments("project-1")).map((item) => item.id),
    ["new-a", "new-b"]
  );

  await repository.replaceProjectBundle({
    project: attachmentProject(["replacement"]),
    attachments: [attachmentRecord({ id: "replacement", name: "replacement.txt" })]
  });
  assert.deepEqual(
    (await repository.listAttachments("project-1")).map((item) => item.id),
    ["replacement"]
  );

  await repository.deleteProject("project-1");
  assert.equal(await repository.getProject("project-1"), undefined);
  assert.deepEqual(await repository.listAttachments("project-1"), []);
});

test("indexeddb adapter rejects unavailable indexedDB clearly", async () => {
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

function createFakeIndexedDb(options = {}) {
  const database = new FakeDatabase(options);
  return {
    database,
    IDBKeyRange: {
      only(value) {
        return { only: value };
      }
    },
    openCalls: [],
    open(name, version) {
      this.openCalls.push({ name, version });
      const openRequest = {};
      queueMicrotask(() => {
        openRequest.result = database;
        openRequest.onupgradeneeded?.();
        openRequest.onsuccess?.();
      });
      return openRequest;
    }
  };
}

class FakeDatabase {
  constructor(options) {
    this.options = options;
    this.indexReads = 0;
    this.storeDefinitions = {};
    this.storeData = {};
    this.objectStoreNames = {
      contains: (name) => Object.hasOwn(this.storeDefinitions, name)
    };
  }

  createObjectStore(name, options) {
    this.storeDefinitions[name] = { keyPath: options.keyPath, indexes: {} };
    this.storeData[name] = new Map();
    return new FakeObjectStore(this, name);
  }

  transaction(storeNames) {
    const transaction = new FakeTransaction(this, Array.isArray(storeNames) ? storeNames : [storeNames]);
    queueMicrotask(() => transaction.complete());
    return transaction;
  }
}

class FakeTransaction {
  constructor(database, storeNames) {
    this.database = database;
    this.storeNames = storeNames;
    this.error = null;
    this.completed = false;
    this.completeHandler = null;
  }

  set oncomplete(handler) {
    this.completeHandler = handler;
    if (this.completed && handler) {
      queueMicrotask(handler);
    }
  }

  get oncomplete() {
    return this.completeHandler;
  }

  objectStore(name) {
    assert.ok(this.storeNames.includes(name), `transaction did not include ${name}`);
    return new FakeObjectStore(this.database, name);
  }

  complete() {
    this.completed = true;
    this.completeHandler?.();
  }
}

class FakeObjectStore {
  constructor(database, name) {
    this.database = database;
    this.name = name;
  }

  createIndex(name, keyPath, options) {
    this.database.storeDefinitions[this.name].indexes[name] = { keyPath, options };
  }

  index(name) {
    assert.ok(Object.hasOwn(this.database.storeDefinitions[this.name].indexes, name));
    return {
      getAll: (range) => {
        this.database.indexReads += 1;
        return fakeRequest(
          Array.from(this.database.storeData[this.name].values()).filter((record) => record.projectId === range.only)
        );
      }
    };
  }

  getAll() {
    if (this.database.options.requireProjectIdIndex && this.name === "attachments") {
      throw new Error("attachments must be read through the projectId index");
    }
    return fakeRequest(Array.from(this.database.storeData[this.name].values()));
  }

  get(id) {
    return fakeRequest(this.database.storeData[this.name].get(id));
  }

  put(record) {
    this.database.storeData[this.name].set(valueAtKeyPath(record, this.database.storeDefinitions[this.name].keyPath), record);
    return fakeRequest(undefined);
  }

  delete(id) {
    this.database.storeData[this.name].delete(id);
    return fakeRequest(undefined);
  }
}

function fakeRequest(result) {
  const request = { result };
  queueMicrotask(() => request.onsuccess?.());
  return request;
}

function valueAtKeyPath(record, keyPath) {
  return keyPath.split(".").reduce((value, property) => value?.[property], record);
}
