import { TAB_RENDERER_SELECTOR } from "@constants";
import type { PlaybackTheme, Rule } from "@core/lyricsTheme/program";

/**
 * The lyrics fade out towards the panel's top and bottom. As a CSS mask that costs the browser another pass over the whole
 * panel on every frame, so the renderer draws it instead, by a default that any theme's own `fade` replaces.
 *
 * Telling the renderer to start or stop rebuilds every line, so that depends on the theme alone and not on what is on the
 * page. general.css then takes the mask away where `PANEL_FADE_ATTRIBUTE` says that nothing but lyrics needs it.
 */
const PANEL_FADE: Rule = {
  // Small windows keep the mask, for the album art behind their lyrics.
  conditions: ["min-width(616px)"],
  values: { "--blyrics-fade": "50px" },
  settings: {},
  keyframes: {},
};

const PANEL_FADE_ATTRIBUTE = "data-panel-fade";

/** What follows the lyrics fades through these, so they are what general.css asks for too. */
const FADES_FOOTER = "(animation-timeline: view()) and (mask-image: linear-gradient(#000, #000))";

/** A theme's own styles, whatever they are and whenever they apply. Rules may be nested one deep. */
const styles = (selector: string, property: string) =>
  new RegExp(`(${selector})[^{}]*\\{(?:[^{}]|\\{[^{}]*\\})*(?:\\{[^{}]*)?${property}`);
const MASKS_PANEL = styles("tab-renderer|page-type", "mask");
/** The footer's fade is an animation too, and would take the place of the theme's. */
const ANIMATES_FOOTER = styles("blyrics-footer|blyrics-no-lyrics", "animation(?!(-name)?\\s*:\\s*none)");

/** The theme's rules with the fade in front, or null if the panel's edges are left to the stylesheet, or to the theme's own. */
export function withPanelFade({ css, rules }: PlaybackTheme): Rule[] | null {
  if (!CSS.supports(FADES_FOOTER)) return null;
  if (MASKS_PANEL.test(css) || ANIMATES_FOOTER.test(css) || rules.some(rule => "--blyrics-mask" in rule.values))
    return null;
  return [PANEL_FADE, ...rules];
}

/** YouTube Music's layout for phones shows the panel without a fade: see mobile.css. */
export function canFadePanel(mount?: Element): boolean {
  return !mount?.closest(`${TAB_RENDERER_SELECTOR}[is-mweb-modernization-enabled]`);
}

/** Whether something would end in a hard line at the panel's edges, since the renderer fades only what it draws. */
function isPainted(element: Element): boolean {
  // A color on its way in still reads as transparent.
  const isColoring = (a: Animation) => a instanceof CSSTransition && a.transitionProperty === "background-color";
  if (element.getAnimations().some(isColoring)) return true;
  return [null, "::before", "::after"].some(pseudo => {
    const style = getComputedStyle(element, pseudo);
    if (pseudo && /^(none|normal)$/.test(style.content)) return false;
    if (style.backgroundImage !== "none" || style.boxShadow !== "none" || style.borderLeftWidth !== "0px") return true;
    if ((style.backdropFilter || "none") !== "none") return true;
    return !/^(transparent|rgba\(.*, 0\)|.*\/ 0\))$/.test(style.backgroundColor);
  });
}

/** Whether the lyrics' canvas, which the renderer's fade is measured from, starts or ends short of the panel's edges. */
function isInset(element: Element): boolean {
  const { paddingTop, paddingBottom, borderTopWidth, borderBottomWidth } = getComputedStyle(element);
  return [paddingTop, paddingBottom, borderTopWidth, borderBottomWidth].some(width => Number.parseFloat(width) > 0);
}

export function markPanelFade(mount: Element, isDrawn: boolean): void {
  const panel = mount.closest(TAB_RENDERER_SELECTOR);
  const inside = [mount, ...mount.querySelectorAll(":scope > *")];
  const needsMask = () =>
    (panel && (isPainted(panel) || isInset(panel))) ||
    isInset(mount) ||
    // The footer's fade follows the nearest box that could scroll, which has to be the panel.
    inside.some(element => isPainted(element) || !/^(visible|clip)$/.test(getComputedStyle(element).overflowY));
  mount.toggleAttribute(PANEL_FADE_ATTRIBUTE, isDrawn && !needsMask());
}
