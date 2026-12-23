/**
 * Christmas theme window. Times are Kenyan (UTC+3).
 *
 * The decorations are always in the HTML but hidden by CSS. A small inline
 * script in the root layout sets `data-season="christmas"` on <html> while the
 * visitor's clock is inside this window, so cached pages switch the theme on
 * and off by themselves, with no flash and no redeploy.
 *
 * To reuse it next year, change the two dates. To turn it off early, set
 * CHRISTMAS_THEME_ENABLED to false.
 */
export const CHRISTMAS_THEME_ENABLED = true;
export const CHRISTMAS_STARTS_AT = '2026-12-01T00:00:00+03:00';
/** Exclusive: the last decorated day is 2 January 2027. */
export const CHRISTMAS_ENDS_AT = '2027-01-03T00:00:00+03:00';

export function isChristmasSeason(now: number): boolean {
    return CHRISTMAS_THEME_ENABLED
        && now >= Date.parse(CHRISTMAS_STARTS_AT)
        && now < Date.parse(CHRISTMAS_ENDS_AT);
}

/** Runs before first paint, so it must stay self-contained. */
export const SEASON_SCRIPT = CHRISTMAS_THEME_ENABLED
    ? `(function(){var n=Date.now();if(n>=${Date.parse(CHRISTMAS_STARTS_AT)}&&n<${Date.parse(CHRISTMAS_ENDS_AT)})document.documentElement.dataset.season="christmas"})()`
    : '';
