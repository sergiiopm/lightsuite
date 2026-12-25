/** Finding and replacing, after Doclight's panel. */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { t, useLanguage } from "@/app/i18n";
import { formatShortcut } from "@/app/shortcuts";
import { useStore } from "@/app/store";
import { FeatureIcon } from "@/features/shared/FeatureIcon";
import "@/features/find/find.css";
import "@/features/find/messages";
import { IconButton } from "@/ui";
import { useDeck } from "~/app/session";
import { closeFind, finding, repaint, replaceAll, replaceOne, search, step } from "./finder";
import type { Query } from "./search";

export function FindPanel() {
  return useStore(finding, ({ open }) => open > 0) ? <Panel /> : null;
}
function Toggle({ label, pressed, onChange, children }: { label: string; pressed: boolean; onChange(on: boolean): void; children: ReactNode }) {
  return <IconButton label={label} pressed={pressed} onClick={() => onChange(!pressed)}><span className="fx-find-glyph">{children}</span></IconButton>;
}

function Panel() {
  useLanguage();
  const { open, replacing, taken, query, invalid, hits, at, replaced } = useStore(finding);
  const [text, setText] = useState(taken || query.text);
  const [replacement, setReplacement] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);
  const change = (patch: Partial<Query>) => void search({ ...query, text, ...patch });

  // Every time it is asked for, also when it is already open.
  useEffect(() => {
    if (taken) setText(taken);
    void search({ ...finding.get().query, text: taken || text });
    input.current!.focus();
    input.current!.select();
  }, [open]);
  // What changes in the deck changes what there is. Going to another slide only draws it.
  const [key, revision] = useDeck((deck) => [deck.key, deck.revision], ["", 0]);
  const seen = useRef(`${key} ${revision}`);
  useEffect(() => {
    const now = `${key} ${revision}`;
    if (seen.current === now) return;
    seen.current = now;
    void search(finding.get().query, false);
  }, [key, revision]);
  useEffect(() => {
    // The slide is drawn after the deck says so.
    const root = document.querySelector(".show");
    const paint = () => requestAnimationFrame(repaint);
    root?.addEventListener("drawn", paint);
    return () => root?.removeEventListener("drawn", paint);
  }, [key]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeFind();
    } else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      if (event.target !== second.current) void step(event.shiftKey ? -1 : 1);
      else if (event.ctrlKey || event.metaKey) void replaceAll(replacement);
      else void replaceOne(replacement);
    }
  };
  const total = hits.length;
  const message = invalid ? t("find.invalid") : replaced !== null ? t("find.replaced", { count: replaced }) : !query.text ? ""
    : total ? t("find.position", { current: at + 1, total }) : t("find.none");
  return (
    <div className="fx-find" role="search" aria-label={t("find.title")} onKeyDown={onKeyDown}>
      <div className="fx-find-row">
        <div className="ui-input fx-find-box" data-error={invalid || undefined}>
          <input ref={input} type="text" value={text} placeholder={t("find.find")} aria-label={t("find.find")} spellCheck={false} aria-invalid={invalid || undefined}
            onChange={(event) => { setText(event.target.value); change({ text: event.target.value }); }} />
          <span aria-live="polite">{message}</span>
        </div>
        <Toggle label={t("find.matchCase")} pressed={Boolean(query.matchCase)} onChange={(matchCase) => change({ matchCase })}>Aa</Toggle>
        <Toggle label={t("find.wholeWord")} pressed={Boolean(query.wholeWord)} onChange={(wholeWord) => change({ wholeWord })}><u>ab</u></Toggle>
        <Toggle label={t("find.regex")} pressed={Boolean(query.regex)} onChange={(regex) => change({ regex })}>.*</Toggle>
        <i className="fx-find-gap" />
        <IconButton label={t("find.previous")} shortcut={formatShortcut("Shift+F3")} disabled={!total} onClick={() => void step(-1)}><FeatureIcon name="up" /></IconButton>
        <IconButton label={t("find.next")} shortcut="F3" disabled={!total} onClick={() => void step(1)}><FeatureIcon name="down" /></IconButton>
        <IconButton label={t("find.showReplace")} shortcut={formatShortcut("Mod+H")} pressed={replacing} onClick={() => finding.set((value) => ({ ...value, replacing: !value.replacing }))}><FeatureIcon name="replace" /></IconButton>
        <IconButton icon="x" label={t("common.close")} onClick={closeFind} />
      </div>
      {replacing && (
        <div className="fx-find-row">
          <input ref={second} type="text" className="ui-input fx-find-box" value={replacement} placeholder={t("find.replace")} aria-label={t("find.replace")}
            spellCheck={false} onChange={(event) => setReplacement(event.target.value)} />
          <button type="button" className="ui-button" disabled={!total} onClick={() => void replaceOne(replacement)}>{t("find.one")}</button>
          <button type="button" className="ui-button" disabled={!total} data-tip={t("find.allTip")} data-key={formatShortcut("Mod+Enter")} onClick={() => void replaceAll(replacement)}>{t("find.all")}</button>
        </div>
      )}
    </div>
  );
}
