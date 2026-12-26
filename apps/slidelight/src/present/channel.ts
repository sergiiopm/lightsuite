/** What the main page and the window of the audience tell each other. They are pages of the same browser, so nothing else is in between. */
import type { Picked } from "~/app/model";
import type { Press } from "./run";
import type { Frame } from "./surface";

export type ToAudience = { type: "begin"; styles: [string, string]; size: [number, number]; frame: Frame | null } | { type: "frame"; frame: Frame } | { type: "next"; html: string } | { type: "reel"; reel: Picked };
export type FromAudience = { type: "hello" } | { type: "key"; press: Press } | { type: "step"; by: 1 | -1 } | { type: "link"; to: string };
export const channel = (): BroadcastChannel => new BroadcastChannel("slidelight-show");
