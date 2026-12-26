/** What the engine says that a file loses, in the words of the person. It speaks English, see the `lost` lists of `crates/pdf`. */
import { formatNumber, t, type MessageKey } from "@/app/i18n";
import "./locales";

/** `grave`: asked before writing over the file that still has it. The rest is told once it is saved. */
const SAYS: readonly { is: RegExp; say: MessageKey; grave?: true; quiet?: true }[] = [
  { is: /(\d+) digital signatures/, say: "lost.signatures", grave: true },
  { is: /signature covers the version before/, say: "lost.before" },
  { is: /claim to be/, say: "lost.archive", grave: true },
  // Before the damaged file itself, which this one also names.
  { is: /the title, the author/, say: "lost.properties" }, { is: /damaged file/, say: "lost.repaired" },
  { is: /scripts of the document/, say: "lost.scripts", grave: true },
  { is: /calculates|scripts that give form/, say: "lost.calculated" },
  { is: /XFA/, say: "lost.xfa", grave: true },
  { is: /letters the font|font of the form/, say: "lost.font" },
  { is: /special rights/, say: "lost.rights" },
  { is: /thumbnails|Perms|OutputIntents|when opened|article threads|other properties|its language|meaning of the tag/, say: "lost.extras", quiet: true },
  { is: /detail of (\d+)/, say: "lost.detail", quiet: true },
  { is: /nothing in (\d+) pictures/, say: "lost.kept", quiet: true },
  { is: /size asked/, say: "lost.size" },
  { is: /cannot read the original/, say: "lost.unchecked" },
  { is: /password protection/, say: "lost.password" },
  { is: /portfolio/, say: "lost.portfolio" },
  { is: /(\d+) bookmarks/, say: "lost.bookmarks" }, { is: /(\d+) links/, say: "lost.links" },
  { is: /fields in the copy of page/, say: "lost.copied" }, { is: /boxes without a drawing/, say: "lost.looks" },
  { is: /form fields/, say: "lost.fields" }, { is: /tagging/, say: "lost.tags" },
];
export interface Loss { text: string; grave: boolean }
/** Each thing once, whatever the number of files it happens in. What only says something to a technician stays out. */
export function tellLost(list: readonly string[]): Loss[] {
  const told = new Map<string, Loss>();
  for (const line of list) {
    const rule = SAYS.find(({ is }) => is.test(line));
    if (rule?.quiet) continue;
    const text = rule ? t(rule.say, { count: Number(rule.is.exec(line)![1] ?? 1) }) : t("lost.other", { text: line });
    told.set(text, { text, grave: rule?.grave ?? false });
  }
  return [...told.values()];
}

/** "412 KB" or "2,1 MB". */
export function sizeOf(bytes: number): string {
  if (bytes < 1e6) return `${formatNumber(Math.max(1, Math.round(bytes / 1000)))} KB`;
  const mega = bytes / 1e6;
  return `${formatNumber(mega, { minimumFractionDigits: mega < 100 ? 1 : 0, maximumFractionDigits: mega < 100 ? 1 : 0 })} MB`;
}
