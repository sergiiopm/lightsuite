/** How many dialogs are over the window, which does nothing else until they close. */
import { createStore } from "@/app/store";

const open = new Set<HTMLDialogElement>();
export const modals = createStore(0);

export function showModal(dialog: HTMLDialogElement): void {
  if (!dialog.open) dialog.showModal();
  modals.set(open.add(dialog).size);
}

export function closeModal(dialog: HTMLDialogElement): void {
  dialog.close();
  open.delete(dialog);
  modals.set(open.size);
}
