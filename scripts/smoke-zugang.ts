// Woher der GUI-Smoke Server und Token der echten paperless-Instanz nimmt. Beide Wege halten das Token nur im
// Speicher: Der Treiber legt es nie in `data.json` oder in den Schlüsselbund der Test-Instanz (dort stand es nach
// dem Lauf vom 2026-12-04 im Klartext im Local Storage des Profils).
//
// Der Eintrag im macOS-Anmelde-Schlüsselbund trägt die Server-Adresse als Konto und das Token als Passwort.
// Grenze: Jedes Programm unter demselben Benutzer kann ihn weiter über `security` abfragen.

export const SCHLUESSELBUND_DIENST = "paperless-storage-smoke";

export interface Zugang {
  serverUrl: string;
  apiToken: string;
  quelle: "Umgebung" | "Schlüsselbund";
}

/** Ruft `security <args>` und liefert stdout; wirft bei Exit ungleich 0. */
export type Security = (args: string[]) => string;

/** `PAPERLESS_URL` und `PAPERLESS_TOKEN`: beide oder keine. */
export function zugangAusUmgebung(env: Record<string, string | undefined>): Zugang | null {
  const serverUrl = env.PAPERLESS_URL;
  const apiToken = env.PAPERLESS_TOKEN;
  if (!serverUrl && !apiToken) return null;
  if (!serverUrl || !apiToken) {
    throw new Error(`Nur eine der beiden Variablen ist gesetzt: ${serverUrl ? "PAPERLESS_TOKEN" : "PAPERLESS_URL"} fehlt.`);
  }
  return { serverUrl, apiToken, quelle: "Umgebung" };
}

export function zugangAusSchluesselbund(dienst: string, security: Security): Zugang {
  // `-w` ohne Wert am Ende: `security` fragt das Token verdeckt ab, es steht in keiner Shell-Historie.
  const anlegen = `security add-generic-password -U -s ${dienst} -a <Server-URL> -w`;
  let attribute: string;
  let apiToken: string;
  try {
    attribute = security(["find-generic-password", "-s", dienst]);
    apiToken = security(["find-generic-password", "-s", dienst, "-w"]).replace(/\r?\n$/, "");
  } catch {
    throw new Error(`Kein lesbarer Eintrag „${dienst}“ im Schlüsselbund. Anlegen (fragt das Token verdeckt ab):\n${anlegen}`);
  }
  const serverUrl = /"acct"<blob>="([^"]*)"/.exec(attribute)?.[1] ?? "";
  if (!/^https?:\/\//.test(serverUrl) || apiToken === "") {
    throw new Error(`Der Eintrag „${dienst}“ braucht als Konto die Server-Adresse (http…) und als Passwort das Token:\n${anlegen}`);
  }
  return { serverUrl, apiToken, quelle: "Schlüsselbund" };
}
