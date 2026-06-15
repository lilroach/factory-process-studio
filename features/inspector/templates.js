import { isFieldVisible } from "../../core/formula.js";
import { displayValue, emptyTransportation, escapeAttribute, escapeHtml } from "../../ui/format.js";
import { field, materialInput, numberField, qualityInput, section } from "../../ui/forms.js";

export function nodeInspectorTemplate(node, project) {
  return `<div class="inspector-header"><div><span class="eyebrow">PROCESS DATA</span>
    <h2>${escapeHtml(node.name)}</h2></div>
    <button class="icon-button" data-inspector-action="duplicate-node" title="複製">⧉</button></div>
    ${section("基本資料", `<div class="form-grid">
      ${field("名稱", "name", node.name, "text", "span-2")}${field("代碼", "code", node.code)}
      ${field("狀態", "status", node.status, "select", "", [["active","運行中"],["paused","暫停"],["stopped","停機"]])}
      ${field("負責單位", "department", node.department, "text", "span-2")}
      ${field("說明", "description", node.description, "textarea", "span-2")}</div>`)}
    ${section("價值溪流", `<div class="form-grid">
      ${numberField("週期時間", "vsm.cycleTime", node.vsm.cycleTime)}
      ${numberField("換線時間", "vsm.changeoverTime", node.vsm.changeoverTime)}
      ${numberField("等待時間", "vsm.waitTime", node.vsm.waitTime)}
      ${numberField("在製品", "vsm.wip", node.vsm.wip)}
      ${numberField("良率 %", "vsm.yieldRate", node.vsm.yieldRate)}
      ${numberField("有效產能", "vsm.effectiveCapacity", node.vsm.effectiveCapacity)}</div>`)}
    ${section("機台與人力", `<div class="form-grid">
      ${field("機台名稱", "machine.name", node.machine.name, "text", "span-2")}
      ${numberField("機台數量", "machine.count", node.machine.count)}
      ${field("崗位 / 技能", "labor.role", node.labor.role, "text", "span-2")}
      ${numberField("需求人力", "labor.required", node.labor.required)}
      ${numberField("實際人力", "labor.actual", node.labor.actual)}
      ${field("負責人", "labor.owner", node.labor.owner)}</div>`)}
    ${materialEditor(node)}${qualityControlEditor(node)}${customFieldEditor(node, project)}
    <div class="inspector-section"><button class="danger-button" data-inspector-action="delete-node">刪除此工序</button></div>`;
}

export function edgeInspectorTemplate(edge) {
  const transportation = edge.transportation || emptyTransportation();
  return `<div class="inspector-header"><div><span class="eyebrow">FLOW DATA</span><h2>連線設定</h2></div></div>
    ${section("流程連線", `<div class="form-grid">
      ${field("類型", "edge.type", edge.type, "select", "span-2",
        [["sequence","順序"],["parallel","平行"],["condition","條件"],["merge","匯流"],["rework","返工"]])}
      ${field("標籤", "edge.label", edge.label, "text", "span-2")}
      ${field("條件公式", "edge.condition", edge.condition, "text", "span-2")}
      ${field("運送方式", "edge.transportation.method", transportation.method)}
      ${numberField("運送時間", "edge.transportation.duration", transportation.duration)}</div>`)}
    <div class="inspector-section"><button class="danger-button" data-inspector-action="delete-edge">刪除此連線</button></div>`;
}

function materialEditor(node) {
  return section("物料耗材", `${(node.materials || []).map((material, index) => `
    <div class="material-block"><div class="material-block-title"><strong>物料 ${index + 1}</strong>
    <button class="mini-action" data-inspector-action="remove-material" data-index="${index}">×</button></div>
    <div class="form-grid">${materialInput(index,"名稱","name",material.name,"text","span-2")}
    ${materialInput(index,"料號","partNo",material.partNo)}${materialInput(index,"單位用量","usage",material.usage,"number")}
    ${materialInput(index,"單位","unit",material.unit)}</div></div>`).join("")}
    <button class="button ghost full" data-inspector-action="add-material">＋ 新增物料</button>`);
}

function qualityControlEditor(node) {
  return section("品質管制", `${(node.qualityControls || []).map((quality, index) => `
    <div class="material-block"><div class="material-block-title"><strong>管制 ${index + 1}</strong>
    <button class="mini-action" data-inspector-action="remove-quality-control" data-index="${index}">×</button></div>
    <div class="form-grid">${qualityInput(index,"項目","item",quality.item,"text","span-2")}
    ${qualityInput(index,"檢驗方法","method",quality.method)}
    ${qualityInput(index,"品質標準","standard",quality.standard)}</div></div>`).join("")}
    <button class="button ghost full" data-inspector-action="add-quality-control">＋ 新增品質管制</button>`);
}

function customFieldEditor(node, project) {
  const definitions = project.propertyDefinitions || [];
  return section("自訂欄位", definitions.filter((definition) =>
    !definition.system && isFieldVisible(definition, node, definitions)).map((definition) => {
      const id = escapeAttribute(definition.id);
      const value = node.propertyValues?.[definition.id] ?? definition.defaultValue ?? "";
      if (definition.type === "number") return `<label>${escapeHtml(definition.name)}<input type="number" data-property-id="${id}" value="${escapeAttribute(value)}"></label>`;
      if (definition.type === "checkbox") return `<label><input type="checkbox" data-property-id="${id}" ${value ? "checked" : ""}>${escapeHtml(definition.name)}</label>`;
      if (definition.type === "multi-select") return `<label>${escapeHtml(definition.name)}<select multiple data-property-id="${id}">${renderPropertyOptions(definition.config?.options || [], value)}</select></label>`;
      if (definition.type === "select") return `<label>${escapeHtml(definition.name)}<select data-property-id="${id}">${renderPropertyOptions(definition.config?.options || [], value)}</select></label>`;
      if (definition.type === "person") return `<label>${escapeHtml(definition.name)}<select data-property-id="${id}">${renderPropertyOptions(project.people || [], value)}</select></label>`;
      if (definition.type === "attachment") return `<label>${escapeHtml(definition.name)}<small>附件功能待啟用</small></label>`;
      return `<label>${escapeHtml(definition.name)}<input data-property-id="${id}" value="${escapeAttribute(displayValue(value))}"></label>`;
    }).join("") + '<button class="button ghost full" data-inspector-action="add-custom-field">＋ 新增自訂 / 公式欄位</button>');
}

function renderPropertyOptions(options, selected) {
  const values = new Set(Array.isArray(selected) ? selected : [selected]);
  return options.map((option) => {
    const key = option.id ?? option.value ?? option;
    const name = option.name ?? option.label ?? option;
    return `<option value="${escapeAttribute(key)}" ${values.has(key) ? "selected" : ""}>${escapeHtml(name)}</option>`;
  }).join("");
}
