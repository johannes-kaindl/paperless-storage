// vendored from obsidian-kit@0.172.0, src/obsidian/claim-extensions.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/**
 * Dateiendungen für eine eigene Ansicht anmelden. `registerExtensions` wirft, wenn die Endung schon vergeben ist (anderes
 * Plugin); ungefangen bricht das `onload` ab und nimmt alles danach mit. Je Endung ein eigener Versuch: eine vergebene
 * überspringt die übrigen nicht. Herkunft: json-editor und html-composer `app.ts`, three-d-codeblocks (`.shapes`).
 */
import type { Plugin } from "obsidian";

export interface ClaimedExtensions {
  claimed: string[];
  taken: string[];
}

/** Meldet `extensions` (ohne Punkt) für `viewType` an; `onTaken` je Endung, die nicht zu haben war (Text des Aufrufers). */
export function claimExtensions(
  plugin: Pick<Plugin, "registerExtensions">,
  extensions: readonly string[],
  viewType: string,
  onTaken?: (extension: string, error: unknown) => void,
): ClaimedExtensions {
  const result: ClaimedExtensions = { claimed: [], taken: [] };
  for (const extension of extensions) {
    try {
      plugin.registerExtensions([extension], viewType);
      result.claimed.push(extension);
    } catch (error) {
      result.taken.push(extension);
      onTaken?.(extension, error);
    }
  }
  return result;
}
