import { useEffect, useState } from "react";
import type { ThemePreference } from "@aus/shared/contracts/common";

const STORAGE_KEY = "aus-theme";

function resolveEffectiveTheme(pref: ThemePreference): "light" | "dark" {
  if (pref === "light" || pref === "dark") return pref;
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function getStoredThemePreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (raw === "light" || raw === "dark" || raw === "system") return raw;
  return "light";
}

export function applyThemePreference(pref: ThemePreference): void {
  const effective = resolveEffectiveTheme(pref);
  const root = document.documentElement;
  root.classList.add("theme-switching");
  root.setAttribute("data-theme", effective);
  root.style.colorScheme = effective;
  void root.offsetHeight;
  window.requestAnimationFrame(() => {
    root.classList.remove("theme-switching");
  });
  window.localStorage.setItem(STORAGE_KEY, pref);
}

export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(() =>
    getStoredThemePreference()
  );

  useEffect(() => {
    applyThemePreference(preference);
    if (preference !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyThemePreference("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [preference]);

  const cycleTheme = () => {
    setPreference((prev) =>
      prev === "light" ? "dark" : prev === "dark" ? "system" : "light"
    );
  };

  return {
    preference,
    effective: resolveEffectiveTheme(preference),
    setPreference,
    cycleTheme,
  };
}

/** Inline script string executed synchronously in <head> before first paint. */
export const THEME_BOOT_SCRIPT = `(function(){try{var p=localStorage.getItem('aus-theme')||'light';var d=p==='dark'||(p==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.setAttribute('data-theme',d?'dark':'light');document.documentElement.style.colorScheme=d?'dark':'light';}catch(e){}})();`;
