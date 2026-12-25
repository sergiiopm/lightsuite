import type { Paper } from "./build";

/** Countries that use Letter, from the paper sizes of Unicode CLDR. */
const LETTER = new Set("BZ CA CL CO CR GT MX NI PA PH PR SV US VE".split(" "));

/** The paper of the country chosen in Windows. The language does not tell it: many people have Windows in English. */
export const paperOf = (country: string): Paper => (LETTER.has(country) ? "letter" : "a4");
