const DATABASE_NAME = "factory-flow-master";
const PROJECTS_STORE = "projects";
const ATTACHMENTS_STORE = "attachments";
const ATTACHMENTS_PROJECT_INDEX = "projectId";
const DATABASE_VERSION = 3;

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_PROJECT_ATTACHMENT_BYTES = 250 * 1024 * 1024;

const defaultRepository = createProjectRepository(createIndexedDbAdapter());

export function createProjectRepository(adapter = createIndexedDbAdapter()) {
  return {
    listProjects: () => adapter.listProjects(),
    getProject: (id) => adapter.getProject(id),
    saveProject: (project) => adapter.saveProject(project),
    async deleteProject(id) {
      await adapter.deleteProject(id);
    },
    listAttachments: (projectId) => adapter.listAttachments(projectId),
    getAttachment: (id) => adapter.getAttachment(id),
    async saveAttachment(record) {
      const attachment = validateAttachmentRecord(record);
      const existing = await adapter.listAttachments(attachment.projectId);
      assertProjectCapacity(existing, attachment);
      await adapter.saveAttachment(attachment);
      return cloneAttachment(attachment);
    },
    async deleteAttachment(id) {
      await adapter.deleteAttachment(id);
    },
    async replaceProjectBundle({ project, attachments }) {
      if (!project || !project.project || typeof project.project.id !== "string" || project.project.id === "") {
        throw new Error("Project bundle requires project.project.id");
      }
      if (!Array.isArray(attachments)) {
        throw new Error("Project bundle attachments must be an array");
      }

      const projectId = project.project.id;
      const validatedAttachments = attachments.map((attachment) => validateAttachmentRecord(attachment));
      for (const attachment of validatedAttachments) {
        if (attachment.projectId !== projectId) {
          throw new Error("Attachment projectId must match bundle project id");
        }
      }
      assertProjectBundleCapacity(validatedAttachments);

      await adapter.replaceProjectBundle({
        project: cloneProject(project),
        attachments: validatedAttachments.map(cloneAttachment)
      });

      return {
        project: cloneProject(project),
        attachments: validatedAttachments.map(cloneAttachment)
      };
    },
    async deleteUnreferencedAttachments(project) {
      if (!project || !project.project || typeof project.project.id !== "string") {
        throw new Error("Project is required to delete unreferenced attachments");
      }
      const referencedIds = collectReferencedAttachmentIds(project);
      const attachments = await adapter.listAttachments(project.project.id);

      await Promise.all(
        attachments
          .filter((attachment) => !referencedIds.has(attachment.id))
          .map((attachment) => adapter.deleteAttachment(attachment.id))
      );
    }
  };
}

export function createMemoryStorageAdapter() {
  let projects = new Map();
  let attachments = new Map();

  return {
    async listProjects() {
      return Array.from(projects.values()).map(cloneProject);
    },
    async getProject(id) {
      const project = projects.get(id);
      return project ? cloneProject(project) : undefined;
    },
    async saveProject(project) {
      const cloned = cloneProject(project);
      projects.set(projectIdFromProject(cloned), cloned);
      return cloneProject(cloned);
    },
    async deleteProject(id) {
      projects.delete(id);
      for (const [attachmentId, attachment] of attachments) {
        if (attachment.projectId === id) {
          attachments.delete(attachmentId);
        }
      }
    },
    async listAttachments(projectId) {
      return Array.from(attachments.values())
        .filter((attachment) => attachment.projectId === projectId)
        .map(cloneAttachment);
    },
    async getAttachment(id) {
      const attachment = attachments.get(id);
      return attachment ? cloneAttachment(attachment) : undefined;
    },
    async saveAttachment(record) {
      const cloned = cloneAttachment(record);
      attachments.set(cloned.id, cloned);
      return cloneAttachment(cloned);
    },
    async deleteAttachment(id) {
      attachments.delete(id);
    },
    async replaceProjectBundle({ project, attachments: nextAttachments }) {
      const previousProjects = projects;
      const previousAttachments = attachments;
      projects = cloneProjectMap(projects);
      attachments = cloneAttachmentMap(attachments);

      try {
        const projectId = projectIdFromProject(project);
        for (const [attachmentId, attachment] of attachments) {
          if (attachment.projectId === projectId) {
            attachments.delete(attachmentId);
          }
        }
        for (const attachment of nextAttachments) {
          const clonedAttachment = cloneAttachment(attachment);
          attachments.set(clonedAttachment.id, clonedAttachment);
        }
        projects.set(projectId, cloneProject(project));
      } catch (error) {
        projects = previousProjects;
        attachments = previousAttachments;
        throw error;
      }
    }
  };
}

