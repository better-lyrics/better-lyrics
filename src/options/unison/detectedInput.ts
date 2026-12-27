import { t } from "@core/i18n";
import { bindDetectedField, type DetectedField } from "@/options/unison/detectedField";
import { element } from "@/ui/element";

export function bindDetectedInput(input: HTMLInputElement): DetectedField {
  const field = bindDetectedField(
    () => input.value.trim(),
    value => (input.value = value),
    ""
  );

  const label = document.createElement("span");
  label.textContent = t("unison_detectedFromLyrics");
  const value = element("span", "unison-detected-hint__value");
  value.classList.toggle("unison-input--mono", input.classList.contains("unison-input--mono"));
  const use = element("button", "unison-inline-link unison-detected-hint__use", t("unison_detectedUse"));
  use.type = "button";

  const hint = element("span", "unison-field-hint unison-detected-hint");
  hint.hidden = true;
  hint.append(label, " ", value, " · ", use);
  input.after(hint);

  const refresh = (): void => {
    const offered = field.offer();
    hint.hidden = offered === null;
    value.textContent = offered;
    value.title = offered ?? "";
  };

  use.addEventListener("click", () => {
    field.use();
    refresh();
    input.dispatchEvent(new Event("change"));
  });
  input.addEventListener("input", () => {
    field.edited();
    refresh();
  });

  return {
    apply(detected) {
      const changed = field.apply(detected);
      refresh();
      return changed;
    },
    seed(detected) {
      field.seed(detected);
      refresh();
    },
    edited() {
      field.edited();
      refresh();
    },
    offer: field.offer,
    use() {
      field.use();
      refresh();
    },
  };
}
