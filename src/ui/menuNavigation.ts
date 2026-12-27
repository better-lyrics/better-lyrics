export function menuFocusIndex(key: string, buttons: HTMLButtonElement[]): number | undefined {
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const last = buttons.length - 1;
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return last;
    case "ArrowDown":
      return index < 0 || index === last ? 0 : index + 1;
    case "ArrowUp":
      return index <= 0 ? last : index - 1;
  }
}
