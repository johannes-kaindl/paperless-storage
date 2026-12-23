// Update-Zusage: Wer 0.8.0 (oder davor) eingerichtet hat, ist nach dem Update ohne Neueingabe verbunden, und die
// CLI-Befehle finden das Token auf demselben Weg. Feld `apiToken` und Schlüsselbund-Id stehen hier bewusst als
// Literale: eine Umbenennung im Kit soll diesen Test rot machen, nicht mitziehen.
import { afterEach, describe, expect, it } from "vitest";
import { requestUrl, runCli } from "./vendor/kit/obsidian-mock";
import PaperlessStoragePlugin from "../src/obsidian/main";

const SECRET_ID = "paperless-storage-api-token";

async function start(stored: Record<string, unknown>, keychain: Record<string, string> = {}) {
  const secrets = new Map(Object.entries(keychain));
  const app = {
    workspace: { onLayoutReady: () => undefined, rootSplit: { doc: {} }, on: () => ({}) },
    vault: { configDir: ".obsidian", getFiles: () => [], getFolderByPath: () => null, getAllFolders: () => [], on: () => ({}) },
    secretStorage: { getSecret: (id: string) => secrets.get(id) ?? null, setSecret: (id: string, v: string) => void secrets.set(id, v), listSecrets: () => [...secrets.keys()] },
    embedRegistry: { registerExtension: () => undefined, unregisterExtension: () => undefined },
  };
  const plugin = new PaperlessStoragePlugin(app as never, { id: "paperless-storage", name: "Paperless Storage", version: "0.0.0" } as never);
  const data = { value: stored };
  plugin.loadData = () => Promise.resolve(data.value);
  plugin.saveData = (d: unknown) => { data.value = d as Record<string, unknown>; return Promise.resolve(); };
  await plugin.onload();
  return { plugin, secrets, data };
}

/** Fährt `search` am CLI und gibt die Antwort samt Authorization-Kopf der abgesetzten Anfrage zurück. */
async function search(plugin: unknown) {
  requestUrl.mockClear();
  requestUrl.mockResolvedValueOnce({ status: 200, headers: {}, text: '{"count":0,"results":[]}', json: {}, arrayBuffer: new ArrayBuffer(0) });
  const answer = JSON.parse(await runCli(plugin, "paperless-storage:search", { query: "miete", format: "json" })) as { ok: boolean };
  const sent = requestUrl.mock.calls[0]?.[0] as { headers: Record<string, string> } | undefined;
  return { ok: answer.ok, authorization: sent?.headers["Authorization"] };
}

const stored080 = (apiToken: string) => ({
  serverUrl: "https://paperless.example.org",
  apiToken,
  cacheFolder: "_paperless-storage/",
  hideCacheFolder: true,
  fileVersion: "archive",
  embedHeight: null,
});

afterEach(() => void requestUrl.mockReset());

describe("Token-Übernahme beim Update", () => {
  it("Stand 0.8.0 (data.json ohne Token, Wert im Schlüsselbund): die CLI-Suche sendet ihn", async () => {
    const { plugin, secrets, data } = await start(stored080(""), { [SECRET_ID]: "platzhalter-bund" });
    expect(plugin.controller.settings.apiToken).toBe("platzhalter-bund");
    expect(await search(plugin)).toEqual({ ok: true, authorization: "Token platzhalter-bund" });
    expect(secrets.get(SECRET_ID)).toBe("platzhalter-bund");
    expect(data.value["apiToken"]).toBe("");
  });

  it("alte data.json mit Klartext-Token: wandert unter die Kennung dieses Vaults, die CLI-Suche sendet ihn", async () => {
    const { plugin, secrets, data } = await start(stored080("platzhalter-alt"));
    expect(await search(plugin)).toEqual({ ok: true, authorization: "Token platzhalter-alt" });
    const id = plugin.controller.tokenSecretId();
    expect(id).not.toBe(SECRET_ID);
    expect(secrets.get(id)).toBe("platzhalter-alt");
    expect(data.value["apiToken"]).toBe("");
  });
});
