import { deserializeProject, serializeProject } from "./model.js";

const BUNDLE_VERSION = 1;
const BASE64_CHUNK_SIZE = 0x8000;
const IMPORT_SUFFIX = " - 匯入";
const COPY_SUFFIX = " - 複本";

export async function serializeProjectBundle({ project, attachments }) {
  if (!project) throw new Error("Project bundle requires project");
  if (!Array.isArray(attachments)) throw new Error("Project bundle attachments must be an array");

  const serializedProject = deserializeProject(serializeProject(project));
  const records = [];
  for (const [index, attachment] of attachments.entries()) {
    records.push(await serializeAttachment(attachment, index));
  }

  return JSON.stringify({
    bundleVersion: BUNDLE_VERSION,
    project: serializedProject,
    attachments: records
  }, null, 2);
}

export async function deserializeProjectBundle(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("JSON 格式無效");
  }

  const bundle = isBundleJson(value)
    ? value
    : { bundleVersion: BUNDLE_VERSION, project: value, attachments: [] };
  if (bundle.bundleVersion !== BUNDLE_VERSION) {
    throw new Error(`Unsupported project bundle version: ${bundle.bundleVersion ?? "unknown"}`);
  }
  if (!Array.isArray(bundle.attachments)) {
    throw new Error("Project bundle attachments must be an array");
  }

  const project = deserializeProject(JSON.stringify(bundle.project));
  const projectId = project.project.id;
  const attachments = [];
  const attachmentIds = new Set();
  for (const [index, attachment] of bundle.attachments.entries()) {
    const record = deserializeAttachment(attachment, index, projectId);
    if (attachmentIds.has(record.id)) {
      throw new Error(`attachments[${index}].id must be unique; duplicate ID: ${record.id}`);
    }
    attachmentIds.add(record.id);
    attachments.push(record);
  }

  return { project, attachments };
}

export function estimateProjectBundleBytes(project, attachments) {
  const projectBytes = new Blob([serializeProject(project)]).size;
  const attachmentBytes = (Array.isArray(attachments) ? attachments : []).reduce((sum, attachment) => {
    const size = Number.isFinite(attachment?.size) ? attachment.size : Number(attachment?.blob?.size || 0);
    return sum + Math.ceil(size / 3) * 4 + 256 + stringBytes(attachment?.id) + stringBytes(attachment?.name);
  }, 0);
  return projectBytes + attachmentBytes + 128;
}

export function prepareImportedCopy(bundle) {
  const project = structuredClone(bundle.project);
  const attachmentIdMap = new Map(bundle.attachments.map((attachment) => [attachment.id, crypto.randomUUID()]));
  const attachments = bundle.attachments.map((attachment) => ({
    ...cloneAttachmentPreservingBlob(attachment),
    id: attachmentIdMap.get(attachment.id)
  }));
  const newProjectId = crypto.randomUUID();
  const now = new Date().toISOString();

  project.project.id = newProjectId;
  project.project.name = importedCopyName(project.project.name);
  project.project.lastOpenedAt = now;
  project.createdAt = now;
  project.updatedAt = now;
  for (const attachment of attachments) {
    attachment.projectId = newProjectId;
  }
  rewriteAttachmentPropertyValues(project, attachmentIdMap);

  return { project, attachments };
}

async function serializeAttachment(attachment, index) {
  if (!isPlainObject(attachment)) throw new Error(`attachments[${index}] must be an object`);
  for (const field of ["id", "projectId", "name", "type"]) {
    if (typeof attachment[field] !== "string" || attachment[field] === "") {
      throw new Error(`attachments[${index}].${field} must be a non-empty string`);
    }
  }
  if (!Number.isFinite(attachment.size) || attachment.size < 0) {
    throw new Error(`attachments[${index}].size must be a finite nonnegative number`);
  }
  if (!attachment.blob || typeof attachment.blob.arrayBuffer !== "function") {
    throw new Error(`attachments[${index}].blob must support arrayBuffer()`);
  }
  const bytes = new Uint8Array(await attachment.blob.arrayBuffer());
  if (bytes.byteLength !== attachment.size) {
    throw new Error(`attachments[${index}].size must match blob size`);
  }

  return {
    id: attachment.id,
    projectId: attachment.projectId,
    name: attachment.name,
    type: attachment.type,
    size: attachment.size,
    createdAt: attachment.createdAt || "",
    updatedAt: attachment.updatedAt || "",
    base64: bytesToBase64(bytes)
  };
}

