import { useSearchParams } from "react-router-dom";
import type { UiStateMode } from "./components/States";

const VALID_STATES: ReadonlySet<string> = new Set([
  "populated",
  "loading",
  "empty",
  "validation",
  "error",
  "guard",
]);

/** Syncs the 6 mandatory UI states with `?state=` query param for deterministic previews. */
export function useUiStateMode(defaultMode: UiStateMode = "populated") {
  const [params, setParams] = useSearchParams();
  const raw = params.get("state");
  const mode: UiStateMode =
    raw && VALID_STATES.has(raw) ? (raw as UiStateMode) : defaultMode;

  const setMode = (next: UiStateMode) => {
    const nextParams = new URLSearchParams(params);
    if (next === "populated") {
      nextParams.delete("state");
    } else {
      nextParams.set("state", next);
    }
    setParams(nextParams, { replace: true });
  };

  return [mode, setMode] as const;
}
