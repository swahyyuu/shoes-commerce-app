import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ChunkErrorBoundary,
  isChunkLoadError,
} from "../../../src/common/components/ChunkErrorBoundary";

describe("v1.13.0 Wave 4b — ChunkErrorBoundary [FR-add-E1]", () => {
  it("[FR-add-E1] detects dynamic import and chunk load errors accurately", () => {
    expect(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /assets/Foo.js"))).toBe(true);
    expect(isChunkLoadError(new Error("Loading chunk 42 failed."))).toBe(true);
    const chunkErr = new Error("Unable to preload CSS for /assets/Bar.css");
    chunkErr.name = "ChunkLoadError";
    expect(isChunkLoadError(chunkErr)).toBe(true);
    expect(isChunkLoadError(new Error("Random validation error"))).toBe(false);
  });

  it("[FR-add-E1] renders children normally when no error occurred", () => {
    const html = renderToStaticMarkup(
      createElement(
        ChunkErrorBoundary,
        {
          resetKey: "/catalog",
          children: createElement("div", { "data-testid": "ok" }, "Catalog Ready"),
        }
      )
    );
    expect(html).toContain("Catalog Ready");
    expect(html).not.toContain('role="alert"');
  });

  it("[FR-add-E1] derives error state and renders accessible alert fallback with Retry and Reload controls", () => {
    const error = new TypeError("Failed to fetch dynamically imported module: /assets/HomePage.js");
    const derived = ChunkErrorBoundary.getDerivedStateFromError(error);
    expect(derived.hasError).toBe(true);
    expect(derived.isChunkError).toBe(true);
    expect(derived.message).toBe(error.message);

    const instance = new ChunkErrorBoundary({
      resetKey: "/catalog",
      portalLabel: "Storefront",
      children: createElement("div", null, "Hidden"),
    });
    instance.state = derived;

    const html = renderToStaticMarkup(instance.render() as React.ReactElement);
    expect(html).toContain('role="alert"');
    expect(html).toContain("data-testid=\"chunk-error-fallback\"");
    expect(html).toMatch(/Unable to load page|Page failed to load/i);
    expect(html).toContain("data-testid=\"chunk-error-retry\"");
    expect(html).toContain("data-testid=\"chunk-error-reload\"");
    expect(html).not.toContain("transition-all");
    expect(html).not.toContain("transition-transform");
  });

  it("[FR-add-E1] resets error state automatically when resetKey changes", () => {
    const instance = new ChunkErrorBoundary({
      resetKey: "/catalog",
      children: createElement("div", null, "Recovered"),
    });
    instance.state = {
      hasError: true,
      isChunkError: true,
      message: "Loading chunk 7 failed.",
      lastResetKey: "/home",
    };

    const nextState = ChunkErrorBoundary.getDerivedStateFromProps(
      { resetKey: "/catalog", children: null },
      instance.state
    );
    expect(nextState).toEqual({
      hasError: false,
      isChunkError: false,
      message: "",
      lastResetKey: "/catalog",
    });

    const unchanged = ChunkErrorBoundary.getDerivedStateFromProps(
      { resetKey: "/home", children: null },
      instance.state
    );
    expect(unchanged).toBeNull();
  });
});
