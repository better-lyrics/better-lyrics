import { element } from "@/ui/element";

export function appendMetaRow(
  table: HTMLTableElement,
  label: string,
  value: string | HTMLElement
): HTMLTableCellElement {
  const tr = document.createElement("tr");
  const th = element("th", "ui-section-label", label);
  const td = document.createElement("td");
  if (typeof value === "string") {
    td.textContent = value;
  } else {
    td.appendChild(value);
  }
  tr.append(th, td);
  table.appendChild(tr);
  return td;
}
