// vendored from obsidian-kit@0.168.0, src/apps/paperless-storage/obsidian/render-core.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Ein Renderkern, den Embed und (spaeter) FileView als duenne Adapter benutzen —
// Muster „Adapter um einen Kern" aus 3d-codeblocks. Fehlerbehandlung, Ladezustand und
// Cache-Logik liegen dadurch an genau einer Stelle.

import { Component, Notice, TFile, type App } from "obsidian";
import { embedPdfFile } from "../../../kit-obsidian/file-embed";
import { buildStatus, paintStatus, type StatusPhase } from "../../../kit-obsidian/status-indicator";
import { parseStub, StubParseError } from "../core/stub";
import { cachePath, needsRefresh } from "../core/cache-policy";
import { documentFileRequest, documentMetaRequest, parseDocumentMeta } from "../../../kit/paperless-api";
import type { PaperlessDocumentMeta } from "../../../kit/paperless-api";
import { PaperlessHttpError, PaperlessTokenError } from "../../../kit/paperless-api";
import { isConfigured, PLUGIN_ID, resolveCacheFolder, type PaperlessSettings, paperlessConfig } from "../core/settings";
import { openPluginSettings } from "../../../kit-obsidian/plugin-settings";
import { t } from "../../../kit/i18n";
import { runExclusive } from "../../../kit/run-exclusive";
import type { Transport } from "./http";
import type { ManagedCacheFolder } from "../../../kit-obsidian/managed-cache-folder";
import { PaperlessInsecureError } from "../../../kit/paperless-api";

export interface RenderDeps {
  app: App;
  transport: Transport;
  cache: ManagedCacheFolder;
  settings: () => PaperlessSettings;
}

/**
 * Erzwingt die konfigurierte Embed-Hoehe auf `containerEl` gegen Obsidians eigenen
 * PDF-Viewer, der sie nachtraeglich ueberschreibt. NUR fuer echte Embeds gedacht (Setting
 * "Height in pixels for EMBEDDED documents") — deshalb ruft dies ausschliesslich embed.ts
 * auf, NICHT renderStub() selbst, sonst wirkt die Einstellung faelschlich auch auf die
 * ganze FileView-Pane (file-view.ts uebergibt contentEl der GANZEN Pane als containerEl).
 *
 * Dynamische Zuweisung aus einer Variablen — vom obsidianmd-Lint ausdruecklich erlaubt
 * (nur STATISCHE style-Literale sind verboten, PROF-OBS-13).
 *
 * Gemessen (2026-08-06, Abnahme Phase 2): Obsidians eigener PDF-Viewer setzt NACH dem
 * Laden seine eigene, inhaltsabhaengige Hoehe auf genau dieses Element — und zwar in
 * ZWEI Schueben (erste, grobe Layout-Passe nach ~300-600ms, zweite nach vollstaendiger
 * Seitenberechnung ~1s spaeter). Ein einmalig abgemeldeter MutationObserver faengt nur
 * die erste ab und laesst die zweite durch. Der Observer bleibt deshalb fuer die ganze
 * Lebensdauer des Embeds aktiv (Abmeldung erst beim Unload ueber parent.register) und
 * korrigiert jede Abweichung — das eigene Zuruecksetzen loest zwar selbst wieder eine
 * Mutation aus, die dann aber bereits targetHeight sieht und nichts mehr tut, also keine
 * Endlosschleife. `!important` waere die naheliegende Alternative, ist aber durch
 * PROF-OBS-13 verboten.
 */
export function applyEmbedHeight(containerEl: HTMLElement, settings: PaperlessSettings, parent: Component): void {
  if (settings.embedHeight === null) return;
  const targetHeight = `${settings.embedHeight}px`;
  containerEl.style.height = targetHeight;
  const observer = new MutationObserver(() => {
    if (containerEl.style.height !== targetHeight) {
      containerEl.style.height = targetHeight;
    }
  });
  observer.observe(containerEl, { attributes: true, attributeFilter: ["style"] });
  parent.register(() => observer.disconnect());
}

