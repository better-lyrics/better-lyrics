const TITLE_CARD_MIN_INTRO_S = 5;
const TITLE_CARD_START_S = 0.5;
// The last stretch before the first line belongs to the stage, so an intro note can fill as the count in.
const TITLE_CARD_CLEAR_S = 2.5;

interface TitleCardInput {
  firstSungLineStartS: number;
  /** An instrumental line leads into the first sung one, and takes the intro's second half. */
  introNote: boolean;
  timeS: number;
}

function clearTime({ firstSungLineStartS, introNote }: TitleCardInput): number {
  if (!Number.isFinite(firstSungLineStartS) || firstSungLineStartS < TITLE_CARD_MIN_INTRO_S) return 0;
  return introNote ? firstSungLineStartS / 2 : firstSungLineStartS - TITLE_CARD_CLEAR_S;
}

export function isTitleCardVisible(input: TitleCardInput): boolean {
  return input.timeS >= TITLE_CARD_START_S && input.timeS < clearTime(input);
}

/** Wall time until the next card transition. The renderer handles the lyric animation itself. */
export function nextTitleCardDelay(input: TitleCardInput, rate: number): number {
  const end = clearTime(input);
  if (!end || input.timeS >= end || !(rate > 0)) return Infinity;
  const next = input.timeS < TITLE_CARD_START_S ? TITLE_CARD_START_S : end;
  return Math.ceil(((next - input.timeS) * 1000) / rate);
}
