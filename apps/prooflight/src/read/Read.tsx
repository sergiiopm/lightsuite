import { useLayoutEffect, useRef, useState } from "react";
import type { Paper } from "~/app/paper";
import { onPulse } from "~/app/session";
import { Ribbon } from "~/find/Found";
import "./layers";
import { farther } from "~/table/commands";
import "~/table/press";
import { Card } from "~/mark/Card";
import { Veil } from "~/shrink/Veil";
import { Line } from "./Line";
import { onCopy, Reader } from "./reader";

/** The page takes the window. */
export function Read({ paper }: { paper: Paper }) {
  const host = useRef<HTMLDivElement>(null);
  const [reader, setReader] = useState<Reader | null>(null);
  const [kind, setKind] = useState("wide");
  useLayoutEffect(() => {
    const next = new Reader(paper, host.current!, () => farther(paper));
    const look = () => setKind(next.layout.kind);
    look();
    setReader(next);
    const stops = [onPulse(() => next.update()), next.onMove(look)];
    // The size of the page is known now, and the bar below says it.
    paper.pulse();
    const copy = (event: ClipboardEvent) => {
      const target = event.target as Element;
      if (paper.range && !target.closest?.("input, textarea, dialog")) onCopy(event, paper);
    };
    document.addEventListener("copy", copy);
    return () => {
      document.removeEventListener("copy", copy);
      stops.forEach((stop) => stop());
      next.destroy();
      setReader(null);
    };
  }, [paper]);
  const finding = paper.find !== null;
  return (
    <div className="stage" data-kind={kind} data-finding={finding || undefined} data-mode={paper.mode}>
      <div className="pages" ref={host} />
      {reader && <Line reader={reader} paper={paper} />}
      {reader && paper.mode === "shrink" && <Veil reader={reader} />}
      {reader && paper.mode === "read" && <Card paper={paper} reader={reader} />}
      {reader && finding && kind === "narrow" && <Ribbon paper={paper} />}
    </div>
  );
}
