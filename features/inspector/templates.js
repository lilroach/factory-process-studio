import { isFieldVisible } from "../../core/formula.js";
import { emptyTransportation, escapeAttribute, escapeHtml } from "../../ui/format.js";
import { field, materialInput, numberField, qualityInput, section } from "../../ui/forms.js";

export function nodeInspectorTemplate(node, project, domain = {}) {
  return `<div class="inspector-header"><div><span class="eyebrow">PROCESS DATA</span><h2>${escapeHtml(node.name)}</h2></div>
    <button class="icon-button" data-inspector-action="duplicate-node" title="複製">⧉</button></div>
    ${section("基本資料", `<div class="form-grid">
      ${field("名稱","name",node.name,"text","span-2")}${field("代碼","code",node.code)}
      ${field("狀態","status",node.status,"select","",[["active","運行中"],["paused","暫停"],["stopped","停機"]])}
      ${field("負責單位","department",node.department,"text","span-2")}
      ${field("說明","description",node.description,"textarea","span-2")}</div>`)}
    ${section("標準 VSM", `<div class="form-grid">
      ${numberField("週期時間（分）","vsm.cycleTime",node.vsm.cycleTime)}
      ${numberField("換線時間（分）","vsm.changeoverTime",node.vsm.changeoverTime)}
      ${numberField("稼動率（%）","vsm.utilization",node.vsm.utilization)}
      ${numberField("批量","vsm.batchSize",node.vsm.batchSize)}
      ${numberField("在製品","vsm.wip",node.vsm.wip)}
      ${numberField("等待時間（分）","vsm.waitTime",node.vsm.waitTime)}
      ${numberField("良率（%）","vsm.yieldRate",node.vsm.yieldRate)}
      ${numberField("班次","vsm.shifts",node.vsm.shifts)}
      ${numberField("每班可用工時（分）","vsm.availableMinutes",node.vsm.availableMinutes)}
      ${numberField("需求量","vsm.demand",node.vsm.demand)}
      ${numberField("計畫產量","vsm.plannedOutput",node.vsm.plannedOutput)}
      ${numberField("實際產量","vsm.actualOutput",node.vsm.actualOutput)}
      ${numberField("有效產能","vsm.effectiveCapacity",node.vsm.effectiveCapacity,"span-2")}</div>`)}
    ${section("機台", `<div class="form-grid">
      ${field("機台名稱","machine.name",node.machine.name,"text","span-2")}
      ${field("機台編號","machine.number",node.machine.number)}
      ${numberField("數量","machine.count",node.machine.count)}
      ${field("狀態","machine.status",node.machine.status,"select","",[["running","運轉"],["idle","待機"],["stopped","停機"],["maintenance","保養"]])}
      ${numberField("理論產能","machine.theoreticalCapacity",node.machine.theoreticalCapacity)}
      ${numberField("稼動率（%）","machine.utilization",node.machine.utilization)}
      ${field("保養週期","machine.maintenanceCycle",node.machine.maintenanceCycle)}
      ${numberField("停機時間（分）","machine.downtime",node.machine.downtime)}</div>`)}
    ${section("人力", `<div class="form-grid">
      ${field("崗位 / 技能","labor.role",node.labor.role,"text","span-2")}
      ${numberField("需求人數","labor.required",node.labor.required)}
      ${numberField("實際人數","labor.actual",node.labor.actual)}
      ${numberField("每班工時","labor.hoursPerShift",node.labor.hoursPerShift)}
      ${field("負責人","labor.owner",node.labor.owner)}</div>`)}
    ${section("品質管制", qualityControlEditor(node))}
    ${section("原物料與耗材", materialEditor(node))}
    ${section("自訂欄位與公式", customFieldEditor(node, project, domain))}
    <div class="inspector-section"><button class="danger-button" data-inspector-action="delete-node">刪除此工序</button></div>`;
}

