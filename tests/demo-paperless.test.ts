// @vitest-environment node
// Der Demo-Server traegt README-Bilder (`shots.ts`) und GUI-Smoke. Die Zusaetze fuer die Store-Aufnahmen
// duerfen ohne Optionen nichts aendern: die Werte unten sind am Server vor der Erweiterung gemessen (111c7ff).
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { DEMO_TOKEN, startDemoServer, type DemoOptionen, type DemoServer } from "../scripts/demo-paperless";

const BISHER: [string, number, string, string][] = [
  ["/api/documents/", 200, "application/json", "820afdffced818a1"],
  ["/api/documents/?query=2026", 200, "application/json", "730cc475369d8576"],
  ["/api/documents/?query=agreement", 200, "application/json", "691fd149a0fc86e2"],
  ["/api/tags/?id__in=1,2&page_size=2", 200, "application/json", "ddd31a1d431db1ec"],
  ["/api/correspondents/?id__in=1", 200, "application/json", "d8fe31ed1700948a"],
  ["/api/document_types/?id__in=1", 200, "application/json", "236a972f0f6b6a2c"],
  ["/api/documents/999/", 404, "application/json", "cacf8a32e69eabea"],
  ["/api/documents/101/", 200, "application/json", "9f6bd472107c10ec"],
  ["/api/documents/101/preview/", 200, "application/pdf", "e659f39f7ec7c6b0"],
  ["/api/documents/101/download/?original=true", 200, "application/pdf", "e659f39f7ec7c6b0"],
  ["/api/documents/102/", 200, "application/json", "ac52215d868045f8"],
  ["/api/documents/102/preview/", 200, "application/pdf", "ec430b640f237758"],
  ["/api/documents/102/download/?original=true", 200, "application/pdf", "ec430b640f237758"],
  ["/api/documents/103/", 200, "application/json", "9c0d898f8fab3abc"],
  ["/api/documents/103/preview/", 200, "application/pdf", "192e87af10709d64"],
  ["/api/documents/103/download/?original=true", 200, "application/pdf", "192e87af10709d64"],
  ["/api/documents/104/", 200, "application/json", "bccf1aabf097a15b"],
  ["/api/documents/104/preview/", 200, "application/pdf", "ea3ba93f1b263718"],
  ["/api/documents/104/download/?original=true", 200, "application/pdf", "ea3ba93f1b263718"],
  ["/api/documents/105/", 200, "application/json", "d4afa77fee036d9d"],
  ["/api/documents/105/preview/", 200, "application/pdf", "72e5585ebbeef47e"],
  ["/api/documents/105/download/?original=true", 200, "application/pdf", "72e5585ebbeef47e"],
  ["/api/documents/106/", 200, "application/json", "43c3b27cf6e47cc5"],
  ["/api/documents/106/preview/", 200, "application/pdf", "22199cabea655b52"],
  ["/api/documents/106/download/?original=true", 200, "application/pdf", "22199cabea655b52"],
];

let server: DemoServer | null = null;
afterEach(async () => { await server?.close(); server = null; });

async function hole(pfad: string, optionen?: DemoOptionen): Promise<Response> {
  server ??= await startDemoServer(0, DEMO_TOKEN, optionen);
  return fetch(server.url + pfad, { headers: { Authorization: `Token ${DEMO_TOKEN}` } });
}

describe("Demo-Server", () => {
  it("antwortet ohne Optionen wie vor der Erweiterung", async () => {
    const jetzt: [string, number, string, string][] = [];
    for (const [pfad] of BISHER) {
      const r = await hole(pfad);
      const hash = createHash("sha256").update(Buffer.from(await r.arrayBuffer())).digest("hex").slice(0, 16);
      jetzt.push([pfad, r.status, r.headers.get("content-type") ?? "", hash]);
    }
    expect(jetzt).toEqual(BISHER);
  });

  it("nimmt Katalog und gesetzte Seite der Store-Aufnahmen", async () => {
    const optionen: DemoOptionen = {
      katalog: {
        documents: [{ id: 7, title: "Bike", blatt: [{ y: 22, groesse: 17, fett: true, zellen: [{ x: 24, text: "Bike invoice" }] }, { y: 46, linie: [24, 180] }, { y: 62, groesse: 14, zellen: [{ x: 24, text: "Total" }, { x: 111, text: "EUR 64.50" }] }], created: "2026-05-05", tags: [3], correspondent: 4, documentType: 5 }],
        tags: { 3: "bike" }, correspondents: { 4: "Bike shop" }, documentTypes: { 5: "Invoice" },
      },
      satz: { breite: 595, hoehe: 420 },
    };
    expect(await (await hole("/api/documents/7/", optionen)).json()).toMatchObject({ content: "Bike invoice\nTotal EUR 64.50", created: "2026-05-05", tags: [3], correspondent: 4, document_type: 5 });
    expect(await (await hole("/api/tags/?id__in=3")).json()).toMatchObject({ results: [{ id: 3, name: "bike" }] });
    const pdf = await (await hole("/api/documents/7/preview/")).text();
    expect(pdf).toContain("/MediaBox [0 0 595 420]");
    expect(pdf).toContain("/BaseFont /Helvetica-Bold");
    expect(pdf).toContain("BT /F2 17 Tf 24 398 Td (Bike invoice) Tj ET");
    expect(pdf).toContain("0.8 w 24 374 m 180 374 l S");
    expect(pdf).toContain("BT /F1 14 Tf 111 358 Td (EUR 64.50) Tj ET");
  });

  it("haelt die Datei zurueck, bis der Aufrufer sie freigibt", async () => {
    let frei = (): void => {};
    const tor = new Promise<void>((r) => { frei = r; });
    let da = false;
    const antwort = hole("/api/documents/101/preview/", { vorDatei: () => tor }).then((r) => { da = true; return r; });
    await new Promise((r) => setTimeout(r, 200));
    expect(da).toBe(false);
    frei();
    expect((await antwort).status).toBe(200);
  });
});