export function createIndexedDbAdapter(indexedDb = globalThis.indexedDB) {
  return {
    async listProjects() {
      const database = await openDatabase(indexedDb);
      return request(database.transaction(PROJECTS_STORE).objectStore(PROJECTS_STORE).getAll());
    },
    async getProject(id) {
      const database = await openDatabase(indexedDb);
      return request(database.transaction(PROJECTS_STORE).objectStore(PROJECTS_STORE).get(id));
    },
    async saveProject(project) {
      const database = await openDatabase(indexedDb);
      const transaction = database.transaction(PROJECTS_STORE, "readwrite");
      transaction.objectStore(PROJECTS_STORE).put(project);
      await transactionDone(transaction);
      return project;
    },
    async deleteProject(id) {
      const database = await openDatabase(indexedDb);
      const transaction = database.transaction([PROJECTS_STORE, ATTACHMENTS_STORE], "readwrite");
      transaction.objectStore(PROJECTS_STORE).delete(id);
      queueDeleteAttachmentsForProject(transaction.objectStore(ATTACHMENTS_STORE), id, keyRangeFor(indexedDb));
      await transactionDone(transaction);
    },
    async listAttachments(projectId) {
      const database = await openDatabase(indexedDb);
      const store = database.transaction(ATTACHMENTS_STORE).objectStore(ATTACHMENTS_STORE);
      return getAttachmentsByProjectId(store, projectId, keyRangeFor(indexedDb));
    },
    async getAttachment(id) {
      const database = await openDatabase(indexedDb);
      return request(database.transaction(ATTACHMENTS_STORE).objectStore(ATTACHMENTS_STORE).get(id));
    },
    async saveAttachment(record) {
      const database = await openDatabase(indexedDb);
      const transaction = database.transaction(ATTACHMENTS_STORE, "readwrite");
      transaction.objectStore(ATTACHMENTS_STORE).put(record);
      await transactionDone(transaction);
      return record;
    },
    async deleteAttachment(id) {
      const database = await openDatabase(indexedDb);
      const transaction = database.transaction(ATTACHMENTS_STORE, "readwrite");
      transaction.objectStore(ATTACHMENTS_STORE).delete(id);
      await transactionDone(transaction);
    },
    async replaceProjectBundle({ project, attachments }) {
      const database = await openDatabase(indexedDb);
      const transaction = database.transaction([PROJECTS_STORE, ATTACHMENTS_STORE], "readwrite");
      const attachmentStore = transaction.objectStore(ATTACHMENTS_STORE);
      const projectId = projectIdFromProject(project);

      queueDeleteAttachmentsForProject(attachmentStore, projectId, keyRangeFor(indexedDb), () => {
        for (const attachment of attachments) {
          attachmentStore.put(attachment);
        }
        transaction.objectStore(PROJECTS_STORE).put(project);
      });
      await transactionDone(transaction);
    }
  };
}

export function listProjects() {
  return defaultRepository.listProjects();
}

export function getProject(id) {
  return defaultRepository.getProject(id);
}

export function saveProject(project) {
  return defaultRepository.saveProject(project);
}

export function deleteProject(id) {
  return defaultRepository.deleteProject(id);
}

export function listAttachments(projectId) {
  return defaultRepository.listAttachments(projectId);
}

export function replaceProjectBundle(bundle) {
  return defaultRepository.replaceProjectBundle(bundle);
}

export function getAttachment(id) {
  return defaultRepository.getAttachment(id);
}

export function saveAttachment(record) {
  return defaultRepository.saveAttachment(record);
}

export function deleteUnreferencedAttachments(project) {
  return defaultRepository.deleteUnreferencedAttachments(project);
}

function validateAttachmentRecord(record) {
  if (!record || typeof record !== "object") {
    throw new Error("Attachment record is required");
  }
  for (const field of ["id", "projectId", "name", "type"]) {
    if (typeof record[field] !== "string" || record[field] === "") {
      throw new Error(`Attachment ${field} must be a non-empty string`);
    }
  }
  if (!Number.isFinite(record.size) || record.size < 0) {
    throw new Error("Attachment size must be a finite nonnegative number");
  }
  if (record.size > MAX_ATTACHMENT_BYTES) {
    throw new Error("Attachment size exceeds the maximum attachment size");
  }
  validateBlobLike(record.blob);
  if (Number.isFinite(record.blob.size) && record.size !== record.blob.size) {
    throw new Error("Attachment size must match blob size");
  }

  return cloneAttachment(record);
}

function validateBlobLike(blob) {
  if (!blob || typeof blob !== "object") {
    throw new Error("Attachment blob must be Blob-like");
  }
  if (!Number.isFinite(blob.size) || blob.size < 0) {
    throw new Error("Attachment blob size must be a finite nonnegative number");
  }
  if ("type" in blob && typeof blob.type !== "string") {
    throw new Error("Attachment blob type must be a string");
  }
  for (const method of ["text", "arrayBuffer"]) {
    if (method in blob && typeof blob[method] !== "function") {
      throw new Error(`Attachment blob ${method} must be a function when present`);
    }
  }
}

function assertProjectCapacity(existingAttachments, nextAttachment) {
  const total = existingAttachments
    .filter((attachment) => attachment.id !== nextAttachment.id)
    .reduce((sum, attachment) => sum + attachment.size, nextAttachment.size);

  if (total > MAX_PROJECT_ATTACHMENT_BYTES) {
    throw new Error("Project attachment capacity exceeded");
  }
}

