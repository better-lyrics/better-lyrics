import { t } from "@core/i18n";
import { fontDiagnostics } from "@/options/editor/features/fontDiagnostics";
import { type CompletionContext } from "@codemirror/autocomplete";
import { hoverTooltip } from "@codemirror/view";
import { type Diagnostic, linter } from "@codemirror/lint";
import { toDiagnostics } from "codemirror-lang-rics";
import {
  compileTheme,
  completeTheme,
  describeTheme,
  prepareTheme,
  type ThemeDocumentation,
} from "@core/lyricsTheme/compile";

let previous: { source: string; result: ReturnType<typeof compileTheme> } | undefined;

export async function compileEditorTheme(source: string) {
  if (previous?.source === source) return previous.result;
  await prepareTheme(source);
  const result = compileTheme(source);
  previous = { source, result };
  return result;
}

export const themeLinter = linter(
  async view => {
    const doc = view.state.doc;
    try {
      const sourceText = doc.toString();
      const result = await compileEditorTheme(sourceText);
      const diagnostics: Diagnostic[] = toDiagnostics(
        [...result.errors.filter(e => !e.report), ...result.warnings],
        doc
      );
      const warnings = (result.motionWarnings ?? []).map(report => ({
        report,
        message: [report.message, ...report.help].join(" "),
      }));
      for (const { message, report } of [...result.errors, ...warnings]) {
        if (!report) continue;
        const { from, to, code, replacement, related } = report;
        const source = "lyrics " + code;
        diagnostics.push({
          from,
          to,
          message,
          source,
          severity: result.motionWarnings?.includes(report) ? "warning" : "error",
          actions: replacement
            ? [
                {
                  name: replacement,
                  apply(editor, start, end) {
                    editor.dispatch({ changes: { from: start, to: end, insert: replacement } });
                  },
                },
              ]
            : undefined,
        });
        for (const label of related) diagnostics.push({ ...label, source, severity: "info" });
      }
      return diagnostics.concat(fontDiagnostics(sourceText));
    } catch (error) {
      return [
        {
          from: 0,
          to: doc.line(1).to,
          severity: "error",
          source: "lyrics",
          message: String(error),
        },
      ];
    }
  },
  { delay: 150 }
);

function detail({ key, target }: ThemeDocumentation) {
  const scopes: Record<string, string> = {
    "all targets and focus": "options_editor_docs_all",
    "numeric formulas": "options_editor_docs_formula",
    "motion, focus and stops": "options_editor_docs_motion",
    stop: "options_editor_docs_stop",
    stylesheet: "options_editor_docs_stylesheet",
  };
  return `${t(key + "_type")} · ${scopes[target] ? t(scopes[target]) : target}`;
}

function documentation(doc: ThemeDocumentation) {
  const { label, key, definition, example } = doc;
  const markdown = t(key, definition?.map(String)) + "\n\n`" + example + "`";
  const card = document.createElement("div");
  card.className = "lyrics-docs";
  const title = document.createElement("strong");
  title.textContent = label;
  const type = document.createElement("span");
  type.textContent = detail(doc);
  card.append(title, type);
  for (const paragraph of markdown.split("\n\n")) {
    const row = document.createElement("p");
    for (const [i, text] of paragraph.split("`").entries()) {
      if (i % 2 === 0) row.append(text);
      else {
        const code = document.createElement("code");
        code.textContent = text;
        row.append(code);
      }
    }
    card.append(row);
  }
  return card;
}

export const themeHover = hoverTooltip(
  async (view, pos, side) => {
    const doc = view.state.doc;
    const source = doc.toString();
    if (!source.includes("@lyrics")) return null;
    await prepareTheme(source);
    if (view.state.doc !== doc) return null;
    const hit = describeTheme(source, side < 0 ? Math.max(0, pos - 1) : pos);
    if (!hit) return null;
    return { pos: hit.from, end: hit.to, above: true, create: () => ({ dom: documentation(hit.docs) }) };
  },
  { hoverTime: 350 }
);

export async function themeCompletions(context: CompletionContext) {
  const token = context.matchBefore(/(?:line:|word:)?[@a-zA-Z0-9_.-]*/);
  if (!token || (!token.text && !context.explicit)) return null;
  if (token.text.startsWith("@") && "@lyrics".startsWith(token.text)) {
    await prepareTheme("@lyrics");
    const hit = describeTheme("@lyrics", 0);
    if (hit) return { from: token.from, options: [completion(hit.docs)] };
  }
  const source = context.state.sliceDoc(0, context.pos);
  if (!source.includes("@lyrics")) return null;
  await prepareTheme(source);
  if (context.aborted) return null;
  const names = completeTheme(source, token.text, context.state.sliceDoc(context.pos));
  if (!names.length) return null;
  return { from: token.from, options: names.map(completion) };
}

function completion(doc: ThemeDocumentation) {
  return { label: doc.label, type: doc.kind, detail: detail(doc), info: () => documentation(doc) };
}
