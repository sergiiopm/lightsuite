import { useEffect, useRef, useState } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import {
  EMU_PER_PX, getContext, getParts, run, setObject, setWrap, type Anchor, type Command, type ImageAttrs, type ShapeAttrs, type WrapMode,
} from "@/editor/core";
import { Button, Checkbox, NumberField, Select, SidePanel, TextField } from "@/ui";
import { ColorField, LengthField, Row } from "../shared/controls";
import { isNewRequest, useEditorValue } from "../shared/use-editor";
import "./insert.css";
import { pickImage, replaceImage } from "./media";
import "./messages";

export interface ObjectProps { focus?: "alt" | "layout" | "look" }
const WRAPS: WrapMode[] = ["inline", "square", "topAndBottom", "behind", "front"];
export const GEOMETRIES = [
  "rect", "roundRect", "ellipse", "triangle", "rtTriangle", "diamond", "parallelogram", "trapezoid", "pentagon", "hexagon", "octagon", "rightArrow", "leftArrow",
  "upArrow", "downArrow", "leftRightArrow", "chevron", "homePlate", "star5", "plus", "wedgeRectCallout", "line",
] as const;

const wrapOf = (anchor: Anchor | null): WrapMode =>
  !anchor ? "inline" : anchor.wrap === "none" ? (anchor.behind ? "behind" : "front") : anchor.wrap === "topAndBottom" ? "topAndBottom" : "square";
const selected = (state: Parameters<typeof getContext>[0]) => {
  const { object } = getContext(state);
  return object && object.node.type.name !== "math" ? object.node : null;
};

export default function ObjectPanel({ editor, props, close }: PanelProps<ObjectProps | undefined>) {
  const node = useEditorValue(editor, selected);
  const body = useRef<HTMLDivElement>(null);
  const focus = props?.focus;
  useEffect(() => {
    const field = body.current?.querySelector<HTMLElement>(`[data-part="${focus}"] :is(textarea,select,input,button)`);
    if (isNewRequest(props)) field?.focus();
  }, [props]);
  if (!node) return <SidePanel title={t("insert.object.image")} onClose={close}><p className="ui-note">{t("insert.object.none")}</p></SidePanel>;
  return <Fields key={node.type.name} {...{ editor, node, body, close }} />;
}

