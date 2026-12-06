/**
 * Flash safety for WCAG 2.3.1 (Three Flashes or Below Threshold).
 *
 * A flash is a pair of opposing changes in brightness. Content may flash more
 * than three times a second only if the flashing area is small: under 25% of a
 * 10 degree field of view, which WCAG puts at 341 × 256 CSS px.
 *
 * Elements under that size keep the fast 55 ms rhythm. Larger elements step at
 * 170 ms and never apply two visible changes closer than that, so any one
 * second holds at most six changes, which is three flashes.
 */

export const FIELD_WIDTH = 341;
export const FIELD_HEIGHT = 256;
/** 21,824 px², a quarter of the 341 × 256 field. */
export const SMALL_AREA = 0.25 * FIELD_WIDTH * FIELD_HEIGHT;

/** Step for small elements: the original rhythm. */
export const FAST_STEP_MS = 55;
/** Step for large elements: over 1000 / 6 ms, so six changes span more than a second. */
export const SAFE_STEP_MS = 170;

/** The part of an element's box that can fall inside one 10 degree field. */
export function flashArea(width: number, height: number): number {
  return Math.min(width, FIELD_WIDTH) * Math.min(height, FIELD_HEIGHT);
}

/** The step for `el` at its current size. */
export function stepFor(el: Element): number {
  const { width, height } = el.getBoundingClientRect();
  return flashArea(width, height) < SMALL_AREA ? FAST_STEP_MS : SAFE_STEP_MS;
}
