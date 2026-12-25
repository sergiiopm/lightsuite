import { useMemo, useState } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { createParts, getParts, run } from "@/editor/core";
import type { NodeJson, NumberingLevel } from "@/model/document";
import { Button, Checkbox, Dialog, NumberField, Select, TextField } from "@/ui";
import { DocPreview } from "../shared/DocPreview";
import { ColorField, LengthField, Row } from "../shared/controls";
import "./format.css";
import { currentList, headingList, presetLevels, saveList, type Preset } from "./lists";
import "./messages";

const FORMATS = ["decimal", "lowerLetter", "upperLetter", "lowerRoman", "upperRoman", "decimalZero", "ordinal", "none", "bullet"] as const;
const PRESETS: Preset[] = ["bullet", "decimal", "outline", "legal"];
const GLYPHS = [["•", "Calibri"], ["◦", "Calibri"], ["▪", "Calibri"], ["–", "Calibri"], ["➢", "Segoe UI Symbol"], ["✓", "Segoe UI Symbol"], ["■", "Calibri"], ["*", "Calibri"]] as const;

export default function ListDialog({ editor, close }: PanelProps) {
  const [start] = useState(() => {
    const parts = getParts(editor.state);
    const item = currentList(editor.state);
    return { parts, item, levels: item ? parts.numbering.lists[item.numId]?.levels ?? null : null, headings: Boolean(item && headingList(parts) === item.numId) };
  });
  const [levels, setLevels] = useState<NumberingLevel[]>(() => {
    const own = start.levels ?? presetLevels("outline", t("format.li.article"));
    // Files may define fewer than nine levels.
    return own.length >= 9 ? own : [...own, ...presetLevels("outline", "").slice(own.length)];
  });
  const [at, setAt] = useState(start.item?.level ?? 0);
  const [headings, setHeadings] = useState(start.headings);
  const [fresh, setFresh] = useState(false);
  const level = levels[at];
  const change = (patch: Partial<NumberingLevel>) => setLevels(levels.map((item, index) => (index === at ? { ...item, ...patch } : item)));
  const bullet = level.format === "bullet";
  const indentLeft = level.paragraph?.indentLeft ?? 0;
  const hanging = -(level.paragraph?.firstLine ?? 0);

  const preview = useMemo(() => {
    const parts = createParts({ numbering: { lists: { 1: { abstractId: "0", levels } } } });
    // With the document defaults the sample has the font the list will have.
    const doc: NodeJson = {
      type: "doc", content: levels.flatMap((_, index) => Array.from({ length: index === 0 ? 1 : index === at ? 2 : 1 }, (): NodeJson => ({
        type: "paragraph", attrs: { numbering: { numId: "1", level: index }, spaceAfter: 60 },
        content: [{ type: "text", text: t("format.li.sample", { level: index + 1 }), ...(index === at && { marks: [{ type: "bold", attrs: { on: true } }] }) }],
      }))),
    };
    return { doc, parts: { ...parts, styles: { ...parts.styles, defaults: start.parts.styles.defaults } } };
  }, [levels, at]);

  const save = () => {
    run(editor, saveList({ levels, numId: fresh || !start.levels ? null : start.item!.numId, headings }));
    close();
  };
  return (
    <Dialog title={t("format.li.title")} width={760} onClose={close} onSubmit={save} footer={<>
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button variant="primary" type="submit">{t("common.apply")}</Button>
    </>}>
      <div className="fx-levels">
        <div>
          <div className="ui-field"><label>{t("format.li.presets")}</label>
            <div className="fx-actions">{PRESETS.map((preset) => <Button key={preset} onClick={() => setLevels(presetLevels(preset, t("format.li.article")))}>{t(`format.li.${preset}`)}</Button>)}</div>
          </div>
          <div className="ui-field"><label id="fx-level">{t("format.li.level")}</label>
            <div className="fx-steps" role="radiogroup" aria-labelledby="fx-level"
              onKeyDown={(event) => {
                const next = at + ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 }[event.key] ?? 0);
                if (next === at || !levels[next]) return;
                event.preventDefault();
                setAt(next);
                (event.currentTarget.children[next] as HTMLElement).focus();
              }}>
              {levels.map((_, index) => <button key={index} type="button" role="radio" aria-checked={index === at} tabIndex={index === at ? 0 : -1} aria-label={t("format.li.levelN", { level: index + 1 })} onClick={() => setAt(index)}>{index + 1}</button>)}
            </div>
          </div>
          <Row>
            <Select label={t("format.li.format")} value={level.format} options={[...FORMATS.map((id) => ({ value: id as string, label: t(`format.f.${id}`) })), ...((FORMATS as readonly string[]).includes(level.format) ? [] : [{ value: level.format, label: level.format }])]}
              onChange={(format) => change(format === "bullet" ? { format, text: "•", run: { ...level.run, font: "Calibri" } }
                : { format, ...(bullet && { text: `%${at + 1}.`, run: { ...level.run, font: undefined } }), ...(format === "none" && { text: "" }) })} />
            {bullet
              ? <Select label={t("format.li.symbol")} value={level.text} options={[...GLYPHS.map(([glyph]) => ({ value: glyph as string, label: glyph as string })), ...(GLYPHS.some(([glyph]) => glyph === level.text) ? [] : [{ value: level.text, label: level.text }])]}
                  onChange={(text) => change({ text, run: { ...level.run, font: GLYPHS.find(([glyph]) => glyph === text)?.[1] ?? level.run?.font } })} />
              : <TextField label={t("format.li.text")} value={level.text} onChange={(text) => change({ text })} />}
          </Row>
          {!bullet && <p className="ui-note" style={{ marginTop: -6 }}>{t("format.li.textHint")}</p>}
          <Row>
            {!bullet && <NumberField label={t("format.li.start")} value={level.start} min={0} max={9999} precision={0} onChange={(value) => change({ start: value })} />}
            {!bullet && at > 0 && <Select label={t("format.li.restart")} value={level.restartAfter === undefined ? "" : String(level.restartAfter)}
              options={[{ value: "", label: t("format.li.anyLevel") }, ...Array.from({ length: at }, (_, index) => ({ value: String(index + 1), label: t("format.li.levelN", { level: index + 1 }) })), { value: "0", label: t("format.li.never") }]}
              onChange={(value) => change({ restartAfter: value === "" ? undefined : Number(value) })} />}
            <Select label={t("format.li.align")} value={level.align} options={(["left", "center", "right"] as const).map((id) => ({ value: id, label: t(`format.t.${id}`) }))} onChange={(align) => change({ align })} />
            <Select label={t("format.li.suffix")} value={level.suffix} options={(["tab", "space", "nothing"] as const).map((id) => ({ value: id, label: t(`format.x.${id}`) }))} onChange={(suffix) => change({ suffix })} />
            <LengthField label={t("format.li.position")} value={indentLeft} min={0} max={14400} onChange={(value) => change({ paragraph: { ...level.paragraph, indentLeft: value } })} />
            <LengthField label={t("format.li.hanging")} value={hanging} min={0} max={7200} onChange={(value) => change({ paragraph: { ...level.paragraph, firstLine: -value } })} />
            <ColorField label={t("format.li.color")} empty="auto" value={level.run?.color ?? "auto"} onChange={(color) => change({ run: { ...level.run, color: color === "auto" ? undefined : color ?? undefined } })} />
          </Row>
          <Checkbox checked={Boolean(level.run?.bold)} onChange={(on) => change({ run: { ...level.run, bold: on || undefined } })}>{t("format.li.bold")}</Checkbox>
          <Checkbox checked={headings} onChange={setHeadings}>{t("format.li.headings")}</Checkbox>
          {start.levels && <Checkbox checked={fresh} onChange={setFresh}>{t("format.li.newList")}</Checkbox>}
        </div>
        <div><DocPreview doc={preview.doc} parts={preview.parts} zoom={0.62} padding={18} label={t("shared.preview")} /></div>
      </div>
    </Dialog>
  );
}
