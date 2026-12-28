import { prefersReducedMotion, quickDurationMs } from "@/ui/motion";

const pending = new WeakMap<HTMLElement, string>();

export function swapText(target: HTMLElement, next: string): void {
  if (pending.has(target)) {
    pending.set(target, next);
    return;
  }
  if (target.textContent === next) return;
  if (!target.textContent || !target.checkVisibility() || prefersReducedMotion()) {
    target.textContent = next;
    return;
  }
  pending.set(target, next);
  target.classList.add("ui-text-swap--exit");
  window.setTimeout(() => {
    target.textContent = pending.get(target) ?? next;
    pending.delete(target);
    target.classList.replace("ui-text-swap--exit", "ui-text-swap--enter");
    void target.offsetHeight;
    target.classList.remove("ui-text-swap--enter");
  }, quickDurationMs());
}
