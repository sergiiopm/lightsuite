import { afterEach, expect, it } from "vitest";
import { edition, product } from "@/lib/product";
import { windowTitle } from "@/hooks/workbook-session";

const final = product.get();
afterEach(() => product.set(final));

it("the final build has only its name", () => {
  expect(edition(final)).toBe("");
  expect(windowTitle(null)).toBe("Sheetlight");
});

it("the beta says so in the window", () => {
  product.set({ name: "Sheetlight Beta", version: "1.1.0-beta.1" });
  expect(edition(product.get())).toBe("Beta");
  expect(windowTitle(null)).toBe("Sheetlight Beta");
});
