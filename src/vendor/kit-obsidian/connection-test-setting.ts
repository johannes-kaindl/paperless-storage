// vendored from obsidian-kit@0.149.0, src/obsidian/connection-test-setting.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// obsidian-kit/src/obsidian/connection-test-setting.ts
//
// „Verbindung testen“ (Welle 42, Einstellungs-Angleichung K4): eine Zeile mit Knopf, darunter das Ergebnis als §8-Status-Indikator. Vorbilder: wikijs-maintainer und paperless-storage
// `obsidian/settings-tab.ts` (Knopf, Ergebnis nur als Notice), vault-rag MCP.
//
// Der Zustand lebt im Objekt, nicht in der Zeile: **einmal je Tab anlegen** (Feld der Klasse), nicht in `getSettingDefinitions()`. So überleben Ergebnis und laufender Test ein `update()`, und der
// Aufrufer kann das Ergebnis für seine Übersicht lesen (`result()`, `onResult`). Ändern sich Adresse oder Zugang, ruft er `reset()`.
// Styles: `SETTING_STATUS_CSS` und `STATUS_INDICATOR_CSS`.
import type { Setting, SettingDefinitionRender } from "obsidian";
import { errorMessage } from "../kit/error-message";
import { fillText, kitTexts, settingStatusBlock } from "./setting-status";

export interface ConnectionTestResult {
  ok: boolean;
  /** Die Meldung unter der Zeile; ohne sie steht der Kit-Satz. */
  message?: string;
}

export interface ConnectionTestTexts {
  name: string;
  desc: string;
  button: string;
  testing: string;
  ok: string;
  failed: string;
  /** `{message}`: ein geworfener Fehler. */
  failedWith: string;
}

export const CONNECTION_TEST_TEXTS_EN: ConnectionTestTexts = {
  name: "Test connection",
  desc: "Checks the settings above with one request.",
  button: "Test",
  testing: "Testing…",
  ok: "Connection works.",
  failed: "Connection failed.",
  failedWith: "Connection failed: {message}",
};

export const CONNECTION_TEST_TEXTS_DE: ConnectionTestTexts = {
  name: "Verbindung testen",
  desc: "Prüft die Einstellungen oben mit einer Anfrage.",
  button: "Testen",
  testing: "Wird geprüft…",
  ok: "Verbindung steht.",
  failed: "Verbindung fehlgeschlagen.",
  failedWith: "Verbindung fehlgeschlagen: {message}",
};

/** Die Texte von `lang` (Vorgabe Englisch), die angegebenen Felder ersetzt. */
export function resolveConnectionTestTexts(override?: Partial<ConnectionTestTexts> & { lang?: "en" | "de" }): ConnectionTestTexts {
  return kitTexts({ en: CONNECTION_TEST_TEXTS_EN, de: CONNECTION_TEST_TEXTS_DE }, override);
}

export interface ConnectionTestOptions {
  /** Der Test. Ein Wurf ist ein Fehlschlag mit der Meldung des Fehlers. */
  test: () => ConnectionTestResult | Promise<ConnectionTestResult>;
  /** Nach jedem abgeschlossenen Lauf, schon angezeigt. Die Zeile zeichnet sich selbst; `tab.update()` nur rufen, wenn sich außerhalb von ihr etwas ändert (Warnzeichen der Übersicht). */
  onResult?: (result: ConnectionTestResult) => void;
  name?: string;
  desc?: string;
  /** Zusätzliche Suchbegriffe. */
  aliases?: string[];
  lang?: "en" | "de";
  texts?: Partial<ConnectionTestTexts>;
}

export interface ConnectionTest {
  /** Die Zeile für `getSettingDefinitions()`. */
  definition(): SettingDefinitionRender;
  /** Das letzte Ergebnis, `null` vor dem ersten Lauf und nach `reset()`. */
  result(): ConnectionTestResult | null;
  running(): boolean;
  /** Startet den Test (wie der Knopf); während eines Laufs derselbe Lauf. */
  run(): Promise<ConnectionTestResult>;
  /** Vergisst das Ergebnis; ein laufender Test zählt nicht mehr. */
  reset(): void;
}

const SEARCH_WORDS = ["connection", "verbindung", "test", "ping"];

/** Der Verbindungstest eines Einstellungs-Tabs. */
export function createConnectionTest(o: ConnectionTestOptions): ConnectionTest {
  const texts = resolveConnectionTestTexts({ ...o.texts, lang: o.lang });
  const painters = new Set<() => void>();
  const repaint = (): void => { for (const paint of painters) paint(); };
  let last: ConnectionTestResult | null = null;
  let current: Promise<ConnectionTestResult> | null = null;
  let generation = 0;
  /** Der Lauf kam aus dem Knopf: Sperren und Neuzeichnen nehmen ihm den Fokus, er bekommt ihn zurück. */
  let wantFocus = false;
  const giveBack = (el: HTMLElement | undefined): void => {
    queueMicrotask(() => {
      const active = el?.ownerDocument?.activeElement;
      if (el !== undefined && (active == null || active === el.ownerDocument?.body)) el.focus?.();
    });
  };
  const buttons = new Set<HTMLElement>();

  const run = (): Promise<ConnectionTestResult> => {
    if (current !== null) return current;
    const mine = ++generation;
    const finish = (result: ConnectionTestResult): ConnectionTestResult => {
      if (mine !== generation) return result;
      current = null;
      last = result;
      repaint();
      if (wantFocus) for (const el of buttons) giveBack(el);
      try { o.onResult?.(result); } catch (e) { console.error(e); }
      wantFocus = false;
      return result;
    };
    const started = new Promise<ConnectionTestResult>((resolve) => { resolve(o.test()); })
      .then(finish, (e: unknown) => finish({ ok: false, message: fillText(texts.failedWith, { message: errorMessage(e) }) }));
    current = started;
    last = null;
    repaint();
    return started;
  };

  const name = o.name ?? texts.name;
  const desc = o.desc ?? texts.desc;
  const draw = (setting: Setting): (() => void) => {
    setting.setName(name).setDesc(desc);
    const status = settingStatusBlock(setting);
    let paintButton: () => void = () => {};
    let drop: () => void = () => {};
    setting.addButton((b) => {
      b.setButtonText(texts.button).onClick(() => { wantFocus = true; void run(); });
      const el = b.buttonEl as HTMLElement | undefined;
      if (el !== undefined) { buttons.add(el); drop = () => { buttons.delete(el); }; if (wantFocus) giveBack(el); }
      paintButton = () => { b.setDisabled(current !== null); };
    });
    const paint = (): void => {
      paintButton();
      if (current !== null) status([{ phase: "checking", text: texts.testing }]);
      else if (last === null) status([]);
      else status([{ phase: last.ok ? "ok" : "error", text: last.message ?? (last.ok ? texts.ok : texts.failed) }]);
    };
    painters.add(paint);
    paint();
    return () => { painters.delete(paint); drop(); };
  };

  return {
    definition: () => ({ name, desc, aliases: [...(o.aliases ?? []), ...SEARCH_WORDS], render: draw }),
    result: () => last,
    running: () => current !== null,
    run,
    reset: () => { generation++; current = null; last = null; repaint(); },
  };
}
