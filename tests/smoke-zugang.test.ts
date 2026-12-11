// Woher der GUI-Smoke Server und Token der echten Instanz nimmt. Kein Weg legt sie auf die Platte.
import { describe, expect, it } from "vitest";
import { zugangAusSchluesselbund, zugangAusUmgebung } from "../scripts/smoke-zugang";

/** Was `security find-generic-password -s <dienst>` druckt (gekürzt). */
const ATTRIBUTE = [
  'keychain: "/Users/x/Library/Keychains/login.keychain-db"',
  'class: "genp"',
  "attributes:",
  '    "acct"<blob>="https://paperless.example.org"',
  '    "svce"<blob>="dienst"',
].join("\n");

describe("zugangAusUmgebung", () => {
  it("ohne beide Variablen: kein Zugang, kein Fehler", () => {
    expect(zugangAusUmgebung({})).toBeNull();
  });

  it("mit beiden Variablen: Zugang aus der Umgebung", () => {
    expect(zugangAusUmgebung({ PAPERLESS_URL: "https://p.example", PAPERLESS_TOKEN: "abc" }))
      .toEqual({ serverUrl: "https://p.example", apiToken: "abc", quelle: "Umgebung" });
  });

  it("nur eine der beiden: Fehler, der das Token nicht nennt", () => {
    expect(() => zugangAusUmgebung({ PAPERLESS_TOKEN: "geheim-123" })).toThrowError(/PAPERLESS_URL/);
    expect(() => zugangAusUmgebung({ PAPERLESS_TOKEN: "geheim-123" })).not.toThrowError(/geheim-123/);
  });
});

describe("zugangAusSchluesselbund", () => {
  it("liest die Adresse aus dem Konto und das Token aus dem Passwort desselben Eintrags", () => {
    const aufrufe: string[][] = [];
    const security = (args: string[]): string => {
      aufrufe.push(args);
      return args.includes("-w") ? "tok-1\n" : ATTRIBUTE;
    };
    expect(zugangAusSchluesselbund("dienst", security))
      .toEqual({ serverUrl: "https://paperless.example.org", apiToken: "tok-1", quelle: "Schlüsselbund" });
    expect(aufrufe).toEqual([
      ["find-generic-password", "-s", "dienst"],
      ["find-generic-password", "-s", "dienst", "-w"],
    ]);
  });

  it("fehlt der Eintrag: Fehler mit dem Befehl zum Anlegen, ohne Wert auf der Befehlszeile", () => {
    const security = (): string => { throw new Error("The specified item could not be found in the keychain."); };
    expect(() => zugangAusSchluesselbund("dienst", security))
      .toThrowError(/security add-generic-password -U -s dienst -a <Server-URL> -w$/m);
  });

  it("ein Konto, das keine Adresse ist, wird nicht als Server benutzt", () => {
    const security = (args: string[]): string => (args.includes("-w") ? "tok\n" : '    "acct"<blob>="johannes"');
    expect(() => zugangAusSchluesselbund("dienst", security)).toThrowError(/http/);
  });
});
