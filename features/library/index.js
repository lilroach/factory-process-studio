import { escapeAttribute, escapeHtml, sanitizeFilename } from "../../ui/format.js";
import {
  deserializeProjectBundle,
  estimateProjectBundleBytes,
  prepareImportedCopy,
  serializeProjectBundle
} from "../../core/project-io.js";

const LARGE_BACKUP_WARNING_BYTES = 20 * 1024 * 1024;

export function createLibraryFeature({
  store,
  elements = {},
  repository = {},
  model = {},
  toast = () => {},
  window: host = globalThis,
  document: documentRef = globalThis.document
} = {}) {
  const controller = new AbortController();
  const on = (target, type, listener) => target?.addEventListener?.(type, listener, {
    signal: controller.signal
  });

  async function refresh() {
    try {
      const projects = await repository.listProjects();
      projects.sort((a, b) =>
        new Date(b.project.lastOpenedAt || b.updatedAt) -
        new Date(a.project.lastOpenedAt || a.updatedAt));
      store.updateEphemeral({ projects });
    } catch (error) {
      store.updateEphemeral({ projects: [] });
      toast(`無法開啟本機專案庫：${error.message}`, "error");
    }
  }

  async function open(projectId) {
    const storedProject = await repository.getProject(projectId);
    if (!storedProject) return toast("找不到專案", "error");
    const project = model.deserializeProject(JSON.stringify(storedProject));
    project.project.lastOpenedAt = new Date().toISOString();
    await repository.saveProject(project);
    store.openProject(project);
  }

  async function leave() {
    try {
      await store.flushSave();
      store.closeProject();
      await refresh();
    } catch (error) {
      toast(`保存失敗：${error.message}`, "error");
    }
  }

  function render(state = store?.getState?.()) {
    if (!state || !elements["project-grid"]) return;
    const query = elements["project-search"]?.value.trim().toLowerCase() || "";
    const projects = state.projects.filter((project) =>
      [project.project.name, project.project.product, project.project.version]
        .join(" ").toLowerCase().includes(query));
    elements["empty-library"].hidden = state.projects.length > 0;
    elements["project-grid"].innerHTML = projects.map((project) => `
      <article class="project-card" data-project-id="${escapeAttribute(project.project.id)}">
        <div class="project-card-header">
          <span class="eyebrow">VSM / ${escapeHtml(project.project.version || "1.0")}</span>
          <button class="card-menu" data-action="menu" title="更多操作">•••</button>
        </div>
        <h3>${escapeHtml(project.project.name)}</h3>
        <p>${escapeHtml(project.project.product || "未設定產品或料號")}</p>
        <div class="project-meta"><span>${project.nodes.length} 個工序</span>
          <span>${project.graphs.length - 1} 個子流程</span>
          <span>${new Date(project.updatedAt).toLocaleString("zh-TW")}</span></div>
      </article>`).join("");
  }

  async function create(event) {
    event.preventDefault();
    if (event.submitter?.value === "cancel") return elements["project-dialog"].close();
    const data = new FormData(event.currentTarget);
    const project = model.createProject({
      name: data.get("name"), product: data.get("product"), version: data.get("version")
    });
    await repository.saveProject(project);
    elements["project-dialog"].close();
    await refresh();
    await open(project.project.id);
  }

  async function cardAction(event) {
    const card = event.target.closest(".project-card");
    if (!card) return;
    const id = card.dataset.projectId;
    if (!event.target.closest("[data-action='menu']")) return open(id);
    event.stopPropagation();
    const project = store.getState().projects.find((item) => item.project.id === id);
    const action = host.prompt?.("輸入操作：rename、duplicate、delete", "rename");
    if (action === "rename") {
      const name = host.prompt?.("新的專案名稱", project.project.name);
      if (name?.trim()) await repository.saveProject({
        ...project,
        project: { ...project.project, name: name.trim() },
        updatedAt: new Date().toISOString()
      });
    } else if (action === "duplicate") {
      const copy = structuredClone(project);
      copy.project.id = crypto.randomUUID();
      copy.project.name += " - 複本";
      copy.createdAt = copy.updatedAt = new Date().toISOString();
      await repository.saveProject(copy);
    } else if (action === "delete" && host.confirm?.(`確定刪除「${project.project.name}」？`)) {
      await repository.deleteProject(id);
    } else if (!["rename", "duplicate", "delete"].includes(action)) {
      toast("不支援的操作", "error");
    }
    await refresh();
  }

  async function importFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      let bundle = await deserializeProjectBundle(await file.text());
      const existing = await repository.getProject(bundle.project.project.id);
      if (existing) {
        const choice = host.prompt?.(
          [
            `專案「${bundle.project.project.name}」已存在。`,
            `本機更新時間：${formatTimestamp(existing.updatedAt || existing.project?.lastOpenedAt)}`,
            `匯入更新時間：${formatTimestamp(bundle.project.updatedAt || bundle.project.project?.lastOpenedAt)}`,
            "輸入 replace 覆蓋，或 copy 另存副本"
          ].join("\n"),
          "replace"
        );
        if (choice === "copy") {
          bundle = prepareImportedCopy(bundle);
        } else if (choice !== "replace") {
          toast("已取消匯入");
          return;
        }
      }
      await repository.replaceProjectBundle(bundle);
      await refresh();
      toast("完整備份已匯入");
    } catch (error) {
      toast(`匯入失敗：${error.message}`, "error");
    } finally {
      event.target.value = "";
    }
  }

  async function exportProject() {
    const project = store.getState().project;
    if (!project) return;
    const attachments = await repository.listAttachments(project.project.id);
    const estimatedBytes = estimateProjectBundleBytes(project, attachments);
    if (
      estimatedBytes > LARGE_BACKUP_WARNING_BYTES &&
      !host.confirm?.(`完整備份約 ${formatMegabytes(estimatedBytes)} MB，是否繼續匯出？`)
    ) {
      return;
    }
    const blob = new Blob([await serializeProjectBundle({ project, attachments })], { type: "application/json" });
    const link = documentRef.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${sanitizeFilename(project.project.name)}.vsm.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    toast("已匯出完整備份");
  }

  function bind() {
    on(elements["new-project-button"], "click", () => {
      elements["project-form"].reset();
      elements["project-dialog"].showModal();
    });
    on(elements["project-form"], "submit", create);
    on(elements["project-search"], "input", () => render());
    on(elements["project-grid"], "click", cardAction);
    on(elements["import-button"], "click", () => elements["import-input"].click());
    on(elements["import-input"], "change", importFile);
    on(elements["back-library-button"], "click", leave);
    on(elements["export-button"], "click", exportProject);
  }

  return { bind, render, destroy: () => controller.abort(), refresh, open, leave, importFile, exportProject };
}

function formatTimestamp(value) {
  if (!value) return "未知";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function formatMegabytes(bytes) {
  return (bytes / 1024 / 1024).toFixed(1);
}
