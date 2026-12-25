/** Unit helpers. The document keeps file units; CSS is emitted in points. */
export const EMU_PER_PT = 12700;
export const EMU_PER_PX = 9525;
export const TWIPS_PER_PX = 15;

const round = (value: number) => Math.round(value * 1000) / 1000;

export const twipsToPt = (twips: number) => round(twips / 20);
export const pt = (points: number) => `${round(points)}pt`;
export const twipsCss = (twips: number) => pt(twips / 20);
export const emuToPt = (emu: number) => round(emu / EMU_PER_PT);
export const emuCss = (emu: number) => pt(emu / EMU_PER_PT);
export const pxToEmu = (px: number) => Math.round(px * EMU_PER_PX);
export const pxToTwips = (px: number) => Math.round(px * TWIPS_PER_PX);
export const twipsToPx = (twips: number) => Math.round(twips / TWIPS_PER_PX);
export const cmToTwips = (cm: number) => Math.round((cm * 1440) / 2.54);
