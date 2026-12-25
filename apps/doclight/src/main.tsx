import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import App from "@/App";
import { startApp } from "@/app/start";
import "@/index.css";

flushSync(() => createRoot(document.getElementById("root")!).render(<App />));
void startApp();