export function edgeInspectorTemplate(edge) {
  const transportation = edge.transportation || emptyTransportation();
  return `<div class="inspector-header"><div><span class="eyebrow">FLOW & TRANSPORT</span><h2>連線與運送設定</h2></div></div>
    ${section("連線設定", `<div class="form-grid">
      ${field("類型","edge.type",edge.type,"select","span-2",[["sequence","一般順序"],["parallel","平行分支"],["condition","條件分支"],["merge","匯流"],["rework","受控返工"]])}
      ${field("標籤","edge.label",edge.label,"text","span-2")}
      ${field("條件公式","edge.condition",edge.condition,"text","span-2")}
      ${numberField("預估比例（%）","edge.probability",edge.probability,"span-2")}</div>`)}
    ${section("產品運送", `<div class="form-grid">
      ${field("運送方式","edge.transportation.method",transportation.method,"select","span-2",[["","未設定"],["manual","人工搬運"],["cart","推車"],["forklift","堆高機"],["conveyor","輸送帶"],["agv","AGV"],["truck","卡車"],["other","其他"]])}
      ${numberField("運送時間","edge.transportation.duration",transportation.duration)}
      ${field("時間單位","edge.transportation.timeUnit",transportation.timeUnit,"select","",[["minute","分鐘"],["hour","小時"],["day","天"]])}
      ${numberField("運送距離","edge.transportation.distance",transportation.distance)}
      ${field("距離單位","edge.transportation.distanceUnit",transportation.distanceUnit,"select","",[["meter","公尺"],["kilometer","公里"]])}
      ${numberField("運送批次量","edge.transportation.batchSize",transportation.batchSize,"span-2")}
      ${field("負責單位","edge.transportation.owner",transportation.owner,"text","span-2")}
      ${field("備註","edge.transportation.notes",transportation.notes,"textarea","span-2")}</div>`)}
    ${edge.type === "rework" ? section("返工規則", `<div class="form-grid">
      ${field("返工原因","edge.rework.reason",edge.rework?.reason || "","text","span-2")}
      ${field("觸發條件","edge.rework.condition",edge.rework?.condition || "","text","span-2")}
      ${numberField("最大次數","edge.rework.maxAttempts",edge.rework?.maxAttempts || 1,"span-2")}</div>`) : ""}
    <div class="inspector-section"><button class="danger-button" data-inspector-action="delete-edge">刪除此連線</button></div>`;
}

export function materialEditor(node) {
  return `<div id="material-rows">${node.materials.map((material,index) => `<div class="material-block">
    <div class="material-block-title"><strong>物料 ${index+1}</strong><button class="mini-action" data-inspector-action="remove-material" data-index="${index}">×</button></div>
    <div class="form-grid">${materialInput(index,"品名","name",material.name)}
    ${materialInput(index,"料號","partNo",material.partNo)}${materialInput(index,"類型","type",material.type)}
    ${materialInput(index,"單位","unit",material.unit)}${materialInput(index,"單位用量","usage",material.usage,"number")}
    ${materialInput(index,"損耗率（%）","lossRate",material.lossRate,"number")}
    ${materialInput(index,"現有庫存","stock",material.stock,"number")}
    ${materialInput(index,"安全庫存","safetyStock",material.safetyStock,"number")}
    ${materialInput(index,"供應來源","supplier",material.supplier,"text","span-2")}</div></div>`).join("")}</div>
    <button class="button ghost full" data-inspector-action="add-material">＋ 新增物料</button>`;
}

export function qualityControlEditor(node) {
  const controls = node.qualityControls || [];
  return `<div id="quality-control-rows">${controls.length ? controls.map((control,index) => `<div class="material-block quality-control-block">
    <div class="material-block-title"><strong>管制項目 ${index+1}</strong><button class="mini-action" data-inspector-action="remove-quality-control" data-index="${index}">×</button></div>
    <div class="form-grid">${qualityInput(index,"檢驗項目","item",control.item,"text","span-2")}
    ${qualityInput(index,"檢驗方法","method",control.method)}${qualityInput(index,"品質標準","standard",control.standard)}
    ${qualityInput(index,"抽樣頻率","sampleFrequency",control.sampleFrequency)}
    ${qualityInput(index,"抽樣數量","sampleSize",control.sampleSize,"number")}
    ${qualityInput(index,"缺陷率（%）","defectRate",control.defectRate,"number")}
    ${qualityInput(index,"管制責任人","owner",control.owner)}
    ${qualityInput(index,"異常處理","action",control.action,"text","span-2")}</div></div>`).join("")
    : '<p style="margin:0;color:var(--muted);font-size:10px">尚未建立品質管制項目。</p>'}</div>
    <button class="button ghost full" data-inspector-action="add-quality-control">＋ 新增品質管制</button>`;
}

