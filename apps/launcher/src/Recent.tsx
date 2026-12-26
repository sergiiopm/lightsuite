import { useEffect, useState } from "react";
import { getLanguage, t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { cutFolder, cutName, shortFolder } from "./cut";
import { Fit } from "./Fit";
import { Mark } from "./Mark";
import type { Document } from "./model";
import { openDocument, suite } from "./suite";
import { when } from "./when";

function Line({ item, home }: { item: Document; home: string }) {
  const time = when(item.openedAt, getLanguage(), t("suite.now"));
  return (
    // On the line and not on the button, or the arrows would cover the next one with it.
    <li data-tip={item.path}>
      <button type="button" className="document" data-line data-main aria-label={`${item.name}, ${item.folder}, ${time}`} onClick={() => void openDocument(item)}>
        <Mark of={item.app} size={16} />
        <Fit text={item.name} cut={cutName} />
        <Fit className="folder" text={shortFolder(item.folder, home)} cut={cutFolder} />
        <time>{time}</time>
      </button>
    </li>
  );
}

/** What is open now stays "hace 5 minutos" for a minute only. */
function useMinutes(): void {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
}

export function Recent() {
  useMinutes();
  const value = useStore(suite);
  if (!value?.apps.some(({ installed }) => installed)) return null;
  return (
    <section className="recent-documents" aria-labelledby="recent">
      <h2 id="recent">{t("suite.recent")}</h2>
      {value.recent.length > 0
        ? <ul>{value.recent.map((item) => <Line key={`${item.app} ${item.path}`} item={item} home={value.home} />)}</ul>
        : <p>{t("suite.noRecent")}</p>}
    </section>
  );
}
