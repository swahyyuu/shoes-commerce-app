import { describe, expect, it } from "vitest";
import { encodeQrMatrix, qrMatrixToSvgPath } from "../../../src/admin-dev/components/qrCodeSvg";

describe("local CSP-safe QR SVG encoder (v1.3.0 #2)", () => {
  it("encodes otpauth:// TOTP URIs into a valid square ISO 18004 matrix with finder & timing patterns", () => {
    const uri =
      "otpauth://totp/Alpha%20Universal%20Sneakers:manager2%40aus.local?secret=JBSWY3DPEHPK3PXP&issuer=Alpha%20Universal%20Sneakers&algorithm=SHA1&digits=6&period=30";
    const matrix = encodeQrMatrix(uri);
    const n = matrix.length;
    expect(n).toBeGreaterThanOrEqual(41);
    expect(n % 4).toBe(1); // ISO 18004 size = 21 + 4*(v-1)
    expect(matrix.every((row) => row.length === n)).toBe(true);

    // Top-left, top-right, bottom-left 7x7 finder outer corners & centers are dark
    for (const [r, c] of [
      [0, 0],
      [3, 3],
      [0, n - 1],
      [3, n - 4],
      [n - 1, 0],
      [n - 4, 3],
    ]) {
      expect(matrix[r!]![c!]).toBe(true);
    }

    // Dark module at (n - 8, 8)
    expect(matrix[n - 8]![8]).toBe(true);

    const svg = qrMatrixToSvgPath(matrix, 3);
    expect(svg.viewBoxSize).toBe(n + 6);
    expect(svg.path.startsWith("M")).toBe(true);
    expect(svg.path.length).toBeGreaterThan(500);
  });

  it("throws cleanly on payloads exceeding version 10 capacity", () => {
    expect(() => encodeQrMatrix("x".repeat(300))).toThrow(/exceeds max supported length/i);
  });
});
