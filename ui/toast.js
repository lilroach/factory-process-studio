export function createToast(elementsOrRegion, {
  createElement = () => document.createElement("div"),
  schedule = setTimeout
} = {}) {
  const region = elementsOrRegion?.["toast-region"] || elementsOrRegion;
  return function toast(message, type = "success") {
    if (!region) return;
    const item = createElement();
    item.className = `toast ${type}`;
    item.textContent = message;
    region.append(item);
    schedule(() => item.remove(), 3500);
  };
}
