/** Fonts: those of the presentation, the recent ones and all of this PC. After Doclight's FontMenu. */
import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "@/app/i18n";
import { fold } from "@/app/text";
import { PickerButton } from "@/shell/PickerButton";
import { Menu, MenuItem, MenuLabel } from "@/ui";
import { backend } from "~/app/backend";
import { prefs, rememberFont } from "~/app/prefs";
import { activeDeck } from "~/app/session";
import { lookBehind } from "~/script/looks";
import { nameOfFont } from "./apply";
import { knownStyles } from "./styles";

let loading: Promise<string[]> | null = null;
const installed = () => (loading ??= backend.installedFonts().catch(() => {
  loading = null;
  return [];
}));
const stylesNow = () => {
  const deck = activeDeck();
  return deck && knownStyles(deck, deck.current);
};
const themeFonts = (): [string, string] | undefined => stylesNow()?.fonts ?? activeDeck()?.theme?.fonts;
const nameOf = (font: string) => nameOfFont(font, themeFonts());

export function FontMenu({ value, disabled, onPick }: { value: string | null; disabled?: boolean; onPick(font: string): void }) {
  return (
    <Menu role="listbox" autoFocus label={t("shell.font")} className="font-menu" trigger={(props) => (
      <PickerButton label={t("shell.font")} text={value === null ? (disabled ? "" : t("common.mixed")) : nameOf(value)} mixed={value === null} disabled={disabled} className="pick-font" {...props} />
    )}>
      {(close) => <Fonts value={value} onPick={(font) => {
        if (!font.startsWith("+")) rememberFont(font);
        close();
        onPick(font);
      }} />}
    </Menu>
  );
}

const plain = (fonts: string[]) => fonts.map((font) => ({ font, name: font }));
function Fonts({ value, onPick }: { value: string | null; onPick(font: string): void }) {
  const [all, setAll] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const [here] = useState(() => {
    const [head, text] = themeFonts() ?? ["", ""];
    const own = (stylesNow()?.paras ?? []).flatMap(({ base, runs }) => [base.font, ...runs.map(({ look }) => lookBehind(look).font)]).filter((font): font is string => font !== undefined && !font.startsWith("+") && font !== "");
    return [
      ...(head ? [{ font: "+mj-lt", name: t("look.headFont", { name: head }) }] : []), ...(text ? [{ font: "+mn-lt", name: t("look.textFont", { name: text }) }] : []),
      ...[...new Set(own)].map((font) => ({ font, name: font })),
    ];
  });
  useEffect(() => void installed().then(setAll), []);
  const wanted = fold(query.trim());
  const found = (fonts: string[]) => {
    const names = [...here, ...plain(fonts.filter((font) => !here.some((item) => item.font === font)))].filter(({ name }) => fold(name).includes(wanted));
    return names.sort((a, b) => Number(fold(b.name).startsWith(wanted)) - Number(fold(a.name).startsWith(wanted)));
  };
  const sections = useMemo(() => {
    if (wanted) return [{ title: "", fonts: found(all) }];
    const recent = prefs.get().recentFonts.filter((font) => !here.some((item) => item.font === font));
    return [{ title: t("look.fontsTheme"), fonts: here }, { title: t("shell.fontsRecent"), fonts: plain(recent) }, { title: t("shell.fontsAll"), fonts: plain(all) }];
  }, [wanted, all, here]);
  const first = sections.find(({ fonts }) => fonts.length)?.fonts[0].font;
  return (
    <>
      <input
        // The menu gives the keys to what has the attribute, and React does not write it.
        ref={(node) => node?.setAttribute("autofocus", "")} className="ui-input menu-search" placeholder={t("shell.fontSearch")} aria-label={t("shell.fontSearch")} value={query} spellCheck={false}
        onChange={(event) => {
          setQuery(event.target.value);
          list.current?.scrollTo({ top: 0 });
        }}
        onKeyDown={(event) => {
          // A font that is not installed can be asked for too: the deck may travel to a PC that has it.
          if (event.key === "Enter" && (first || query.trim())) {
            event.preventDefault();
            // The first time, the names may still be on their way.
            if (first || all.length) onPick(first ?? query.trim());
            else void installed().then((fonts) => onPick(found(fonts)[0]?.font ?? query.trim()));
          }
        }}
      />
      <div className="menu-scroll" ref={list}>
        {sections.map(({ title, fonts }) => fonts.length > 0 && (
          <div key={title} role="group" aria-label={title || undefined}>
            {title && <MenuLabel>{title}</MenuLabel>}
            {fonts.map(({ font, name }) => (
              <MenuItem key={font} checked={font === value} style={{ fontFamily: `"${nameOf(font)}", var(--ui)` }} onSelect={() => onPick(font)}>{name}</MenuItem>
            ))}
          </div>
        ))}
        {!first && <MenuLabel>{t("common.noResults")}</MenuLabel>}
      </div>
    </>
  );
}
