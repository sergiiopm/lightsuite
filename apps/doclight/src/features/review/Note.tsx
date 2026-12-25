import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { getLanguage, t } from "@/app/i18n";
import {
  addComment, batch, deleteComment, replyToComment, resolveComment, run, setStory, type Command,
} from "@/editor/core";
import type { Comment, NodeJson } from "@/model/document";
import { Menu, MenuItem } from "@/ui";
import { isUnsigned } from "../settings/sign";
import { currentAuthor, updateSettings, useSettings } from "../settings/store";
import { FeatureIcon } from "../shared/FeatureIcon";
import { resolveItem, type ChangeItem, type CommentItem } from "./items";
import { marginStore } from "./store";

export function shortDate(value: string | null | undefined, now = new Date()): string {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return date.toLocaleTimeString(getLanguage(), { hour: "numeric", minute: "2-digit" });
  if (days === 1) return t("review.yesterday");
  return date.toLocaleDateString(getLanguage(), { day: "numeric", month: "short", ...(date.getFullYear() !== now.getFullYear() && { year: "numeric" }) });
}

function plainText(node: NodeJson): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "tab") return "\t";
  if (node.type === "hardBreak") return "\n";
  return (node.content ?? []).map(plainText).join(node.type === "doc" ? "\n" : "");
}
const toDoc = (text: string): NodeJson => ({
  type: "doc", content: text.split("\n").map((line) => ({ type: "paragraph", content: line ? [{ type: "text", text: line }] : [] })),
});

const goTo = (editor: Editor, from: number) =>
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(from))));

interface ComposerProps { initial?: string; placeholder: string; action: string; onSubmit(text: string): void; onCancel(): void }
function Composer({ initial = "", placeholder, action, onSubmit, onCancel }: ComposerProps) {
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const area = ref.current!;
    area.focus({ preventScroll: true });
    area.setSelectionRange(area.value.length, area.value.length);
  }, []);
  const submit = () => { if (text.trim()) onSubmit(text.trim()); };
  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      submit();
    }
  };
  return (
    <div className="fx-composer">
      <textarea ref={ref} className="ui-input" rows={2} value={text} placeholder={placeholder} aria-label={placeholder}
        onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} />
      <div className="fx-note-actions">
        <button type="button" disabled={!text.trim()} onClick={submit}>{action}</button>
        <button type="button" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}

/** Asks for the name in the note itself, so nothing stops and nothing takes the focus. */
function Signature({ onDone }: { onDone(): void }) {
  const [name, setName] = useState("");
  const save = () => { if (name.trim()) updateSettings({ author: name.trim() }); };
  return (
    <div className="fx-sign">
      <input className="ui-input" value={name} maxLength={80} placeholder={t("review.yourName")} aria-label={t("review.yourName")} spellCheck={false}
        onChange={(event) => setName(event.target.value)} onBlur={save}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Enter") save();
          onDone();
        }} />
      <p>{t("review.signHint")}</p>
    </div>
  );
}

const Head = ({ author, date }: { author: string; date?: string | null }) => (
  <div className="fx-note-head">
    <b>{author || t("review.unknown")}</b>
    {date && <time dateTime={date}>{shortDate(date)}</time>}
  </div>
);

function CommentBody({ editor, comment, isRoot, active }: { editor: Editor; comment: Comment; isRoot: boolean; active: boolean }) {
  const [editing, setEditing] = useState(false);
  const text = plainText(comment.doc);
  const focusText = () => editor.view.focus();
  return (
    <div className="fx-comment">
      <Head author={comment.author} date={comment.date} />
      {active && isUnsigned(comment.author, comment.date) && <Signature onDone={focusText} />}
      <Menu label={t("review.actions")} align="end" trigger={(props) => (
        <button type="button" className="fx-note-more" aria-label={t("review.actions")} {...props}><FeatureIcon name="dots" /></button>
      )}>
        <MenuItem onSelect={() => setEditing(true)}>{t("review.edit")}</MenuItem>
        <MenuItem onSelect={() => { run(editor, deleteComment(comment.id)); focusText(); }}>{t("review.delete")}</MenuItem>
      </Menu>
      {editing ? (
        <Composer initial={text} placeholder={t("review.placeholder")} action={t("review.save")} onCancel={() => setEditing(false)}
          onSubmit={(value) => {
            if (value !== text) run(editor, setStory("comments", comment.id, toDoc(value)));
            setEditing(false);
          }} />
      ) : <p>{text}</p>}
      {isRoot && comment.resolved && <p className="fx-note-state">{t("review.resolved")}</p>}
    </div>
  );
}

