import { describe, expect, it } from "vitest";
import { formatDateWib, formatIdr } from "../utils/index.js";

describe("shared/utils/format", () => {
  it("formats integer IDR amounts with dot separators", () => {
    expect(formatIdr(0)).toBe("Rp 0");
    expect(formatIdr(2500)).toBe("Rp 2.500");
    expect(formatIdr(438000)).toBe("Rp 438.000");
    expect(formatIdr(2599000)).toBe("Rp 2.599.000");
    expect(formatIdr(-50000)).toBe("-Rp 50.000");
  });

  it("rejects non-integer IDR amounts", () => {
    expect(() => formatIdr(1500.5)).toThrow(RangeError);
    expect(() => formatIdr(Number.NaN)).toThrow(RangeError);
  });

  it("formats dates strictly as DD Mon YYYY / DD Mon YYYY, HH:MM WIB", () => {
    expect(formatDateWib("2026-12-20T11:23:00.000Z")).toBe("20 Dec 2026");
    expect(formatDateWib("2026-12-20T11:23:00.000Z", true)).toBe(
      "20 Dec 2026, 18:23 WIB"
    );
    // September must always be 3-letter 'Sep', never 'Sept'
    expect(formatDateWib("2026-09-05T03:00:00.000Z")).toBe("05 Sep 2026");
  });

  it("rolls UTC timestamps past 17:00 UTC into the next WIB calendar day", () => {
    expect(formatDateWib("2026-12-20T17:30:00.000Z")).toBe("21 Dec 2026");
    expect(formatDateWib("2026-12-20T17:30:00.000Z", true)).toBe(
      "21 Dec 2026, 00:30 WIB"
    );
  });

  it("rejects invalid dates", () => {
    expect(() => formatDateWib("not-a-date")).toThrow(RangeError);
  });
});
