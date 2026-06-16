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

test("indexeddb adapter upgrades to v3 and transactions project attachment bundles", async () => {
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

  assert.deepEqual(indexedDb.openCalls, [{ name: "factory-flow-master", version: 3 }]);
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

test("indexeddb adapter repairs missing attachment projectId index during upgrade", async () => {
  const indexedDb = createFakeIndexedDb({
    existingStores: {
      projects: { keyPath: "project.id", indexes: {} },
      attachments: { keyPath: "id", indexes: {} }
    }
  });

  await createIndexedDbAdapter(indexedDb).listProjects();

  assert.deepEqual(indexedDb.openCalls, [{ name: "factory-flow-master", version: 3 }]);
  assert.deepEqual(indexedDb.database.storeDefinitions.attachments.indexes, {
    projectId: { keyPath: "projectId", options: { unique: false } }
  });
});

test("indexeddb adapter rolls back replacement when a later write fails", async () => {
  const indexedDb = createFakeIndexedDb({ requireProjectIdIndex: true });
  const repository = createProjectRepository(createIndexedDbAdapter(indexedDb));
  await repository.replaceProjectBundle({
    project: attachmentProject(["existing"]),
    attachments: [attachmentRecord({ id: "existing", name: "existing.txt" })]
  });

  indexedDb.database.failPutIds.add("bad-write");
  await assert.rejects(
    () =>
      repository.replaceProjectBundle({
        project: attachmentProject(["replacement", "bad-write"]),
        attachments: [
          attachmentRecord({ id: "replacement", name: "replacement.txt" }),
          attachmentRecord({ id: "bad-write", name: "bad-write.txt" })
        ]
      }),
    /forced put failure/i
  );

  assert.deepEqual(
    (await repository.listAttachments("project-1")).map((item) => item.id),
    ["existing"]
  );
  assert.deepEqual((await repository.getProject("project-1")).nodes[0].propertyValues.files, ["existing"]);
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
        openRequest.transaction = new FakeTransaction(database, Object.keys(database.storeDefinitions), "versionchange");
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
    this.failPutIds = new Set();
    this.storeDefinitions = cloneStoreDefinitions(options.existingStores ?? {});
    this.storeData = {};
    for (const name of Object.keys(this.storeDefinitions)) {
      this.storeData[name] = new Map();
    }
    this.objectStoreNames = {
      contains: (name) => Object.hasOwn(this.storeDefinitions, name)
    };
  }

  createObjectStore(name, options) {
    this.storeDefinitions[name] = { keyPath: options.keyPath, indexes: {} };
    this.storeData[name] = new Map();
    return new FakeObjectStore(this, name, null);
  }

  transaction(storeNames, mode = "readonly") {
    const transaction = new FakeTransaction(this, Array.isArray(storeNames) ? storeNames : [storeNames], mode);
    return transaction;
  }
}

class FakeTransaction {
  constructor(database, storeNames, mode) {
    this.database = database;
    this.storeNames = storeNames;
    this.mode = mode;
    this.error = null;
    this.active = true;
    this.pendingRequests = 0;
    this.finished = false;
    this.completeHandler = null;
    this.errorHandler = null;
    this.abortHandler = null;
    this.stagedStoreData = new Map();
    for (const name of storeNames) {
      this.stagedStoreData.set(name, cloneDataMap(database.storeData[name] ?? new Map()));
    }
    queueMicrotask(() => {
      this.active = false;
      this.maybeComplete();
    });
  }

  set oncomplete(handler) {
    this.completeHandler = handler;
  }

  get oncomplete() {
    return this.completeHandler;
  }

  set onerror(handler) {
    this.errorHandler = handler;
  }

  get onerror() {
    return this.errorHandler;
  }

  set onabort(handler) {
    this.abortHandler = handler;
  }

  get onabort() {
    return this.abortHandler;
  }

  objectStore(name) {
    assert.ok(this.storeNames.includes(name), `transaction did not include ${name}`);
    return new FakeObjectStore(this.database, name, this);
  }

  assertActive() {
    if (!this.active || this.finished) {
      throw new Error("TransactionInactiveError");
    }
  }

  request(work) {
    this.assertActive();
    this.pendingRequests += 1;
    const request = {};
    queueMicrotask(() => {
      if (this.finished) {
        return;
      }
      this.active = true;
      try {
        request.result = work();
        request.onsuccess?.();
      } catch (error) {
        request.error = error;
        this.abort(error);
        request.onerror?.();
      } finally {
        this.pendingRequests -= 1;
        this.active = false;
        this.maybeComplete();
      }
    });
    return request;
  }

  maybeComplete() {
    if (this.finished || this.active || this.pendingRequests > 0) {
      return;
    }
    this.finished = true;
    for (const [name, data] of this.stagedStoreData) {
      if (this.mode === "readwrite" || this.mode === "versionchange") {
        this.database.storeData[name] = data;
      }
    }
    this.completeHandler?.();
  }

  abort(error) {
    if (this.finished) {
      return;
    }
    this.finished = true;
    this.error = error;
    this.errorHandler?.();
    this.abortHandler?.();
  }
}

class FakeObjectStore {
  constructor(database, name, transaction) {
    this.database = database;
    this.name = name;
    this.transaction = transaction;
    this.indexNames = {
      contains: (indexName) => Object.hasOwn(this.database.storeDefinitions[this.name].indexes, indexName)
    };
  }

  createIndex(name, keyPath, options) {
    this.database.storeDefinitions[this.name].indexes[name] = { keyPath, options };
  }

  index(name) {
    assert.ok(Object.hasOwn(this.database.storeDefinitions[this.name].indexes, name));
    return {
      getAll: (range) => {
        return this.transaction.request(() => {
          this.database.indexReads += 1;
          return Array.from(this.data().values()).filter((record) => record.projectId === range.only);
        });
      }
    };
  }

  getAll() {
    if (this.database.options.requireProjectIdIndex && this.name === "attachments") {
      throw new Error("attachments must be read through the projectId index");
    }
    return this.transaction.request(() => Array.from(this.data().values()));
  }

  get(id) {
    return this.transaction.request(() => this.data().get(id));
  }

  put(record) {
    return this.transaction.request(() => {
      const id = valueAtKeyPath(record, this.database.storeDefinitions[this.name].keyPath);
      if (this.database.failPutIds.has(id)) {
        throw new Error(`forced put failure for ${id}`);
      }
      this.data().set(id, record);
      return undefined;
    });
  }

  delete(id) {
    return this.transaction.request(() => {
      this.data().delete(id);
      return undefined;
    });
  }

  data() {
    return this.transaction?.stagedStoreData.get(this.name) ?? this.database.storeData[this.name];
  }
}

function valueAtKeyPath(record, keyPath) {
  return keyPath.split(".").reduce((value, property) => value?.[property], record);
}

function cloneStoreDefinitions(definitions) {
  const clone = {};
  for (const [name, definition] of Object.entries(definitions)) {
    clone[name] = {
      keyPath: definition.keyPath,
      indexes: { ...definition.indexes }
    };
  }
  return clone;
}

function cloneDataMap(map) {
  return new Map(Array.from(map, ([key, value]) => [key, value]));
}
