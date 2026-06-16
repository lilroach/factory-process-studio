import { escapeAttribute, escapeHtml } from "../../ui/format.js";

const PROPERTY_TYPES = [
  "text",
  "number",
  "date",
  "checkbox",
  "select",
  "multi-select",
  "person",
  "url",
  "attachment",
  "formula"
];

export function createPropertiesFeature({
  store,
  elements = {},
  domain = {},
  toast = () => {},
  crypto: cryptoRef = globalThis.crypto
} = {}) {
  const controller = new AbortController();
  const createId = () =>
    cryptoRef?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const on = (target, type, listener) => target?.addEventListener?.(type, listener, {
    signal: controller.signal
  });
  let selectedDefinitionId = null;

  for (const name of ["addPropertyDefinition", "updatePropertyDefinition", "deactivateProperty", "restoreProperty"]) {
    if (typeof domain[name] !== "function") throw new Error(`${name} must be a function`);
  }

  function bind() {
    on(elements["property-manager-button"], "click", openDialog);
    on(elements["property-active-filter"], "change", () => render());
    on(elements["property-definition-list"], "click", selectDefinition);
    on(elements["property-editor-form"], "submit", saveDefinition);
    on(elements["property-editor-form"], "click", handleAction);
    on(elements["property-people-list"], "change", updatePerson);
  }

  function openDialog() {
    const project = store?.getState?.().project;
    if (!project) return toast("請先開啟專案", "error");
    selectedDefinitionId ||= firstEditableDefinition(project)?.id || null;
    render();
    elements["property-dialog"]?.showModal?.();
  }

  function render(state = store?.getState?.()) {
    const project = state?.project;
    if (!project) return;
    if (!selectedDefinitionId || !project.propertyDefinitions?.some((item) => item.id === selectedDefinitionId)) {
      selectedDefinitionId = firstEditableDefinition(project)?.id || project.propertyDefinitions?.[0]?.id || null;
    }
    renderDefinitionList(project);
    fillDefinitionForm(project);
    renderPeople(project);
  }

  function renderDefinitionList(project) {
    const list = elements["property-definition-list"];
    if (!list) return;
    const filter = elements["property-active-filter"]?.value || "active";
    const definitions = [...(project.propertyDefinitions || [])]
      .filter((definition) => {
        if (filter === "active") return definition.active !== false;
        if (filter === "inactive") return definition.active === false;
        return true;
      })
      .sort((a, b) => (a.order || 0) - (b.order || 0));
    list.innerHTML = definitions.map((definition) => `
      <button class="property-definition-item ${definition.id === selectedDefinitionId ? "active" : ""} ${definition.active === false ? "inactive" : ""}"
        type="button" data-property-id="${escapeAttribute(definition.id)}">
        <strong>${escapeHtml(definition.name)}</strong>
        <small>${escapeHtml(definition.key)} · ${escapeHtml(definition.type)}${definition.system ? " · system" : ""}</small>
      </button>
    `).join("");
  }

  function fillDefinitionForm(project) {
    const form = elements["property-editor-form"];
    if (!form) return;
    const definition = project.propertyDefinitions?.find((item) => item.id === selectedDefinitionId);
    const isSystem = Boolean(definition?.system);
    const fields = form.elements;
    fields.definitionId.value = definition?.id || "";
    fields.name.value = definition?.name || "";
    fields.key.value = definition?.key || "";
    fields.description.value = definition?.description || "";
    fields.group.value = definition?.group || "custom";
    fields.type.value = definition?.type && PROPERTY_TYPES.includes(definition.type) ? definition.type : "text";
    fields.defaultValue.value = formatDefaultValue(definition);
    fields.unit.value = definition?.config?.unit || "";
    fields.options.value = formatOptions(definition);
    fields.formula.value = definition?.formula || "";
    fields.required.checked = Boolean(definition?.required);
    fields.displayCard.checked = Boolean(definition?.display?.card);
    fields.displayTable.checked = definition?.display?.table !== false;
    fields.displayInspector.checked = definition?.display?.inspector !== false;
    fields.key.disabled = isSystem;
    fields.type.disabled = isSystem;
    fields.required.disabled = isSystem;
    form.querySelector?.("[data-property-action='deactivate']")?.toggleAttribute("disabled", isSystem || !definition || definition.active === false);
    form.querySelector?.("[data-property-action='restore']")?.toggleAttribute("disabled", !definition || definition.active !== false);
  }

  function renderPeople(project) {
    const list = elements["property-people-list"];
    if (!list) return;
    list.innerHTML = (project.people || []).map((person, index) => `
      <div class="person-row" data-person-index="${index}">
        <label>姓名<input data-person-field="name" value="${escapeAttribute(person.name)}"></label>
        <label>角色<input data-person-field="role" value="${escapeAttribute(person.role || "")}"></label>
        <label><input type="checkbox" data-person-field="active" ${person.active === false ? "" : "checked"}>啟用</label>
      </div>
    `).join("");
  }

  function selectDefinition(event) {
    const item = event.target.closest?.("[data-property-id]");
    if (!item) return;
    selectedDefinitionId = item.dataset.propertyId;
    render();
  }

  function saveDefinition(event) {
    event.preventDefault();
    const project = store.getState().project;
    if (!project) return;
    const form = event.currentTarget;
    const definitionId = form.elements.definitionId.value;
    const input = formInput(form, project);
    const current = project.propertyDefinitions?.find((definition) => definition.id === definitionId);

    try {
      if (current && input.type !== current.type) {
        const preview = domain.previewPropertyTypeConversion?.(project, definitionId, input.type);
        if (preview && preview.compatible === false) {
          toast(`型別轉換失敗，包含不相容節點：${preview.incompatibleNodeIds.join(", ")}`, "error");
          return;
        }
      }
      store.transact(current ? "edit property" : "add property", (draft) => {
        if (!current) return domain.addPropertyDefinition(draft, input);
        let next = draft;
        const changes = { ...input };
        if (input.type !== current.type) {
          next = domain.convertPropertyType(next, definitionId, input.type);
          delete changes.type;
        }
        return domain.updatePropertyDefinition(next, definitionId, changes);
      });
      selectedDefinitionId = current ? definitionId : input.id;
      toast("屬性已儲存");
      render();
    } catch (error) {
      toast(`屬性儲存失敗：${error.message}`, "error");
    }
  }

  function handleAction(event) {
    const action = event.target.closest?.("[data-property-action]")?.dataset.propertyAction;
    if (!action) return;
    if (action === "new") {
      selectedDefinitionId = null;
      clearForm();
      return;
    }
    if (action === "add-person") return addPerson();
    const definitionId = elements["property-editor-form"]?.elements.definitionId.value;
    if (!definitionId) return;
    try {
      if (action === "deactivate") {
        store.transact("deactivate property", (project) => domain.deactivateProperty(project, definitionId));
      }
      if (action === "restore") {
        store.transact("restore property", (project) => domain.restoreProperty(project, definitionId));
      }
      render();
    } catch (error) {
      toast(`屬性狀態更新失敗：${error.message}`, "error");
    }
  }

  function addPerson() {
    const id = `person-${createId()}`;
    store.transact("add person", (project) => ({
      ...project,
      people: [...(project.people || []), { id, name: "新成員", role: "", active: true }]
    }));
    render();
  }

  function updatePerson(event) {
    const row = event.target.closest?.("[data-person-index]");
    const field = event.target.dataset?.personField;
    if (!row || !field) return;
    const index = Number(row.dataset.personIndex);
    const value = field === "active" ? event.target.checked : event.target.value;
    store.transact("edit person", (project) => {
      const next = structuredClone(project);
      if (!next.people?.[index]) return next;
      next.people[index][field] = value;
      return next;
    });
  }

  function clearForm() {
    const form = elements["property-editor-form"];
    if (!form) return;
    form.reset();
    form.elements.definitionId.value = "";
    form.elements.group.value = "custom";
    form.elements.type.value = "text";
    form.elements.displayTable.checked = true;
    form.elements.displayInspector.checked = true;
    form.elements.key.disabled = false;
    form.elements.type.disabled = false;
    form.elements.required.disabled = false;
  }

  function formInput(form, project) {
    const fields = form.elements;
    const type = fields.type.value;
    return {
      id: fields.definitionId.value || `property-${createId()}`,
      name: fields.name.value.trim(),
      key: fields.key.value.trim(),
      description: fields.description.value.trim(),
      group: fields.group.value.trim() || "custom",
      type,
      required: fields.required.checked,
      defaultValue: parseDefaultValue(type, fields.defaultValue.value),
      display: {
        card: fields.displayCard.checked,
        table: fields.displayTable.checked,
        inspector: fields.displayInspector.checked
      },
      order: project.propertyDefinitions?.length || 0,
      config: parseConfig(type, fields),
      ...(type === "formula" ? { formula: fields.formula.value.trim() } : {})
    };
  }

  function destroy() {
    controller.abort();
  }

  return { bind, render, destroy };
}

