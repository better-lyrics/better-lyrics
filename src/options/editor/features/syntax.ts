import { Decoration, EditorView } from "@codemirror/view";

const bracketColors = ["#7186f0", "#56c8d8", "#cf6edf", "#6abf69", "#ffad42", "#ff6e40", "#ff5f52"];
const openingBracket = { ")": "(", "]": "[", "}": "{" };

// Adapted from https://github.com/eriknewland/rainbowbrackets/blob/main/rainbowBrackets.js
export function rainbowBrackets() {
  const styles: Record<string, { color: string }> = {};
  const marks = bracketColors.map((color, level) => {
    const name = `rainbow-bracket-level-${level}`;
    styles[`.${name}`] = { color };
    styles[`.${name} > span`] = { color };
    return Decoration.mark({ class: name });
  });

  const brackets = EditorView.decorations.compute(["doc"], ({ doc }) => {
    const source = doc.toString();
    const stack: number[] = [];
    const ranges = [];

    for (let pos = 0; pos < source.length; pos++) {
      const char = source[pos];
      if (char === "/" && source[pos + 1] === "*") {
        const end = source.indexOf("*/", pos + 2);
        if (end === -1) break;
        pos = end + 1;
      } else if (char === "(" || char === "[" || char === "{") {
        stack.push(pos);
      } else if (char === ")" || char === "]" || char === "}") {
        const open = stack.pop();
        if (open === undefined || source[open] !== openingBracket[char]) continue;
        const mark = marks[stack.length % marks.length];
        ranges.push(mark.range(open, open + 1), mark.range(pos, pos + 1));
      }
    }

    return Decoration.set(ranges, true);
  });

  return [brackets, EditorView.baseTheme(styles)];
}
