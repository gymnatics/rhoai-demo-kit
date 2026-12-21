// Single source of truth for the caption bar geometry. render/templates/caption.html is filled from
// these numbers by `rdk render`, and openTerminal() reserves the same strip so terminal text never
// renders underneath a caption.

/** Gap between the bottom edge of the frame and the caption bar. */
export const CAPTION_BOTTOM_PX = 40;
/** Caption font size and line height multiplier (caption.html). */
export const CAPTION_FONT_PX = 40;
export const CAPTION_LINE_HEIGHT = 1.3;
/** Vertical padding inside the bar (top and bottom each). */
export const CAPTION_PAD_Y_PX = 20;
/** The storyboard validator rejects captions with more than this many lines. */
export const CAPTION_MAX_LINES = 2;
/** Tallest caption bar: two lines of text plus padding (2 * 40 * 1.3 + 2 * 20 = 144). */
export const CAPTION_BAR_MAX_PX = Math.round(CAPTION_MAX_LINES * CAPTION_FONT_PX * CAPTION_LINE_HEIGHT + 2 * CAPTION_PAD_Y_PX);
/** Safety margin kept between terminal text and the tallest caption bar. */
export const CAPTION_MARGIN_PX = 16;
/** Bottom strip (px of the 1080 px frame) reserved for captions: 40 + 144 + 16 = 200. */
export const CAPTION_STRIP_PX = CAPTION_BOTTOM_PX + CAPTION_BAR_MAX_PX + CAPTION_MARGIN_PX;
