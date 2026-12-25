import { mergeConfig } from "vite";
import base from "./vite.config.ts";

export default mergeConfig(base, { test: { environment: "node", dir: "tests/unit" } });
