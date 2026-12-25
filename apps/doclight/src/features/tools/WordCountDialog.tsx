import { useMemo, useState } from "react";
import { formatNumber, t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { getDocumentCounts, getSelectionCounts } from "@/editor/core";
import { getLayout } from "@/layout";
import { Button, Checkbox, Dialog } from "@/ui";
import "../settings/settings.css";
import { countExtras, readingMinutes } from "./counts";
import "./messages";

export default function WordCountDialog({ editor, close }: PanelProps) {
  const { state } = editor;
  const body = useMemo(() => getDocumentCounts(state), []);
  const selection = useMemo(() => getSelectionCounts(state), []);
  const extras = useMemo(() => countExtras(state), []);
  const [withExtras, setWithExtras] = useState(true);
  const pages = getLayout(editor.view)?.info.pageCount;
  const of = (key: keyof typeof body) => body[key] + (withExtras ? extras[key] : 0);
  return (
    <Dialog title={t("counts.title")} width={400} onClose={close} onSubmit={close} footer={<Button variant="primary" type="submit">{t("common.close")}</Button>}>
      <table className="fx-counts">
        {selection && <thead><tr><th /><th scope="col">{t("counts.selection")}</th><th scope="col">{t("counts.document")}</th></tr></thead>}
        <tbody>
          {pages !== undefined && <tr><th scope="row">{t("counts.pages")}</th>{selection && <td />}<td>{formatNumber(pages)}</td></tr>}
          {(["words", "charactersWithSpaces", "characters", "paragraphs"] as const).map((key) => (
            <tr key={key}><th scope="row">{t(`counts.${key}`)}</th>{selection && <td>{formatNumber(selection[key])}</td>}<td>{formatNumber(of(key))}</td></tr>
          ))}
          <tr><th scope="row">{t("counts.reading")}</th>{selection && <td>{t("counts.minutes", { count: readingMinutes(selection.words) })}</td>}<td>{t("counts.minutes", { count: readingMinutes(of("words")) })}</td></tr>
        </tbody>
      </table>
      {extras.words > 0 && <Checkbox checked={withExtras} onChange={setWithExtras}>{t("counts.extras")}</Checkbox>}
    </Dialog>
  );
}
