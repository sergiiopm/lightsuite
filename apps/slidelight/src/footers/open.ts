import { createStore } from "@/app/store";
import type { Deck } from "~/app/deck";

/** The deck whose footers are being chosen. */
export const footing = createStore<Deck | null>(null);
