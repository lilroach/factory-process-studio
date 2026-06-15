export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function escapeAttribute(value) {
  return escapeHtml(value).replaceAll("`", "&#096;");
}

export function edgeTypeLabel(type) {
  return {
    sequence: "順序",
    parallel: "平行",
    condition: "條件",
    merge: "匯流",
    rework: "返工"
  }[type] || type;
}

export function transportationMethodLabel(method) {
  return {
    manual: "人工搬運",
    cart: "推車",
    forklift: "堆高機",
    conveyor: "輸送帶",
    agv: "AGV",
    truck: "卡車",
    other: "其他"
  }[method] || "";
}

export function transportationTimeUnitLabel(unit) {
  return { minute: "分", hour: "小時", day: "天" }[unit] || "分";
}

export function emptyTransportation() {
  return {
    method: "",
    duration: 0,
    timeUnit: "minute",
    distance: 0,
    distanceUnit: "meter",
    batchSize: 0,
    owner: "",
    notes: ""
  };
}

export function edgeDisplayLabel(edge) {
  const transportation = edge.transportation || emptyTransportation();
  const method = transportationMethodLabel(transportation.method);
  const duration = Number(transportation.duration || 0);
  if (method || duration > 0) {
    const parts = [];
    if (method) parts.push(method);
    if (duration > 0) {
      parts.push(`${formatNumber(duration)} ${transportationTimeUnitLabel(transportation.timeUnit)}`);
    }
    return parts.join(" · ");
  }
  if (edge.type === "condition") return edge.label || edge.condition || "條件";
  return edgeTypeLabel(edge.type);
}

export function statusLabel(status) {
  return { active: "運行中", paused: "暫停", stopped: "停機" }[status] || status;
}

export function formatNumber(value) {
  return Number(value || 0).toLocaleString("zh-TW", { maximumFractionDigits: 2 });
}

export function numberValue(value) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

export function displayValue(value) {
  if (typeof value === "boolean") return value ? "是" : "否";
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.join("、") || "—";
  return String(value);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function sanitizeFilename(value) {
  return String(value).replace(/[<>:"/\\|?*]/g, "_");
}