function Fields({ editor, node, body, close }: {
  editor: PanelProps["editor"]; node: NonNullable<ReturnType<typeof selected>>; body: React.RefObject<HTMLDivElement | null>; close(): void;
}) {
  const [keep, setKeep] = useState(true);
  const isImage = node.type.name === "image";
  const image = node.attrs as ImageAttrs;
  const shape = node.attrs as ShapeAttrs;
  const { width, height, anchor } = image;
  const apply = (command: Command) => void run(editor, command);
  const resize = (side: "width" | "height", value: number) => {
    const scale = value / node.attrs[side];
    apply(setObject(keep ? { width: Math.round(width * scale), height: Math.round(height * scale) } : { [side]: value }));
  };
  const mode = wrapOf(anchor);
  const place = (patch: Partial<Anchor>) => apply(setObject({ anchor: { ...anchor!, ...patch } }));
  const media = image.mediaId ? getParts(editor.state).media[image.mediaId] : null;
  const axis = (dir: "h" | "v") => {
    const [relKey, alignKey, offsetKey] = dir === "h" ? (["hRel", "hAlign", "hOffset"] as const) : (["vRel", "vAlign", "vOffset"] as const);
    const align = anchor![alignKey];
    const aligns = dir === "h" ? ["left", "center", "right"] as const : ["top", "center", "bottom"] as const;
    const froms = dir === "h" ? ["column", "margin", "page", "character"] as const : ["paragraph", "margin", "page", "line"] as const;
    const known = (froms as readonly string[]).includes(anchor![relKey] ?? froms[0]);
    return (
      <>
        <Row>
          <Select label={t(dir === "h" ? "insert.object.horizontal" : "insert.object.vertical")} value={(aligns as readonly string[]).includes(align ?? "") ? align! : "offset"}
            options={[...aligns.map((value) => ({ value: value as string, label: t(dir === "h" ? `insert.h.${value as "left"}` : `insert.v.${value as "top"}`) })), { value: "offset", label: t("insert.h.offset") }]}
            onChange={(value) => place(value === "offset" ? { [alignKey]: undefined, [offsetKey]: anchor![offsetKey] ?? 0 } : { [alignKey]: value, [offsetKey]: undefined })} />
          <Select label={t("insert.object.from")} value={known ? (anchor![relKey] ?? froms[0]) : null} onChange={(value) => place({ [relKey]: value })}
            options={froms.map((value) => ({ value: value as string, label: t(`insert.from.${value}`) }))} />
        </Row>
        {!align && <LengthField emu inline label={t("insert.object.offset")} value={anchor![offsetKey] ?? 0} onChange={(value) => place({ [offsetKey]: value })} />}
      </>
    );
  };
  return (
    <SidePanel title={t(isImage ? "insert.object.image" : "insert.object.shape")} onClose={close}>
      <div className="fx-stack" ref={body}>
        <section data-part="size">
          <Row>
            <LengthField emu label={t("insert.object.width")} value={width} min={9525} max={20_000_000} onChange={(value) => resize("width", value)} />
            <LengthField emu label={t("insert.object.height")} value={height} min={9525} max={20_000_000} onChange={(value) => resize("height", value)} />
          </Row>
          <Checkbox checked={keep} onChange={setKeep}>{t("insert.object.ratio")}</Checkbox>
          {isImage && (
            <>
              <NumberField inline label={t("insert.object.rotation")} value={image.rotation ?? 0} min={-360} max={360} step={15} precision={1} unit="°"
                onChange={(rotation) => apply(setObject({ rotation: rotation || null }))} />
              <div className="fx-actions">
                <Button onClick={() => void pickImage().then((file) => file && replaceImage(editor, file))}>{t("insert.object.replace")}</Button>
                {media?.width && media.height && (
                  <Button onClick={() => apply(setObject({ width: media.width! * EMU_PER_PX, height: media.height! * EMU_PER_PX, crop: null, rotation: null }))}>
                    {t("insert.object.original")}
                  </Button>
                )}
              </div>
            </>
          )}
        </section>
        {!isImage && (
          <section data-part="look">
            <h3>{t("insert.object.look")}</h3>
            <Select inline label={t("insert.object.kind")} value={shape.geometry} onChange={(geometry) => apply(setObject({ geometry }))}
              options={[...GEOMETRIES.map((value) => ({ value: value as string, label: t(`insert.geo.${value}`) })),
                ...((GEOMETRIES as readonly string[]).includes(shape.geometry) ? [] : [{ value: shape.geometry, label: shape.geometry }])]} />
            <ColorField inline empty="none" label={t("insert.object.fill")} value={shape.fill} onChange={(fill) => apply(setObject({ fill }))} />
            <ColorField inline empty="none" label={t("insert.object.line")} value={shape.stroke?.color ?? null}
              onChange={(color) => apply(setObject({ stroke: color ? { width: 9525, ...shape.stroke, color } : null }))} />
            <NumberField inline label={t("insert.object.lineWidth")} unit="pt" value={shape.stroke ? shape.stroke.width / 12700 : 0} min={0} max={40} step={0.25}
              onChange={(size) => apply(setObject({ stroke: size ? { color: "000000", ...shape.stroke, width: Math.round(size * 12700) } : null }))} />
            {!shape.textDoc && <div><Button onClick={() => apply(setObject({ textDoc: { type: "doc", content: [{ type: "paragraph" }] } }))}>{t("insert.object.addText")}</Button></div>}
          </section>
        )}
        <section data-part="layout">
          <h3>{t("insert.object.position")}</h3>
          <Select label={t("insert.object.wrap")} value={mode} onChange={(value) => apply(setWrap(value))} options={WRAPS.map((value) => ({ value, label: t(`insert.wrap.${value}`) }))} />
          {anchor && (
            <>
              {axis("h")}
              {axis("v")}
              {(mode === "square" || mode === "topAndBottom") && (
                <LengthField emu inline label={t("insert.object.distance")} min={0} max={3_000_000} value={(mode === "square" ? anchor.dist?.l : anchor.dist?.t) ?? 0}
                  onChange={(value) => place({ dist: mode === "square" ? { t: 0, b: 0, l: value, r: value } : { t: value, b: value, l: 0, r: 0 } })} />
              )}
            </>
          )}
        </section>
        {isImage && <section data-part="alt"><Alt key={image.mediaId} value={image.alt ?? ""} onChange={(alt) => apply(setObject({ alt: alt || null }))} /></section>}
      </div>
    </SidePanel>
  );
}

/** Written once at the end, so that a sentence is one undo step and not one per letter. */
function Alt({ value, onChange }: { value: string; onChange(value: string): void }) {
  const [text, setText] = useState(value);
  const last = useRef({ text, value, onChange });
  last.current = { text, value, onChange };
  useEffect(() => setText(value), [value]);
  const save = () => { if (last.current.text !== last.current.value) last.current.onChange(last.current.text.trim()); };
  useEffect(() => () => save(), []);
  return <div onBlur={save}><TextField rows={3} label={t("insert.object.alt")} hint={t("insert.object.altHint")} value={text} onChange={setText} /></div>;
}