function deserializeAttachment(attachment, index, projectId) {
  if (!isPlainObject(attachment)) throw new Error(`attachments[${index}] must be an object`);
  for (const field of ["id", "projectId", "name", "type", "createdAt", "updatedAt", "base64"]) {
    if (typeof attachment[field] !== "string") {
      throw new Error(`attachments[${index}].${field} must be a string`);
    }
  }
  for (const field of ["id", "projectId", "name", "type"]) {
    if (attachment[field] === "") throw new Error(`attachments[${index}].${field} must be a non-empty string`);
  }
  if (attachment.projectId !== projectId) {
    throw new Error(`attachments[${index}].projectId must match project id`);
  }
  if (!Number.isFinite(attachment.size) || attachment.size < 0) {
    throw new Error(`attachments[${index}].size must be a finite nonnegative number`);
  }

  const bytes = base64ToBytes(attachment.base64, `attachments[${index}].base64`);
  if (bytes.byteLength !== attachment.size) {
    throw new Error(`attachments[${index}].size does not match decoded base64 bytes`);
  }

  return {
    id: attachment.id,
    projectId: attachment.projectId,
    name: attachment.name,
    type: attachment.type,
    size: attachment.size,
    createdAt: attachment.createdAt,
    updatedAt: attachment.updatedAt,
    blob: new Blob([bytes], { type: attachment.type })
  };
}

function isBundleJson(value) {
  return isPlainObject(value) && isPlainObject(value.project) && isPlainObject(value.project.project);
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.byteLength; offset += BASE64_CHUNK_SIZE) {
    binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + BASE64_CHUNK_SIZE));
  }
  if (typeof btoa === "function") return btoa(binary);
  return Buffer.from(binary, "binary").toString("base64");
}

function base64ToBytes(value, path) {
  if (!isValidBase64(value)) {
    throw new Error(`${path} is not valid base64`);
  }
  let binary;
  try {
    binary = typeof atob === "function" ? atob(value) : Buffer.from(value, "base64").toString("binary");
  } catch {
    throw new Error(`${path} is not valid base64`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let offset = 0; offset < binary.length; offset += BASE64_CHUNK_SIZE) {
    const chunk = binary.slice(offset, offset + BASE64_CHUNK_SIZE);
    for (let index = 0; index < chunk.length; index += 1) {
      bytes[offset + index] = chunk.charCodeAt(index);
    }
  }
  return bytes;
}

function isValidBase64(value) {
  return (
    typeof value === "string" &&
    value.length % 4 === 0 &&
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  );
}

function importedCopyName(name) {
  const value = String(name || "未命名流程");
  return value.endsWith(IMPORT_SUFFIX) ? `${value}${COPY_SUFFIX}` : `${value}${IMPORT_SUFFIX}`;
}

function cloneAttachmentPreservingBlob(attachment) {
  return {
    ...structuredClone({ ...attachment, blob: undefined }),
    blob: attachment.blob
  };
}

function rewriteAttachmentPropertyValues(project, attachmentIdMap) {
  const attachmentDefinitionIds = new Set(
    (Array.isArray(project.propertyDefinitions) ? project.propertyDefinitions : [])
      .filter((definition) => definition?.type === "attachment")
      .map((definition) => definition.id)
  );

  for (const node of Array.isArray(project.nodes) ? project.nodes : []) {
    const values = node?.propertyValues;
    if (!values || typeof values !== "object" || Array.isArray(values)) continue;
    for (const definitionId of attachmentDefinitionIds) {
      if (!Object.hasOwn(values, definitionId)) continue;
      values[definitionId] = rewriteAttachmentValue(values[definitionId], attachmentIdMap);
    }
  }
}

function rewriteAttachmentValue(value, attachmentIdMap) {
  if (typeof value === "string") {
    return attachmentIdMap.get(value) || value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === "string" ? attachmentIdMap.get(item) || item : item));
  }
  return value;
}

function stringBytes(value) {
  return new Blob([String(value || "")]).size;
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