/** Der Server oder der Anfragebau lehnt den Token ab: 401/403, oder der Client weist ihn vor dem Senden zurück (`PaperlessTokenError`: Zeichen, die in keinem Header stehen können). */
export function isAuthFailure(e: unknown): boolean {
  if (e instanceof PaperlessHttpError) return e.status === 401 || e.status === 403;
  return e instanceof PaperlessTokenError;
}

/** Zeigt das Dokument des Stubs in `containerEl`. Wirft nie — Fehler werden gerendert. */
export async function renderStub(
  deps: RenderDeps,
  stubFile: TFile,
  containerEl: HTMLElement,
  parent: Component,
): Promise<void> {
  containerEl.empty();
  const settings = deps.settings();

  const retry: MessageAction = { label: t("retry"), run: () => { void renderStub(deps, stubFile, containerEl, parent); } };
  const openSettings: MessageAction = { label: t("openSettings"), run: () => { if (!openPluginSettings(deps.app, PLUGIN_ID)) new Notice(t("notice.openSettingsManually")); } };

  if (!isConfigured(settings)) {
    message(containerEl, t("notConfigured"), "warning", [openSettings]);
    return;
  }

  let stub;
  try {
    stub = parseStub(await deps.app.vault.cachedRead(stubFile));
  } catch (e) {
    message(containerEl, t("brokenStub", e instanceof StubParseError ? e.message : String(e)), "error");
    return;
  }

  const loading = message(containerEl, t("loading"), "checking");
  const cfg = paperlessConfig(settings);
  const path = cachePath(resolveCacheFolder(settings), stub.id, settings.fileVersion);

  // Je Cache-Datei hintereinander: Embed und FileView rendern dasselbe Dokument oft gleichzeitig. Ohne
  // Reihung sahen beide den veralteten Cache und luden beide herunter; der zweite Lauf sieht jetzt
  // schon die frisch geschriebene Pruefsumme und zeigt aus dem Cache.
  await runExclusive(path, async () => {
    // Metadaten sind optional: ohne sie gilt der Cache. Offline lesbar zu bleiben ist
    // wichtiger als aktuell zu sein.
    let meta: PaperlessDocumentMeta | null = null;
    let authFailed = false;
    let missing = false;
    let insecure = false;
    try {
      meta = parseDocumentMeta(await deps.transport.text(documentMetaRequest(cfg, stub.id)));
    } catch (e) {
      if (e instanceof PaperlessInsecureError) insecure = true;
      if (isAuthFailure(e)) authFailed = true;
      if (e instanceof PaperlessHttpError && e.status === 404) missing = true;
    }

    const hasCache = deps.cache.has(path);
    // Die Pruefsumme, mit der der Cache geladen wurde, steht im Sidecar (nicht im Stub, den der Nutzer
    // synchronisiert). Ein aelterer Stub-Eintrag bleibt als Rueckfall gueltig.
    const knownChecksum = hasCache ? ((await deps.cache.readChecksum(path)) ?? stub.checksum) : undefined;

    if (insecure && !hasCache) {
      show(loading, t("insecureHttp"), "error", [openSettings, retry]);
      return;
    }
    if (authFailed && !hasCache) {
      show(loading, t("invalidToken"), "error", [openSettings, retry]);
      return;
    }
    if (missing && !hasCache) {
      show(loading, t("notFound", String(stub.id)), "error");
      return;
    }

    // Metadaten sind aus irgendeinem Grund nicht zu bekommen, aber ein Cache existiert:
    // Ursache dem Nutzer sichtbar lassen, statt die Notiz kommentarlos aus dem Cache zu
    // fuellen — sonst bleibt ein abgelehnter Token oder eine tote Verbindung unbemerkt.
    let cacheNotice: { text: string; settings: boolean } | null =
      meta === null && hasCache ? (insecure ? { text: t("insecureHttp"), settings: true } : authFailed ? { text: t("invalidToken"), settings: true } : { text: t("offline"), settings: false }) : null;

    // Ein Cache ohne bekannte Pruefsumme (aus einer Version vor dem Sidecar) wird einmal neu geladen,
    // sobald der Server erreichbar ist: sonst bliebe er fuer immer ungeprueft, weil nie jemand die
    // Pruefsumme festgehalten hat. Offline (meta === null) gilt der Cache weiter.
    const baselineMissing = hasCache && meta !== null && meta.checksum !== "" && knownChecksum === undefined;
    if (baselineMissing || needsRefresh({ ...stub, checksum: knownChecksum }, meta, hasCache)) {
      let bytes: ArrayBuffer | null = null;
      try {
        bytes = await deps.transport.binary(
          documentFileRequest(cfg, stub.id, settings.fileVersion),
        );
      } catch (e) {
        // Ein abgelehnter Token ist kein Netzproblem: eigene Meldung mit Einstellungs-Knopf, nie „offline“.
        const auth = isAuthFailure(e);
        if (!deps.cache.has(path)) {
          if (auth) show(loading, t("invalidToken"), "error", [openSettings, retry]);
          else show(loading, t("noCacheOffline"), "error", [retry]);
          return;
        }
        cacheNotice = auth ? { text: t("invalidToken"), settings: true } : { text: t("offline"), settings: false };
      }
      if (bytes) {
        // Schreibfehler (volle Platte, schreibgeschuetzter Vault) sind KEIN Netzproblem —
        // sonst meldet das Plugin „offline", waehrend der Server einwandfrei antwortet
        // (Spec §5). Die Bytes sind da, nur das Ablegen scheiterte; angezeigt wird deshalb die
        // Meldung "Downloaded, but could not be cached", nicht das PDF.
        try {
          await deps.cache.store(path, bytes);
        } catch (e) {
          show(loading, t("cacheWriteFailed", String(e)), "error", [retry]);
          return;
        }
        cacheNotice = null;
        // Die Pruefsumme festhalten, mit der diese Bytes geladen wurden; ohne sie vergleicht
        // needsRefresh nie echte Werte. Die Datei ist zugleich der Nachweis, dass das Plugin das PDF
        // angelegt hat (`PaperlessCache`), deshalb auch ohne bekannte Pruefsumme. Best effort: ein
        // Schreibfehler kostet nur die naechste Pruefung, nicht die Anzeige.
        try {
          await deps.cache.writeChecksum(path, meta?.checksum ?? "");
        } catch {
          // Sidecar nicht schreibbar: das PDF ist da, der naechste Aufruf laedt dann erneut.
        }
      }
    }

    const cached = deps.cache.file(path);
    if (!cached) {
      show(loading, t("noCacheOffline"), "error", [retry]);
      return;
    }

    // Der Hinweis bleibt stehen (nicht loading.remove()), sonst verschwindet er im selben
    // Zug, in dem er gesetzt wurde, und ist fuer den Nutzer nie sichtbar.
    if (cacheNotice) {
      show(loading, cacheNotice.text, "warning", cacheNotice.settings ? [openSettings, retry] : [retry]);
    } else {
      loading.remove();
    }
    // Fehlt Obsidians PDF-Viewer (inoffizielle API), kostet das nur die Anzeige, nicht das Plugin.
    if (!embedPdfFile(deps.app, containerEl, cached, parent)) message(containerEl, t("viewerUnavailable"), "error");
  });
}

interface MessageAction {
  label: string;
  run: () => void;
}

/** Zeichnet (oder ersetzt) eine Meldung: Status-Indikator des Kits (UI-STANDARD § 8: Symbol, Farbe, Klasse, `aria-label`) mit `aria-live` und optionalen Knoepfen. */
function show(el: HTMLElement, text: string, phase: StatusPhase, actions: MessageAction[] = []): HTMLElement {
  el.empty();
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  paintStatus(buildStatus(el, "paperless-storage-status"), phase, text);
  for (const action of actions) {
    el.createEl("button", { cls: "paperless-storage-message-action", text: action.label }).addEventListener("click", action.run);
  }
  return el;
}

function message(containerEl: HTMLElement, text: string, phase: StatusPhase = "error", actions: MessageAction[] = []): HTMLElement {
  return show(containerEl.createDiv({ cls: "paperless-storage-message" }), text, phase, actions);
}
