/**
 * A number with the General format takes what its column leaves it, as in Excel: fewer decimals, then an exponent and,
 * when not even that fits, `####`. Compared with Excel for nine numbers in nine widths (`tests/unit/general.test.ts`).
 */

/** The shorter forms of what the engine shows for General, from the longest; the first that fits is the one to draw. */
export function* shorterForms(text: string): Generator<string> {
  const mark = text.includes(",") ? "," : ".";
  const value = Number(text.replace(",", "."));
  if (!Number.isFinite(value) || value === 0) return;
  const inRegion = (written: string) => written.replace(".", mark);
  const [digits, exponent] = text.split("E");
  const decimals = (digits.split(mark)[1] ?? "").length;
  if (exponent === undefined) {
    for (let count = decimals - 1; count >= 0; count -= 1) {
      const rounded = trimmed(value.toFixed(count));
      // Nothing would be left of it: `1E-04` says more, if it fits.
      if (Number(rounded) === 0) break;
      yield inRegion(rounded);
    }
  }
  for (let count = exponent === undefined ? 4 : decimals - 1; count >= 0; count -= 1) {
    const [mantissa, power] = value.toExponential(count).split("e");
    yield inRegion(`${trimmed(mantissa)}E${power[0]}${power.slice(1).padStart(2, "0")}`);
  }
  if (Math.abs(value) < 1) yield "0";
}

const trimmed = (written: string): string => (written.includes(".") ? written.replace(/\.?0+$/, "") : written);

/** Whether giving decimals away is enough for the number to fit. If it is not, Excel widens the column of who types it. */
export function fitsWithoutDecimals(text: string, fits: (form: string) => boolean): boolean {
  if (text.includes("E")) return false;
  for (const form of shorterForms(text)) {
    if (form.includes("E")) return false;
    if (fits(form)) return true;
  }
  return false;
}
