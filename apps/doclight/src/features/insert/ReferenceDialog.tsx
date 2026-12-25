import { useMemo, useState } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { run } from "@/editor/core";
import { Button, Checkbox, Dialog, Select } from "@/ui";
import { ListBox } from "../shared/ListBox";
import { Row } from "../shared/controls";
import { pagesOf } from "./fields";
import "./messages";
import { getTargets, insertReference, type Show, type TargetKind } from "./references";

const KINDS: TargetKind[] = ["heading", "numbered", "caption", "bookmark"];
export default function ReferenceDialog({ editor, close }: PanelProps) {
  const targets = useMemo(() => getTargets(editor.state), []);
  const [kind, setKind] = useState<TargetKind>(() => KINDS.find((item) => targets.some((target) => target.kind === item)) ?? "heading");
  const list = targets.filter((target) => target.kind === kind);
  const [id, setId] = useState<string | null>(null);
  const target = list.find((item) => item.id === id) ?? list[0] ?? null;
  const [wanted, setShow] = useState<Show | null>(null);
  const [link, setLinked] = useState(true);
  const shows: Show[] = ["text", ...(kind === "caption" ? ["label" as const] : []), ...(target?.numbered ? ["number" as const] : []), "page", "relative"];
  const natural: Show = kind === "caption" ? "label" : kind === "numbered" ? "number" : "text";
  const show = wanted && shows.includes(wanted) ? wanted : shows.includes(natural) ? natural : "text";
  const insert = () => {
    if (!target) return;
    run(editor, insertReference(target, show, link, pagesOf(editor)));
    close();
  };
  return (
    <Dialog title={t("insert.ref.title")} width={480} onClose={close} onSubmit={insert} footer={<>
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button variant="primary" type="submit" disabled={!target}>{t("common.insert")}</Button>
    </>}>
      <Row>
        <Select label={t("insert.ref.to")} value={kind} onChange={(value) => setKind(value)} options={KINDS.map((value) => ({ value, label: t(`insert.kind.${value}`) }))} />
        <Select label={t("insert.ref.show")} value={show} onChange={(value) => setShow(value)} options={shows.map((value) => ({ value, label: t(`insert.ref.${value}`) }))} />
      </Row>
      <ListBox label={t("insert.ref.which")} height={236} value={target?.id ?? null} onChange={setId} onAccept={insert} empty={t("insert.ref.empty")}
        items={list.map((item) => ({ id: item.id, label: item.label, style: { paddingLeft: 9 + item.level * 14 } }))} />
      <Checkbox checked={link} onChange={setLinked}>{t("insert.ref.link")}</Checkbox>
    </Dialog>
  );
}
