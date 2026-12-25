/**
 * What happens when the end of a section is deleted, whatever deleted it. As in Word, the text before it joins the
 * section that follows, which goes on showing the headers it took from the ones before.
 */
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, type Transaction } from "@tiptap/pm/state";
import { Mapping, ReplaceStep } from "@tiptap/pm/transform";
import type { DocumentParts, Section } from "@/model/document";
import { getParts, nextId, partsAfter, setPart } from "../parts";

const AREAS = ["headers", "footers"] as const;
const KINDS = ["default", "first", "even"] as const;

const idsOf = (doc: PmNode, parts: DocumentParts): string[] =>
  [...doc.children.map((node) => node.attrs.sectionId as string | null), parts.finalSectionId].filter((id): id is string => Boolean(id && parts.sections[id]));

/** All the sections in the order of the text. */
export const sectionsOf = (doc: PmNode, parts: DocumentParts): Section[] => idsOf(doc, parts).map((id) => parts.sections[id]);

/** The headers that a section shows, with those it takes from the ones before it. */
export function withInherited(section: Section, before: readonly Section[]): Section {
  const inherited = (area: (typeof AREAS)[number]) => Object.assign({}, ...before.map((one) => one[area]), section[area]) as Section["headers"];
  return { ...section, headers: inherited("headers"), footers: inherited("footers") };
}

/** A paragraph that lost its end goes on with the attributes of its start, and with them the end of its section. */
function dropDeletedEnds(transactions: readonly Transaction[], tr: Transaction): void {
  const maps = transactions.flatMap((one) => one.mapping.maps);
  let count = 0;
  for (const one of transactions) {
    for (const [index, step] of one.steps.entries()) {
      count += 1;
      if (!(step instanceof ReplaceStep)) continue;
      const $from = one.docs[index].resolve(step.from);
      const $to = one.docs[index].resolve(step.to);
      const { sectionId } = $from.parent.attrs;
      if (!sectionId || !$from.parent.isTextblock || step.to <= $from.end()) continue;
      const rest = new Mapping(maps.slice(count));
      const $start = tr.doc.resolve(rest.map(step.from, -1));
      if (!$start.parent.isTextblock || $start.parent.attrs.sectionId !== sectionId) continue;
      const isJoined = $to.parent.isTextblock && rest.map(step.getMap().map(step.to, 1), 1) <= $start.end();
      tr.setNodeAttribute($start.before(), "sectionId", isJoined ? $to.parent.attrs.sectionId ?? null : null);
    }
  }
}

export function sectionsPlugin(): Plugin {
  return new Plugin({
    appendTransaction(transactions, old, state) {
      if (!transactions.some((tr) => tr.docChanged) || transactions.some(isHistoryTransaction)) return null;
      const before = getParts(old);
      if (Object.keys(before.sections).length < 2) return null;
      const oldIds = idsOf(old.doc, before);
      const { tr } = state;
      dropDeletedEnds(transactions, tr);
      const ids = idsOf(tr.doc, getParts(state));
      const left = new Set(ids);
      for (const [at, id] of oldIds.entries()) {
        if (!at || !left.has(id) || left.has(oldIds[at - 1])) continue;
        const parts = partsAfter(state, tr);
        const place = ids.indexOf(id);
        const list = ids.map((one) => parts.sections[one]);
        const was = withInherited(before.sections[id], oldIds.slice(0, at).map((one) => before.sections[one]));
        const is = withInherited(list[place], list.slice(0, place));
        for (const area of AREAS) {
          for (const kind of KINDS) {
            const shown = was[area][kind];
            const story = shown && parts.stories[shown];
            if (!story || is[area][kind] === shown) continue;
            // One that another section still has is copied, so that each one is edited on its own.
            const isShared = list.some((one) => one[area][kind] === shown);
            const own = isShared ? `kept${nextId(Object.keys(partsAfter(state, tr).stories).map((key) => key.replace(/\D/g, "")))}` : shown;
            if (isShared) setPart(state, tr, ["stories", own], story);
            const section = partsAfter(state, tr).sections[id];
            setPart(state, tr, ["sections", id], { ...section, [area]: { ...section[area], [kind]: own }, dirty: true });
          }
        }
      }
      return tr.steps.length ? tr : null;
    },
  });
}
