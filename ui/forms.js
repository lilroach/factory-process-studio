import { escapeAttribute, escapeHtml, numberValue } from "./format.js";

export function field(label, name, value, type = "text", className = "", options = []) {
  if (type === "textarea") {
    return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<textarea name="${escapeAttribute(name)}">${escapeHtml(value || "")}</textarea></label>`;
  }
  if (type === "select") {
    const choices = options
      .map(
        ([key, text]) =>
          `<option value="${escapeAttribute(key)}" ${value === key ? "selected" : ""}>${escapeHtml(text)}</option>`
      )
      .join("");
    return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<select name="${escapeAttribute(name)}">${choices}</select></label>`;
  }
  return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<input name="${escapeAttribute(name)}" type="${escapeAttribute(type)}" value="${escapeAttribute(value ?? "")}"></label>`;
}

export function numberField(label, name, value, className = "") {
  return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<input name="${escapeAttribute(name)}" type="number" step="any" value="${numberValue(value)}"></label>`;
}

export function materialInput(index, label, key, value, type = "text", className = "") {
  return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<input data-material-index="${index}" data-material-key="${escapeAttribute(key)}" type="${escapeAttribute(type)}" ${
    type === "number" ? 'step="any"' : ""
  } value="${escapeAttribute(value ?? "")}"></label>`;
}

export function qualityInput(index, label, key, value, type = "text", className = "") {
  return `<label class="${escapeAttribute(className)}">${escapeHtml(label)}<input data-quality-index="${index}" data-quality-key="${escapeAttribute(key)}" type="${escapeAttribute(type)}" ${
    type === "number" ? 'step="any"' : ""
  } value="${escapeAttribute(value ?? "")}"></label>`;
}

export function section(title, content) {
  return `<section class="inspector-section"><h3>${escapeHtml(title)}</h3>${content}</section>`;
}
