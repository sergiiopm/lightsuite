/** Fill and line of what is taken, where Doclight has them for its shapes. */
import { useMemo, type ReactNode } from "react";
import { t } from "@/app/i18n";
import { MenuLabel } from "@/ui";
import { activeDeck, useDeck } from "~/app/session";
import type { Coat } from "~/app/model";
import { useStore } from "@/app/store";
import { ColorMenu } from "./ColorMenu";
import { paint, paintNow, type Paint } from "./paint";
import { learned } from "./styles";

const WIDTHS = [0.5, 1, 1.5, 2.25, 3, 4.5, 6];
const DASHES = [["solid", ""], ["sysDot", "1 1"], ["sysDash", "3 1"], ["dash", "4 3"], ["lgDash", "8 3"], ["dashDot", "4 3 1 3"]] as const;
const give = (coat: Coat) => { const deck = activeDeck(); if (deck) paint(deck, coat); };

function Stroke({ checked, label, width, dash, onPick }: { checked: boolean; label: string; width: number; dash?: string; onPick(): void }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={checked} aria-label={label} data-tip={label} tabIndex={-1} onClick={onPick}>
      <svg viewBox="0 0 26 16" width="26" height="16" aria-hidden><path d="M0 8H26" stroke="currentColor" strokeWidth={width} strokeDasharray={dash?.split(" ").map((part) => Number(part) * width).join(" ") || undefined} /></svg>
    </button>
  );
}
function Strokes({ now, close }: { now: Paint; close(): void }): ReactNode {
  const pick = (coat: Coat) => () => { close(); give(coat); };
  return (
    <>
      <MenuLabel>{t("look.width")}</MenuLabel>
      <div className="strokes">{WIDTHS.map((width) => <Stroke key={width} checked={now.line !== "none" && now.width === width} label={t("look.points", { size: width.toLocaleString() })} width={width * 1.333} onPick={pick({ width })} />)}</div>
      <MenuLabel>{t("look.dashes")}</MenuLabel>
      <div className="strokes">{DASHES.map(([name, dash]) => <Stroke key={name} checked={now.line !== "none" && now.dash === name} label={t(`look.${name}`)} width={2} dash={dash} onPick={pick({ dash: name })} />)}</div>
    </>
  );
}

export function PaintTools() {
  // What the engine says comes later than what is taken.
  const known = useStore(learned);
  const now = useDeck<Paint | null>(useMemo(() => (deck) => paintNow(deck), [known]), null);
  if (!now) return <><ColorMenu label={t("shell.fill")} icon="shade" value={null} disabled onPick={() => undefined} /><ColorMenu label={t("shell.outlineColor")} icon="borders" value={null} disabled onPick={() => undefined} /></>;
  return (
    <>
      <ColorMenu label={t("shell.fill")} icon="shade" value={now.fill} none={t("look.noFill")} disabled={!now.fills} onPick={(color) => give({ fill: color ?? "none" })} />
      <ColorMenu label={t("shell.outlineColor")} icon="borders" value={now.line} none={t("look.noLine")} onPick={(color) => give({ line: color ?? "none" })} more={(close) => <Strokes now={now} close={close} />} />
    </>
  );
}