function assertProjectBundleCapacity(attachments) {
  const total = attachments.reduce((sum, attachment) => sum + attachment.size, 0);
  if (total > MAX_PROJECT_ATTACHMENT_BYTES) {
    throw new Error("Project attachment capacity exceeded");
  }
}

function collectReferencedAttachmentIds(project) {
  const definitions = Array.isArray(project.propertyDefinitions) ? project.propertyDefinitions : [];
  const attachmentDefinitionIds = new Set(
    definitions.filter((definition) => definition?.type === "attachment").map((definition) => definition.id)
  );
  const referencedIds = new Set();

  for (const node of Array.isArray(project.nodes) ? project.nodes : []) {
    const values = node?.propertyValues && typeof node.propertyValues === "object" ? node.propertyValues : {};
    for (const propertyId of attachmentDefinitionIds) {
      const value = values[propertyId];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === "string" && item !== "") {
            referencedIds.add(item);
          }
        }
      } else if (typeof value === "string" && value !== "") {
        referencedIds.add(value);
      }
    }
  }

  return referencedIds;
}

function projectIdFromProject(project) {
  if (!project || !project.project || typeof project.project.id !== "string" || project.project.id === "") {
    throw new Error("Project requires project.id");
  }
  return project.project.id;
}

function cloneProject(project) {
  return cloneValue(project);
}

function cloneAttachment(record) {
  return cloneValue(record);
}

function cloneValue(value) {
  if (value === null || typeof value !== "object" || isBlobLike(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(cloneValue);
  }
  const clone = {};
  for (const [key, item] of Object.entries(value)) {
    clone[key] = cloneValue(item);
  }
  return clone;
}

function isBlobLike(value) {
  return (
    value &&
    typeof value === "object" &&
    Number.isFinite(value.size) &&
    !("blob" in value) &&
    !("projectId" in value) &&
    ("type" in value || "text" in value || "arrayBuffer" in value)
  );
}

function cloneProjectMap(projects) {
  return new Map(Array.from(projects, ([id, project]) => [id, cloneProject(project)]));
}

function cloneAttachmentMap(attachments) {
  return new Map(Array.from(attachments, ([id, attachment]) => [id, cloneAttachment(attachment)]));
}

function openDatabase(indexedDb) {
  if (!indexedDb || typeof indexedDb.open !== "function") {
    return Promise.reject(new Error("IndexedDB unavailable: globalThis.indexedDB is not available"));
  }

  return new Promise((resolve, reject) => {
    let openRequest;
    try {
      openRequest = indexedDb.open(DATABASE_NAME, DATABASE_VERSION);
    } catch (error) {
      reject(error);
      return;
    }

    openRequest.onupgradeneeded = () => {
      const database = openRequest.result;
      if (!database.objectStoreNames.contains(PROJECTS_STORE)) {
        database.createObjectStore(PROJECTS_STORE, { keyPath: "project.id" });
      }
      if (!database.objectStoreNames.contains(ATTACHMENTS_STORE)) {
        const attachmentStore = database.createObjectStore(ATTACHMENTS_STORE, { keyPath: "id" });
        attachmentStore.createIndex(ATTACHMENTS_PROJECT_INDEX, "projectId", { unique: false });
      } else {
        const attachmentStore = openRequest.transaction.objectStore(ATTACHMENTS_STORE);
        if (!attachmentStore.indexNames.contains(ATTACHMENTS_PROJECT_INDEX)) {
          attachmentStore.createIndex(ATTACHMENTS_PROJECT_INDEX, "projectId", { unique: false });
        }
      }
    };
    openRequest.onsuccess = () => resolve(openRequest.result);
    openRequest.onerror = () => reject(openRequest.error);
  });
}

function request(value) {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function keyRangeFor(indexedDb) {
  return indexedDb?.IDBKeyRange ?? globalThis.IDBKeyRange;
}

async function getAttachmentsByProjectId(store, projectId, keyRange = globalThis.IDBKeyRange) {
  const attachments = await request(attachmentsByProjectRequest(store, projectId, keyRange));
  return attachments.filter((attachment) => attachment.projectId === projectId);
}

function queueDeleteAttachmentsForProject(store, projectId, keyRange = globalThis.IDBKeyRange, afterDelete = () => {}) {
  const readRequest = attachmentsByProjectRequest(store, projectId, keyRange);
  readRequest.onsuccess = () => {
    for (const attachment of readRequest.result.filter((item) => item.projectId === projectId)) {
      store.delete(attachment.id);
    }
    afterDelete();
  };
}

function attachmentsByProjectRequest(store, projectId, keyRange = globalThis.IDBKeyRange) {
  if (keyRange && store.index) {
    return store.index(ATTACHMENTS_PROJECT_INDEX).getAll(keyRange.only(projectId));
  }

  return store.getAll();
}