export function CommentNote({ editor, item, replying, active }: { editor: Editor; item: CommentItem; replying: boolean; active: boolean }) {
  const store = marginStore(editor);
  const { comment, replies } = item;
  const act = (command: Command) => {
    run(editor, command);
    editor.view.focus();
  };
  return (
    <>
      <CommentBody editor={editor} comment={comment} isRoot active={active} />
      {replies.map((reply) => <CommentBody key={reply.id} editor={editor} comment={reply} isRoot={false} active={active && !isUnsigned(comment.author, comment.date)} />)}
      {replying ? (
        <Composer placeholder={t("review.replyPlaceholder")} action={t("review.reply")} onCancel={() => store.set({ replying: null })}
          onSubmit={(text) => {
            store.set({ replying: null });
            act(replyToComment(comment.id, text, currentAuthor()));
          }} />
      ) : (
        <div className="fx-note-actions">
          <button type="button" onClick={() => { goTo(editor, item.from); store.set({ replying: comment.id }); }}>{t("review.reply")}</button>
          <button type="button" onClick={() => act(resolveComment(comment.id, !comment.resolved))}>
            {t(comment.resolved ? "review.reopen" : "review.resolve")}
          </button>
        </div>
      )}
    </>
  );
}

function ChangeText({ item }: { item: ChangeItem }) {
  const inserted = item.inserted.replace(/\s+/g, " ").trim();
  const deleted = item.deleted.replace(/\s+/g, " ").trim();
  if (item.kind === "format") return <p>{t("review.format")}</p>;
  if (item.target === "row") return <p>{t(item.kind === "insertion" ? "review.newRow" : "review.deletedRow")}</p>;
  if (item.target === "paragraph" && !inserted && !deleted) return <p>{t(item.kind === "insertion" ? "review.newParagraph" : "review.joined")}</p>;
  return (
    <p>
      {item.kind !== "insertion" && <del aria-label={`${t("review.deleted")} ${deleted}`}>{deleted || t("review.object")}</del>}
      {item.kind === "replacement" && " "}
      {item.kind !== "deletion" && <ins aria-label={`${t("review.inserted")} ${inserted}`}>{inserted || t("review.object")}</ins>}
    </p>
  );
}

export function ChangeNote({ editor, item, active }: { editor: Editor; item: ChangeItem; active: boolean }) {
  const act = (accept: boolean) => {
    run(editor, resolveItem(item, accept));
    editor.view.focus();
  };
  return (
    <>
      <Head author={item.author} date={item.date} />
      {active && isUnsigned(item.author, item.date) && <Signature onDone={() => editor.view.focus()} />}
      <ChangeText item={item} />
      <div className="fx-note-actions">
        <button type="button" onClick={() => act(true)}>{t("review.accept")}</button>
        <button type="button" onClick={() => act(false)}>{t("review.reject")}</button>
      </div>
    </>
  );
}

export function DraftNote({ editor }: { editor: Editor }) {
  const store = marginStore(editor);
  const { author } = useSettings();
  const note = useRef<HTMLDivElement>(null);
  const close = () => {
    store.set({ draft: null });
    editor.view.focus();
  };
  return (
    <div ref={note}>
      <Head author={currentAuthor().name} />
      {!author.trim() && <Signature onDone={() => note.current?.querySelector("textarea")?.focus()} />}
      <Composer placeholder={t("review.placeholder")} action={t("review.comment")} onCancel={close}
        onSubmit={(text) => {
          const { draft } = store.state;
          if (draft) {
            const select: Command = (state, dispatch) => {
              dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, draft.from, draft.to)));
              return true;
            };
            run(editor, batch(select, addComment(text, currentAuthor())));
          }
          close();
        }} />
    </div>
  );
}