function firstEditableDefinition(project) {
  return project.propertyDefinitions?.find((definition) => !definition.system) ||
    project.propertyDefinitions?.find((definition) => definition.active !== false);
}

function parseConfig(type, fields) {
  const config = {};
  if (type === "number" && fields.unit.value.trim()) config.unit = fields.unit.value.trim();
  if (["select", "multi-select"].includes(type)) {
    config.options = fields.options.value
      .split(/\r?\n/)
      .map((line, index) => optionFromLine(line, index))
      .filter(Boolean);
  }
  return config;
}

function optionFromLine(line, index) {
  const value = line.trim();
  if (!value) return null;
  const [rawId, ...nameParts] = value.split(":");
  const id = sanitizeOptionId(rawId || `option-${index + 1}`);
  return { id, name: (nameParts.join(":") || rawId).trim(), order: index };
}

function parseDefaultValue(type, value) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (type === "number") return Number(trimmed);
  if (type === "checkbox") return trimmed === "true" || trimmed === "1" || trimmed === "是";
  if (type === "multi-select" || type === "attachment") {
    return trimmed.split(",").map((item) => item.trim()).filter(Boolean);
  }
  return trimmed;
}

function formatDefaultValue(definition) {
  const value = definition?.defaultValue;
  if (Array.isArray(value)) return value.join(", ");
  if (value === null || value === undefined) return "";
  return String(value);
}

function formatOptions(definition) {
  return (definition?.config?.options || []).map((option) => `${option.id}:${option.name}`).join("\n");
}

function sanitizeOptionId(value) {
  return String(value)
    .trim()
    .replace(/[^A-Za-z0-9:_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "option";
}
