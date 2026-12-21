import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  toggleBlockComment,
  toggleComment,
} from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from "@codemirror/language";
import { lintGutter, lintKeymap } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState, type Extension, Prec } from "@codemirror/state";
import {
  crosshairCursor,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  type KeyBinding,
  keymap,
  lineNumbers,
  rectangularSelection,
  tooltips,
} from "@codemirror/view";
import { materialDark } from "@fsegurai/codemirror-theme-material-dark";
import { colorHighlighter, colorHighlighterStyles, ricsLanguage } from "codemirror-lang-rics";
import { themeLinter, themeHover, themeCompletions } from "@/options/editor/features/compiler";
import { rainbowBrackets } from "../features/syntax";
import { onChange } from "../features/themes";
import { editorStateManager } from "@/options/editor/core/state";

// -- Custom Keybindings ----------------------------

const commentKeymap: readonly KeyBinding[] = [
  { key: "Mod-/", run: toggleComment },
  { key: "Mod-Shift-a", run: toggleBlockComment },
];

interface EditorOptions {
  enableSearch?: boolean;
}

export const BRACKET_NESTING_LEVELS = 7;

export function createEditorState(initialContents: string, options: EditorOptions = {}) {
  const { enableSearch = false } = options;

  const searchExtensions: Extension[] = enableSearch ? [search()] : [];
  const searchKeybindings: readonly KeyBinding[] = enableSearch ? searchKeymap : [];

  let extensions: Extension[] = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter(),
    drawSelection(),
    indentUnit.of("  "),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    autocompletion(),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    ...searchExtensions,
    Prec.high(keymap.of(commentKeymap)),
    keymap.of([
      { key: "Tab", run: acceptCompletion },
      indentWithTab,
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
      ...lintKeymap,
      ...searchKeybindings,
    ]),
    ricsLanguage(),
    themeLinter,
    themeHover,
    EditorState.languageData.of(() => [{ autocomplete: themeCompletions }]),
    colorHighlighter(),
    colorHighlighterStyles,
    lintGutter(),
    tooltips(),
    materialDark,
    rainbowBrackets(),
    EditorView.updateListener.of(update => {
      if (update.docChanged && editorStateManager.hasLoadedContent()) {
        onChange(update.state.doc.toString());
      }
    }),
  ];

  return EditorState.create({
    doc: initialContents,
    extensions,
  });
}

export function createEditorView(state: EditorState, parent: Element) {
  return new EditorView({ state, parent });
}
