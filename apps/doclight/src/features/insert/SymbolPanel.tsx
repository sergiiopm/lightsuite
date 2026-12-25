import { useState } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { Button, Select, SidePanel, TextField } from "@/ui";
import "./insert.css";
import "./messages";
import { SPACES, SYMBOL_SETS, fromCode, type SymbolSet } from "./symbols";

const STORAGE = "doclight.symbols";
const COLUMNS = 8;
const readRecent = (): string[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? "[]");
    return Array.isArray(saved) ? saved.filter((item) => typeof item === "string").slice(0, 16) : [];
  } catch {
    return [];
  }
};
const nameOf = (char: string) => {
  const code = `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
  return SPACES[char] ? `${t(`insert.space.${SPACES[char]}`)} (${code})` : `${char} (${code})`;
};
function Grid({ chars, onPick, label }: { chars: string[]; onPick(char: string): void; label: string }) {
  const [at, setAt] = useState(0);
  return (
    <div className="fx-symbols" role="grid" aria-label={label}
      onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[event.key];
        const next = step ? at + step : -1;
        if (!step || next < 0 || next >= chars.length) return;
        event.preventDefault();
        setAt(next);
        (event.currentTarget.children[next] as HTMLElement).focus();
      }}>
      {chars.map((char, index) => (
        <button key={char} type="button" tabIndex={index === Math.min(at, chars.length - 1) ? 0 : -1} aria-label={nameOf(char)} data-tip={nameOf(char)}
          onMouseDown={(event) => event.preventDefault()} onFocus={() => setAt(index)} onClick={() => onPick(char)}>
          {SPACES[char] ? <small>{SPACES[char]}</small> : char}
        </button>
      ))}
    </div>
  );
}

export default function SymbolPanel({ editor, close }: PanelProps) {
  const [set, setSet] = useState<SymbolSet>("punctuation");
  const [recent, setRecent] = useState(readRecent);
  const [code, setCode] = useState("");
  const typed = fromCode(code);
  const insert = (char: string) => {
    editor.view.dispatch(editor.state.tr.insertText(char).scrollIntoView());
    const next = [char, ...recent.filter((item) => item !== char)].slice(0, 16);
    setRecent(next);
    try {
      localStorage.setItem(STORAGE, JSON.stringify(next));
    } catch {
      // Only the memory of the last ones is lost.
    }
  };
  return (
    <SidePanel title={t("insert.symbol.title")} onClose={close}>
      <div className="fx-stack">
        {recent.length > 0 && <section><h3>{t("insert.symbol.recent")}</h3><Grid label={t("insert.symbol.recent")} chars={recent} onPick={insert} /></section>}
        <Select label={t("insert.symbol.set")} value={set} onChange={(value) => setSet(value)}
          options={(Object.keys(SYMBOL_SETS) as SymbolSet[]).map((value) => ({ value, label: t(`insert.symbol.${value}`) }))} />
        <Grid key={set} label={t(`insert.symbol.${set}`)} chars={[...SYMBOL_SETS[set]]} onPick={insert} />
        <form className="fx-code" onSubmit={(event) => { event.preventDefault(); if (typed) insert(typed); }}>
          <TextField label={t("insert.symbol.code")} value={code} onChange={setCode} placeholder="20AC" />
          <output>{typed}</output>
          <Button type="submit" disabled={!typed}>{t("common.insert")}</Button>
        </form>
      </div>
    </SidePanel>
  );
}
