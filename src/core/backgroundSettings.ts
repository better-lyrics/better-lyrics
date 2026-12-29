import type { PlaybackTheme } from "@core/lyricsTheme/program";

export type BackgroundValues = Record<string, number | boolean>;

export type SliderControl = { value: number; min: number; max: number; step: number; unit: string; label?: string };
function slider(value: number, min: number, max: number, step = 1, unit = ""): SliderControl {
  return { value, min, max, step, unit };
}
const REACTS_TO_BEATS = true;
const appearance = {
  Brightness: slider(0.5, 0, 1, 0.01, "%"),
  Opacity: slider(1, 0, 1, 0.01, "%"),
  Saturation: slider(1.5, 0, 3, 0.01, "×"),
  WarpIntensity: slider(1, 0, 1, 0.01, "%"),
  AnimationSpeed: slider(1, 0, 4, 0.01, "×"),
  BlurPasses: slider(8, 0, 40),
  Dithering: slider(0.008, 0, 0.1, 0.001),
};
function mode(prefix: string) {
  return Object.fromEntries(
    Object.entries(appearance).map(([name, control]) => [prefix + name, { ...control, label: name }])
  );
}
export const backgroundGroups: Record<string, Record<string, SliderControl | boolean>> = {
  general: {
    showOnBrowsePages: false,
    backgroundBrightness: appearance.Brightness,
    autoDimBrightArtwork: true,
    highlightGain: slider(1, 1, 2, 0.01, "×"),
    backgroundFrameRate: slider(0, 0, 240, 1, " fps"),
  },
  artwork: {
    ...mode("kawarp"),
    autoDimStrength: slider(0.3, 0, 1, 0.01, "%"),
    kawarpTransitionDuration: slider(1000, 0, 5000, 1, " ms"),
  },
  video: {
    videoEnabled: true,
    ...mode("video"),
    videoColorResponse: slider(250, 0, 2000, 1, " ms"),
    videoHdrDitheringScale: slider(1, 0, 2, 0.01, "×"),
    videoDimStrength: slider(0.3, 0, 1, 0.01, "%"),
    videoBrightnessTransition: slider(150, 0, 2000, 1, " ms"),
    videoBrightnessSampleSize: slider(32, 8, 64),
    videoBrightnessInterval: slider(100, 0, 1000, 1, " ms"),
    videoSampleWidth: slider(208, 32, 512),
    videoSampleHeight: slider(117, 32, 512),
    videoFrameRate: slider(0, 0, 240, 1, " fps"),
  },
  audio: {
    audioResponsive: REACTS_TO_BEATS,
    audioBeatThreshold: slider(0.75, 0.01, 1.5, 0.005),
    audioSpeedMultiplier: slider(4, 1, 8, 0.1, "×"),
    kawarpAudioScaleBoost: slider(2.5, 0, 10, 0.1, " %"),
    videoAudioResponsive: true,
    videoBeatSpeedMultiplier: slider(4, 1, 8, 0.1, "×"),
    videoBeatZoom: slider(2.5, 0, 10, 0.1, " %"),
    videoZoomAttack: slider(0.5, 0.01, 1, 0.01),
    videoZoomRelease: slider(0.12, 0.01, 1, 0.01),
  },
};
const controls = Object.assign({}, ...Object.values(backgroundGroups)) as Record<string, SliderControl | boolean>;

export function readBackgroundValues(raw: unknown): BackgroundValues {
  const values: BackgroundValues = {};
  if (!raw || typeof raw !== "object") return values;
  for (const [name, control] of Object.entries(controls)) {
    const value = (raw as Record<string, unknown>)[name];
    if (typeof control === "boolean") {
      if (typeof value === "boolean") values[name] = value;
    } else if (
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= control.min &&
      value <= control.max &&
      (control.step !== 1 || Number.isInteger(value))
    ) {
      values[name] = value;
    }
  }
  return values;
}

export function backgroundTheme(theme: PlaybackTheme): BackgroundValues {
  const values: BackgroundValues = {};
  const prefix = "blyrics-shader-";
  for (const rule of theme.rules) {
    for (const [key, value] of Object.entries(rule.settings)) {
      if (!key.startsWith(prefix)) continue;
      const name = key.slice(prefix.length);
      if (value === "true" || value === "false") values[name] = value === "true";
      else if (Number.isFinite(Number(value))) values[name] = Number(value);
    }
  }
  return values;
}

function spreadBrightness(values: BackgroundValues): BackgroundValues {
  const { backgroundBrightness: overall } = values;
  return overall === undefined ? values : { videoBrightness: overall, kawarpBrightness: overall, ...values };
}

export function mergeBackground(theme: BackgroundValues, user: BackgroundValues): BackgroundValues {
  // The renderer treats a missing value as off.
  return { audioResponsive: REACTS_TO_BEATS, ...spreadBrightness(theme), ...spreadBrightness(user) };
}
