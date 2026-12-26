import { useEffect, useRef } from "react";
import { useLanguage } from "@/app/i18n";
import { useStore } from "@/app/store";
import { QuestionDialog } from "@/shell/Question";
import type { Deck } from "~/app/deck";
import { prefs } from "~/app/prefs";
import { Comments } from "~/comments/Comments";
import { FootersDialog } from "~/footers/Footers";
import { useRemarks } from "~/comments/remarks";
import { decks, getDeck } from "~/app/session";
import { FindPanel } from "~/find/FindPanel";
import { LinkPanel } from "~/links/LinkPanel";
import { Looks } from "~/looks/Looks";
import { Present } from "~/present/Present";
import { Print } from "~/print/Print";
import { Bar } from "~/shell/Bar";
import { Notices } from "~/shell/Notices";
import { Palette } from "~/shell/Palette";
import { StatusBar } from "~/shell/StatusBar";
import { TitleBar } from "~/shell/TitleBar";
import { Side, useReading } from "~/reading/Reading";
import { Stage } from "~/stage/Stage";
import { SlideMenu } from "~/slides/SlideMenu";
import { ContextMenu } from "~/words/ContextMenu";

/** The script keeps its editor while its tab is away. Here it only gets a place. */
function Script({ deck }: { deck: Deck }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const { element } = deck.script!;
    place.current!.append(element);
    element.scrollTop = Number(element.dataset.top ?? 0);
    const keep = () => { element.dataset.top = String(element.scrollTop); };
    element.addEventListener("scroll", keep, { passive: true });
    return () => {
      element.removeEventListener("scroll", keep);
      element.remove();
    };
  }, [deck]);
  return <div className="script" ref={place} />;
}

export default function App() {
  useLanguage();
  const active = useStore(decks, (value) => value.active);
  const shown = useStore(prefs, (value) => value.script);
  const deck = getDeck(active);
  const reading = useReading(deck);
  const noted = useStore(prefs, (value) => value.comments);
  const remarks = useRemarks(deck);
  const commented = noted && remarks.length > 0;
  return (
    <>
      <TitleBar />
      <Bar />
      <main className="work" data-side={shown ? "" : undefined} data-scripted={deck?.scripted || reading ? "" : undefined} data-reading={reading ? "" : undefined} data-comments={commented ? "" : undefined}>
        {deck && (
          <>
            {deck.scripted ? <Script key={`script-${deck.key}`} deck={deck} /> : <Side key={`list-${deck.key}`} deck={deck} />}
            <Stage key={`stage-${deck.key}`} deck={deck} />
            {commented && <Comments key={`comments-${deck.key}`} deck={deck} remarks={remarks} />}
          </>
        )}
        <FindPanel />
        <Notices />
      </main>
      <StatusBar />
      <Palette />
      <QuestionDialog />
      <Looks />
      <LinkPanel />
      <ContextMenu />
      <SlideMenu />
      <Print />
      <FootersDialog />
      <Present />
    </>
  );
}
