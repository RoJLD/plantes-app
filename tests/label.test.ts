import { describe, expect, it } from "vitest";
import jsQRModule from "jsqr";
import qrcode from "qrcode-generator";

// jsQR ships CommonJS with an ES default in its types: called through its runtime shape.
const jsQR = jsQRModule as unknown as (data: Uint8ClampedArray, width: number, height: number) => { data: string } | null;
import { labelSvg, labelUrl, qrPath } from "../src/api/label.ts";
import { labelOriginFrom } from "../src/node/server.ts";
import type { PlantView } from "../src/store/store.ts";
import { scannedPlantId } from "../web/logic.js";
import { ALICE, BOB, FERN, testApp } from "./helpers.ts";

describe("the pot label", () => {
  it("links to the plant's card at the origin given", () => {
    expect(labelUrl("https://plantes.example.ts.net", "abc-123")).toBe("https://plantes.example.ts.net/p/abc-123");
    expect(labelUrl("http://127.0.0.1:8800/", "a b")).toBe("http://127.0.0.1:8800/p/a%20b");
  });

  it("draws the same modules as the QR library, inside a quiet zone of 4", () => {
    const text = "https://plantes.example.ts.net/p/abc-123";
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let dark = 0;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) dark++;
    const { size, d } = qrPath(text);
    expect(size).toBe(n + 8);
    expect(d.match(/M/g)).toHaveLength(dark);
    expect(d.startsWith("M4 4h1v1h-1z")).toBe(true); // the top-left finder pattern's corner
  });

  it("decodes back to its link with an independent reader (jsQR)", () => {
    const url = "https://plantes.example.ts.net/p/22782765-f0fb-445f-92c8-001d80398efd";
    const { size, d } = qrPath(url);
    const scale = 6;
    const w = size * scale;
    const px = new Uint8ClampedArray(w * w * 4).fill(255); // white, opaque
    for (const m of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
      const x0 = Number(m[1]) * scale, y0 = Number(m[2]) * scale;
      for (let y = y0; y < y0 + scale; y++) for (let x = x0; x < x0 + scale; x++) px.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
    }
    expect(jsQR(px, w, w)?.data).toBe(url);
  });

  it("is an SVG with the name and the room, escaped", () => {
    const svg = labelSvg("https://x.example/p/1", "Gé<rard>", "Salon & co");
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(svg).toContain("Gé&lt;rard&gt;");
    expect(svg).toContain("Salon &amp; co");
    expect(svg).not.toContain("<rard>");
  });

  it("is served for the household's plants only, linking to the configured origin", async () => {
    const { json, call } = await testApp();
    const id = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body.id;
    const res = await call("GET", `/api/plants/${id}/label.svg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/svg+xml");
    expect(await res.text()).toContain("Fougère");
    expect((await json("GET", `/api/plants/${id}/label`)).body).toEqual({ url: `http://localhost/p/${id}` });
    expect((await call("GET", `/api/plants/${id}/label.svg`, BOB)).status).toBe(404);
  });
});

describe("the label's link and origin", () => {
  it("opens the plant named by /p/<id>, and nothing else", () => {
    expect(scannedPlantId("/p/abc-123")).toBe("abc-123");
    expect(scannedPlantId("/p/abc-123/")).toBe("abc-123");
    expect(scannedPlantId("/p/a%20b")).toBe("a b");
    expect(scannedPlantId("/")).toBeNull();
    expect(scannedPlantId("/p/")).toBeNull();
    expect(scannedPlantId("/p/a/b")).toBeNull();
    expect(scannedPlantId("/p/%E0%A4%A")).toBeNull();
  });

  it("takes PLANTES_PUBLIC_ORIGIN as an origin, or none", () => {
    expect(labelOriginFrom({})).toBeUndefined();
    expect(labelOriginFrom({ PLANTES_PUBLIC_ORIGIN: "https://plantes.example.ts.net" })).toBe("https://plantes.example.ts.net");
    expect(() => labelOriginFrom({ PLANTES_PUBLIC_ORIGIN: "plantes.example" })).toThrow(/must be an origin/);
  });
});
