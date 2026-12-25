import type { Editor } from "@tiptap/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { describeError } from "@/app/backend";
import { contentOf } from "@/app/content";
import { formatNumber, t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { insertField, run, updateFields } from "@/editor/core";
import { Button, Checkbox, NumberField, Select, SidePanel, TextField } from "@/ui";
import { getFeatureHost } from "../host";
import { documentLanguage, parseField } from "../insert/fields";
import "../insert/insert.css";
import { FeatureIcon } from "../shared/FeatureIcon";
import { Row } from "../shared/controls";
import { runAndFocus, useEditorValue } from "../shared/use-editor";
import { fileNames, keyOf, lookup, mergeText, openSource, toDataSet, type DataSet, type Lookup, type Source } from "./data";
import { mergeAll, mergeFields, mergeOne } from "./merge";
import "./merge.css";
import "./messages";

interface Memory { source: Source; sheet: number; data: DataSet; mapping: Record<string, string>; pattern: string }
/** The list stays chosen while the document is open. */
const memory = new WeakMap<Editor, Memory>();

/** Shows a record in the fields, or their names. It is not an edit, so it leaves no trace in undo. */
function show(editor: Editor, find: Lookup | null): void {
  if (editor.isDestroyed) return;
  const language = documentLanguage(editor.state);
  run(editor, (state, dispatch, view) => updateFields(({ instr, kind }) => {
    if (kind !== "mergeField") return null;
    return find ? mergeText(instr, find, language) : `«${parseField(instr).argument}»`;
  })(state, dispatch && ((tr) => dispatch(tr.setMeta("addToHistory", false))), view));
}

export default function MergePanel({ editor, close }: PanelProps) {
  const [now, setNow] = useState<Memory | null>(() => memory.get(editor) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState(false);
  const [index, setIndex] = useState(0);
  const [range, setRange] = useState<[number, number]>([1, now?.data.records.length ?? 1]);
  const [kind, setKind] = useState<"one" | "many">("one");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const body = useEditorValue(editor, (state) => state.doc);
  const fields = useMemo(() => {
    const letter = contentOf(editor);
    return mergeFields(letter.body, letter.parts);
  }, [body]);

  const save = (next: Memory) => {
    memory.set(editor, next);
    setNow(next);
  };
  const load = async (source: Source, sheet: number) => {
    setLoading(true);
    setError(null);
    try {
      const data = toDataSet(await source.read(sheet), (number) => t("merge.column", { number }));
      if (!data.records.length) throw new Error("empty");
      save({ source, sheet, data, mapping: now?.mapping ?? {}, pattern: `{${data.columns[0]}}` });
      setRange([1, data.records.length]);
      setIndex(0);
    } catch (reason) {
      setError(t(`merge.${errorKey(reason)}`));
    } finally {
      setLoading(false);
    }
  };
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      await load(await openSource(file, documentLanguage(editor.state)), 0);
    } catch (reason) {
      setError(t(`merge.${errorKey(reason)}`));
      setLoading(false);
    }
  };

  const data = now?.data;
  const find = (at: number) => lookup(data!, data!.records[at] ?? [], now!.mapping);
  useEffect(() => {
    if (preview && data) show(editor, find(index));
  }, [preview, index, now, sameFields(fields)]);
  useEffect(() => () => { if (preview) show(editor, null); }, [preview]);
  useEffect(() => () => stop.current?.abort(), []);

  const missing = data ? fields.filter((field) => !data.columns.some((column) => keyOf(column) === keyOf(field))) : [];
  const [from, to] = [Math.min(...range), Math.max(...range)];
  const names = useMemo(() => (now ? fileNames(now.pattern, (at) => lookup(now.data, now.data.records[from - 1 + at] ?? [], now.mapping)) : null), [now, from]);

  const finish = async () => {
    if (!data || !names) return;
    setMessage(null);
    const letter = contentOf(editor);
    const language = documentLanguage(editor.state);
    const host = getFeatureHost();
    const total = to - from + 1;
    const abort = (stop.current = new AbortController());
    try {
      if (kind === "one") {
        const merged = mergeAll(letter, Array.from({ length: total }, (_, at) => find(from - 1 + at)), language);
        await host.openDocument({ title: t("merge.result", { title: now!.source.name.replace(/\.\w+$/, "") }), ...merged }, editor);
      } else {
        setProgress({ done: 0, total });
        const done = await host.saveDocuments(Array.from({ length: total }, (_, at) => names(at)), (at) => mergeOne(letter, find(from - 1 + at), language), editor, { onProgress: setProgress, signal: abort.signal });
        if (done) setMessage([t("merge.saved", { count: done.saved }), done.failed].filter(Boolean).join(". "));
      }
    } catch (reason) {
      setMessage(`${t("merge.failed")}. ${describeError(reason)}`);
    } finally {
      setProgress(null);
    }
  };

  return (
    <SidePanel title={t("merge.title")} onClose={close}>
      <div className="fx-stack">
        <section>
          {!now && <p className="ui-note">{t("merge.intro")}</p>}
          <h3>{t("merge.data")}</h3>
          <input ref={input} type="file" hidden accept=".xlsx,.xlsm,.csv,.tsv,.txt" aria-label={t("merge.choose")}
            onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = ""; }} />
          {now ? (
            <div className="fx-source">
              <div><b title={now.source.name}>{now.source.name}</b><span>{t("merge.records", { count: now.data.records.length })}</span></div>
              <Button onClick={() => input.current!.click()}>{t("merge.change")}</Button>
            </div>
          ) : (
            <>
              <div><Button variant="primary" disabled={loading} onClick={() => input.current!.click()}>{t("merge.choose")}</Button></div>
              <p className="ui-note">{loading ? t("merge.loading") : t("merge.formats")}</p>
            </>
          )}
          {error && <p className="ui-note" data-error role="alert">{error}</p>}
          {now && now.source.sheets.length > 1 && (
            <Select inline label={t("merge.sheet")} value={String(now.sheet)} options={now.source.sheets.map((label, value) => ({ value: String(value), label }))} onChange={(sheet) => void load(now.source, Number(sheet))} />
          )}
        </section>
        {data && (
          <>
            <section>
              <h3>{t("merge.fields")}</h3>
              <p className="ui-note" style={{ marginTop: -6 }}>{t("merge.fieldsHint")}</p>
              <div className="fx-fields">
                {data.columns.map((column) => (
                  <button key={column} type="button" onMouseDown={(event) => event.preventDefault()}
                    onClick={() => runAndFocus(editor, insertField(`MERGEFIELD "${column.replace(/["\\]/g, "\\$&")}"`, "mergeField", `«${column}»`))}>
                    <span>{column}</span><i>{data.records[index]?.[data.columns.indexOf(column)]}</i>
                  </button>
                ))}
              </div>
              {missing.length > 0 && (
                <>
                  <h3>{t("merge.missing")}</h3>
                  {missing.map((field) => (
                    <Select key={field} label={t("merge.useColumn", { field })} value={now.mapping[field] ?? ""} onChange={(column) => save({ ...now, mapping: { ...now.mapping, [field]: column } })}
                      options={[{ value: "", label: t("merge.leave") }, ...data.columns.map((value) => ({ value, label: value }))]} />
                  ))}
                </>
              )}
            </section>
            <section>
              <div className="fx-record">
                <Checkbox checked={preview} onChange={setPreview}>{t("merge.preview")}</Checkbox>
                <button type="button" className="ui-tool" aria-label={t("merge.previous")} data-tip={t("merge.previous")} disabled={index === 0} onClick={() => { setIndex(index - 1); setPreview(true); }}><FeatureIcon name="previous" /></button>
                <output>{t("merge.position", { index: index + 1, total: data.records.length })}</output>
                <button type="button" className="ui-tool" aria-label={t("merge.next")} data-tip={t("merge.next")} disabled={index >= data.records.length - 1} onClick={() => { setIndex(index + 1); setPreview(true); }}><FeatureIcon name="next" /></button>
              </div>
            </section>
            <section>
              <h3>{t("merge.finish")}</h3>
              <Select aria-label={t("merge.finish")} value={kind} onChange={(value) => setKind(value)} options={(["one", "many"] as const).map((value) => ({ value, label: t(`merge.${value}`) }))} />
              <Row>
                <NumberField plain label={t("merge.from")} value={range[0]} min={1} max={data.records.length} precision={0} onChange={(value) => setRange([value, range[1]])} />
                <NumberField plain label={t("merge.to")} value={range[1]} min={1} max={data.records.length} precision={0} onChange={(value) => setRange([range[0], value])} />
              </Row>
              {kind === "many" && (
                <TextField label={t("merge.name")} value={now.pattern} onChange={(pattern) => save({ ...now, pattern })}
                  hint={`${t("merge.nameHint", { example: `{${data.columns[Math.min(1, data.columns.length - 1)]}}` })}. ${t("merge.sample", { name: names!(0) })}`} />
              )}
              {!fields.length && <p className="ui-note">{t("merge.noFields")}</p>}
              <div className="fx-actions">
                {progress
                  ? <><Button onClick={() => stop.current?.abort()}>{t("merge.stop")}</Button><span role="status">{t("merge.saving", { done: formatNumber(progress.done), total: formatNumber(progress.total) })}</span></>
                  : <Button variant="primary" disabled={!fields.length || loading} onClick={() => void finish()}>{t(kind === "one" ? "merge.create" : "merge.save")}</Button>}
              </div>
              {message && <p className="ui-note" role="status">{message}</p>}
            </section>
          </>
        )}
      </div>
    </SidePanel>
  );
}
const sameFields = (fields: string[]) => fields.join("\u0000");
function errorKey(reason: unknown): "xls" | "large" | "empty" | "bad" {
  const text = reason instanceof Error ? reason.message : "";
  return text === "xls" ? "xls" : text === "too large" ? "large" : text === "empty" ? "empty" : "bad";
}
