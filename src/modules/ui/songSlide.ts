import { ytmHost } from "@modules/ui/lyricsHost";
import { mainView } from "@modules/ui/mainLyricsView";

/** Capture before the clock resets. A WebGPU canvas redraws at the current time to make a copy. */
export function captureSongSlide() {
  const { container, renderer } = mainView;
  const mount = container?.parentElement;
  if (
    !renderer ||
    !container ||
    !mount ||
    document.hidden ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    !ytmHost.isViewVisible() ||
    container.hasAttribute("data-waiting-for-fonts") ||
    container.hasAttribute("data-fonts-pending")
  )
    return;
  const height = mount.parentElement?.clientHeight;
  if (!height) return;
  const outgoing = renderer.snapshot();
  if (!outgoing) return;
  const drawn = renderer.stats().drawnFrames;

  return (signal: AbortSignal) => {
    if (signal.aborted || container !== mainView.container) return;
    // Keep the copy's negative bottom margin and sticky position. Both songs travel on the
    // same wrapper, exactly one viewport apart, without changing the transcript's layout.
    outgoing.className = "";
    outgoing.setAttribute("aria-hidden", "true");
    Object.assign(outgoing.style, {
      position: "sticky",
      top: "0",
      display: "block",
      pointerEvents: "none",
      translate: `0 -${height}px`,
    });
    mount.prepend(outgoing);
    const motion = mount.animate(
      { translate: [`0 ${height}px`, "0 0"] },
      { duration: 600, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
    );
    motion.pause();

    let frame: number;
    const finish = () => {
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", finish);
      motion.cancel();
      outgoing.remove();
    };
    const reveal = () => {
      if (
        !outgoing.isConnected ||
        mainView.renderer !== renderer ||
        mainView.container !== container ||
        !ytmHost.isViewVisible()
      )
        return finish();
      if (
        !container.hasAttribute("data-waiting-for-fonts") &&
        (container.hasAttribute("data-fonts-pending") || renderer.stats().drawnFrames === drawn)
      ) {
        frame = requestAnimationFrame(reveal);
        return;
      }
      motion.play();
    };
    signal.addEventListener("abort", finish, { once: true });
    motion.onfinish = finish;
    frame = requestAnimationFrame(reveal);
  };
}
