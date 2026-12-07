export function linkListParts(links: HTMLAnchorElement[]): (Node | string)[] {
  let next = 0;
  return new Intl.ListFormat(navigator.language, { type: "conjunction" })
    .formatToParts(links.map(link => link.textContent ?? ""))
    .map(part => (part.type === "element" ? links[next++] : part.value));
}
