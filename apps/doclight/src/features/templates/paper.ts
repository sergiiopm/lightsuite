import type { Paper } from "./build";

/** Places of America that use A4. The rest of the continent, Hawaii and the Philippines use Letter. */
const A4 = /^America\/(Argentina\/|Buenos_Aires|Araguaina|Asuncion|Bahia$|Belem|Boa_Vista|Campo_Grande|Cayenne|Cuiaba|Danmarkshavn|Eirunepe|Fortaleza|Godthab|Guayaquil|Guyana|La_Paz|Lima|Maceio|Manaus|Montevideo|Noronha|Nuuk|Paramaribo|Porto_Velho|Recife|Rio_Branco|Santarem|Sao_Paulo|Scoresbysund|Thule)/;

/**
 * The paper of the region. The language of the interface does not tell it, because many people
 * have Windows in the English of the United States. The time zone does.
 */
export const paperOf = (timeZone: string): Paper =>
  (/^(America\/|US\/|Pacific\/Honolulu|Asia\/Manila)/.test(timeZone) && !A4.test(timeZone) ? "letter" : "a4");
export const systemPaper = (): Paper => paperOf(new Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
