import { useEffect, useMemo, useRef, useState } from "react";
import { backend } from "@/app/backend";
import { t } from "@/app/i18n";
import { prefs, rememberFont } from "@/app/prefs";
import { activeDocument } from "@/app/session";
import { fold } from "@/app/text";
import { Menu, MenuItem, MenuLabel } from "@/ui";
import { documentFonts, type Format } from "./format";
import { PickerButton } from "./PickerButton";

let loading: Promise<string[]> | null = null;
const installed = () => (loading ??= backend.installedFonts().catch(() => {
  loading = null;
  return [];
}));

export function FontMenu({ value, onPick }: { value: Format["font"]; onPick(font: string): void }) {
  return (
    <Menu role="listbox" autoFocus label={t("shell.font")} className="font-menu" trigger={(props) => (
      <PickerButton label={t("shell.font")} text={value ?? t("common.mixed")} mixed={value === null} className="pick-font" {...props} />
    )}>
      {(close) => <Fonts value={value} onPick={(font) => {
        rememberFont(font);
        close();
        onPick(font);
      }} />}
    </Menu>
  );
}

function Fonts({ value, onPick }: { value: Format["font"]; onPick(font: string): void }) {
  const [all, setAll] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const [here] = useState(() => documentFonts(activeDocument()!.editor));
  useEffect(() => void installed().then(setAll), []);
  const wanted = fold(query.trim());
  const sections = useMemo(() => {
    if (wanted) {
      const names = [...new Set([...here, ...all])].filter((font) => fold(font).includes(wanted));
      names.sort((a, b) => Number(fold(b).startsWith(wanted)) - Number(fold(a).startsWith(wanted)));
      return [{ title: "", fonts: names }];
    }
    const recent = prefs.get().recentFonts.filter((font) => !here.includes(font));
    return [{ title: t("shell.fontsHere"), fonts: here }, { title: t("shell.fontsRecent"), fonts: recent }, { title: t("shell.fontsAll"), fonts: all }];
  }, [wanted, all, here]);
  const first = sections.find(({ fonts }) => fonts.length)?.fonts[0];
  return (
    <>
      <input
        autoFocus className="ui-input menu-search" placeholder={t("shell.fontSearch")} aria-label={t("shell.fontSearch")} value={query} spellCheck={false}
        onChange={(event) => {
          setQuery(event.target.value);
          list.current?.scrollTo({ top: 0 });
        }}
        onKeyDown={(event) => {
          // A font that is not installed can be asked for too: the document may travel to a PC that has it.
          if (event.key === "Enter" && (first || query.trim())) {
            event.preventDefault();
            onPick(first ?? query.trim());
          }
        }}
      />
      <div className="menu-scroll" ref={list}>
        {sections.map(({ title, fonts }) => fonts.length > 0 && (
          <div key={title} role="group" aria-label={title || undefined}>
            {title && <MenuLabel>{title}</MenuLabel>}
            {fonts.map((font) => (
              <MenuItem key={font} checked={font === value} style={{ fontFamily: `"${font}", var(--ui)` }} onSelect={() => onPick(font)}>{font}</MenuItem>
            ))}
          </div>
        ))}
        {!first && <MenuLabel>{t("common.noResults")}</MenuLabel>}
      </div>
    </>
  );
}
