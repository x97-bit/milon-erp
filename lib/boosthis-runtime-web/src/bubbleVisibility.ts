/** DOM-free visibility policy shared by collection startup and optional UI. */
import { isBoosthisDisabled, readFlagValue } from "./runtimeFlags";

const TRUE_VALUES = new Set(["1", "true", "yes", "on"]);
const FALSE_VALUES = new Set(["0", "false", "no", "off"]);

type BubbleFlag =
  | "BOOSTHIS_BUBBLE"
  | "BOOSTHIS_NO_BUBBLE"
  | "BOOSTHIS_FORCE_BUBBLE";

/** Read exactly the named bubble flag through the shared flag reader — env
 *  var (Node/SSR), then `globalThis.NAME`, then `globalThis.__NAME__`. A page
 *  cannot set an environment variable, so the global spellings are the only
 *  ones a real browser install can use. */
function readBubbleFlag(name: BubbleFlag): string | boolean | undefined {
  return readFlagValue(name);
}

function parseBubbleDirective(raw: string | boolean | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === "boolean") return raw;
  const value = raw.trim().toLowerCase();
  if (TRUE_VALUES.has(value)) return true;
  if (FALSE_VALUES.has(value)) return false;
  return undefined;
}

function isTruthyAlias(raw: string | boolean | undefined): boolean {
  if (typeof raw === "boolean") return raw;
  return typeof raw === "string" && TRUE_VALUES.has(raw.trim().toLowerCase());
}

/** Resolve whether the bubble should render right now. */
export function resolveBubbleVisibility(option?: boolean): boolean {
  // The absolute stop has its own fail-closed guard.
  try {
    if (isBoosthisDisabled()) return false;
  } catch {
    return false;
  }

  // Ordinary read failures are fail-open: they cannot silently hide the badge.
  try {
    const directive = parseBubbleDirective(readBubbleFlag("BOOSTHIS_BUBBLE"));
    if (directive !== undefined) return directive;
    if (isTruthyAlias(readBubbleFlag("BOOSTHIS_NO_BUBBLE"))) return false;
    if (isTruthyAlias(readBubbleFlag("BOOSTHIS_FORCE_BUBBLE"))) return true;
    if (option !== undefined) return option;
  } catch {
    return true;
  }
  // Default TRUE — visible on live/published sites too. An install that shows
  // nothing in production reads as broken; hiding is an explicit opt-out.
  return true;
}

