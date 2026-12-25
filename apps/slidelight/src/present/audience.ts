/** The window that the audience sees. It draws what it is told, and passes on its keys and clicks. */
import { prepare } from "~/stage/drawing";
import { channel, type FromAudience, type ToAudience } from "./channel";
import { linkIn, preload, shyPointer, Surface } from "./surface";
import "@/ui/tokens.css";
import "./present.css";

const line = channel();
const say = (message: FromAudience) => line.postMessage(message);
let surface: Surface | null = null;
let begun: Promise<void> = Promise.resolve();
line.onmessage = ({ data }: MessageEvent<ToAudience>) => {
  if (data.type === "next") void preload(data.html);
  else if (data.type === "reel") surface?.toggle(data.reel);
  else if (data.type === "frame") void begun.then(() => surface?.show(data.frame));
  else {
    begun = prepare(data.styles).then(() => {
      surface?.destroy();
      surface = new Surface(data.size);
      document.body.append(surface.element);
      if (data.frame) void surface.show(data.frame);
    });
  }
};
document.body.className = "audience";
shyPointer(document.body);
window.addEventListener("keydown", (event) => {
  // Closing the window is of Windows.
  if (event.altKey) return;
  event.preventDefault();
  const { key, repeat, ctrlKey, altKey, metaKey } = event;
  say({ type: "key", press: { key, repeat, ctrlKey, altKey, metaKey } });
});
window.addEventListener("click", (event) => {
  const to = linkIn(event);
  if (!to && surface?.press(event)) return;
  say(to ? { type: "link", to } : { type: "step", by: 1 });
});
window.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  say({ type: "step", by: -1 });
});
window.addEventListener("wheel", (event) => { if (event.ctrlKey) event.preventDefault(); }, { passive: false });
say({ type: "hello" });