export function customFieldEditor(node, project, domain = {}) {
  const definitions = project.propertyDefinitions || [];
  const parameters = project.projectParameters;
  const fields = domain.projectNodeFields(node, definitions, parameters);
  const evaluated = domain.evaluateFields(fields, definitions, parameters);
  return `${customDefinitions(project).map((definition) => {
    if (!isFieldVisible(definition, evaluated.values, parameters)) return "";
    const error = evaluated.errors[definition.key];
    const value = definition.type === "formula" ? evaluated.values[definition.key] : node.propertyValues[definition.id];
    return `<label style="margin-top:10px">${escapeHtml(definition.label || definition.key)}
      ${renderPropertyControl(definition,value,project)}
      ${error ? `<small style="color:var(--danger)">${escapeHtml(error)}</small>` : ""}
      ${definition.formula ? `<small style="display:block;margin-top:5px;color:var(--muted)">=${escapeHtml(definition.formula)}</small>` : ""}</label>`;
  }).join("")}<button class="button ghost full" data-inspector-action="add-custom-field">＋ 新增自訂 / 公式欄位</button>`;
}

export function renderPropertyControl(definition, value, project) {
  const data = `data-property-id="${escapeAttribute(definition.id)}"`;
  if (definition.type === "number") return `<input ${data} type="number" value="${escapeAttribute(value ?? "")}">`;
  if (definition.type === "checkbox") return `<input ${data} type="checkbox" ${value ? "checked" : ""}>`;
  if (definition.type === "multi-select") return `<select ${data} multiple>${renderPropertyOptions(definition.config?.options || [],new Set(Array.isArray(value)?value:[]))}</select>`;
  if (definition.type === "select") return `<select ${data}><option value=""></option>${renderPropertyOptions(definition.config?.options || [],new Set(value?[value]:[]))}</select>`;
  if (definition.type === "person") return `<select ${data}><option value=""></option>${renderPropertyOptions(project.people,new Set(value?[value]:[]))}</select>`;
  if (definition.type === "date") return `<input ${data} type="date" value="${escapeAttribute(value ?? "")}">`;
  if (definition.type === "url") return `<input ${data} type="url" value="${escapeAttribute(value ?? "")}">`;
  if (definition.type === "attachment") return renderAttachmentProperty(definition, value);
  if (definition.type === "formula" || definition.type === "createdTime" || definition.type === "modifiedTime") return `<input value="${escapeAttribute(value ?? "")}" readonly>`;
  if (definition.type === "text") return `<textarea ${data}>${escapeHtml(value ?? "")}</textarea>`;
  return `<input ${data} value="${escapeAttribute(value ?? "")}">`;
}

function renderAttachmentProperty(definition, value) {
  const ids = Array.isArray(value) ? value : [];
  return `<div class="attachment-control" data-property-id="${escapeAttribute(definition.id)}">
    <input data-property-id="${escapeAttribute(definition.id)}" type="file" multiple>
    <div class="attachment-list">${ids.map((id)=>`
      <span class="attachment-chip" data-attachment-id="${escapeAttribute(id)}">
        ${escapeHtml(id)}
        <button type="button" data-attachment-action="open" data-property-id="${escapeAttribute(definition.id)}" data-attachment-id="${escapeAttribute(id)}">開啟</button>
        <button type="button" data-attachment-action="download" data-property-id="${escapeAttribute(definition.id)}" data-attachment-id="${escapeAttribute(id)}">下載</button>
        <button type="button" data-attachment-action="remove" data-property-id="${escapeAttribute(definition.id)}" data-attachment-id="${escapeAttribute(id)}">移除</button>
      </span>`).join("")}</div>
  </div>`;
}

function renderPropertyOptions(options, selected) {
  return options.map((option) => `<option value="${escapeAttribute(option.id)}" ${selected.has(option.id)?"selected":""}>${escapeHtml(option.name)}</option>`).join("");
}

function customDefinitions(project) {
  return (project.propertyDefinitions || []).filter((definition) => !definition.system)
    .map((definition) => ({...definition,label:definition.name || definition.key}));
}
