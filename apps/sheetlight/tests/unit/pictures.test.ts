import { describe, expect, it } from "vitest";
import type { PictureSpec } from "@/engine/contract";
import { frameOf, imageIn, typeOf } from "@/pictures/look";

const picture = (rotation: number, size: PictureSpec["size"] = null) =>
  ({ rotation, size, crop: [0, 0, 0, 0], flip: [false, false] }) as unknown as PictureSpec;

describe("pictures of a workbook", () => {
  it("turns the frame as Excel keeps it", () => {
    // 80 x 53,3 px at 80, 173,3: what Excel 16 writes with 40, 90, 200 and 270 degrees.
    const lying = { x: 80, y: 220 / 1.3, w: 80, h: 53 };
    expect(frameOf(lying, picture(40))).toEqual(lying);
    expect(frameOf(lying, picture(200))).toEqual(lying);
    expect(frameOf({ x: 13, y: 160, w: 53, h: 80 }, picture(90))).toEqual({ x: -0.5, y: 173.5, w: 80, h: 53 });
    expect(frameOf({ x: 13, y: 160, w: 53, h: 80 }, picture(270))).toEqual({ x: -0.5, y: 173.5, w: 80, h: 53 });
  });

  it("leaves outside what is cut", () => {
    expect(imageIn([0, 0, 0, 0])).toEqual({ x: -0, y: -0, w: 1, h: 1 });
    expect(imageIn([0.5, 0, 0, 0.75])).toEqual({ x: -1, y: -0, w: 2, h: 4 });
  });

  it("knows a picture by its bytes", () => {
    const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
    expect(typeOf(bytes("\u0089PNG\r\n"))).toBe("image/png");
    expect(typeOf(bytes("RIFF1234WEBPVP8 "))).toBe("image/webp");
    expect(typeOf(bytes('<?xml version="1.0"?>\n<svg xmlns="x"/>'))).toBe("image/svg+xml");
    expect(typeOf(bytes("<?xml version=\"1.0\"?><html/>"))).toBeNull();
    // EMF
    expect(typeOf(Uint8Array.of(1, 0, 0, 0, 0x6c))).toBeNull();
  });
});
