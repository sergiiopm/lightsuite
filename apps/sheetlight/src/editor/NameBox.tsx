import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { t } from "@/app/i18n";
import type { EditSession } from "@/editor/session";
import { cellName } from "@/engine/types";

/**
 * The active cell (`B7`). With Enter it goes to what was typed (`C10`, `A1:D20`, `B:B`,
 * `3:5`, `Hoja2!A1`); what cannot be read stays, with the reason under it.
 */
export function NameBox({ session }: { readonly session: EditSession }) {
  const { selection: store } = session;
  const label = cellName(useSyncExternalStore(store.subscribe, store.get, store.get).active);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => setError(null), [label]);

  const reset = () => {
    setDraft(null);
    setError(null);
  };
  return (
    <div className="name-box" data-sheetlight-editor="">
      <input ref={input} aria-label={t("ed.nameBox")} data-tip={t("ed.nameBox")} aria-invalid={error !== null || undefined} spellCheck={false} autoComplete="off" value={draft ?? label}
        onFocus={(event) => event.currentTarget.select()} onBlur={reset}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(null);
        }}
        onKeyDown={(event) => {
          if (!(event.ctrlKey || event.metaKey || event.key === "F6")) event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            reset();
            session.focusGrid();
          } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            const message = session.navigateTo(draft ?? label);
            if (message === null) reset();
            else {
              setError(message);
              input.current?.select();
            }
          }
        }} />
      {error !== null && <div role="alert" className="edit-pop name-error">{error}</div>}
    </div>
  );
}
