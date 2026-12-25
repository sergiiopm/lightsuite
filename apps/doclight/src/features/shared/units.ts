import type { LengthUnit } from "../settings/store";

export const TWIPS: Record<LengthUnit, number> = { cm: 1440 / 2.54, in: 1440, pt: 20 };
export const EMU_PER_TWIP = 635;
const STEPS: Record<LengthUnit, { step: number; precision: number }> = {
  cm: { step: 0.1, precision: 2 }, in: { step: 0.05, precision: 3 }, pt: { step: 1, precision: 1 },
};
export const unitStep = (unit: LengthUnit) => STEPS[unit];

/** Shown value: what the person typed comes back the same, whatever the twips were rounded to. */
export const fromTwips = (twips: number, unit: LengthUnit): number => {
  const factor = 10 ** STEPS[unit].precision;
  return Math.round((twips / TWIPS[unit]) * factor) / factor;
};
export const toTwips = (value: number, unit: LengthUnit): number => Math.round(value * TWIPS[unit]);
