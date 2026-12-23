import { useMemo } from "react";
import { encodeQrMatrix, qrMatrixToSvgPath } from "./qrCodeSvg";

/**
 * Pure local inline SVG QR renderer for Google Authenticator otpauth:// URIs.
 * Always keeps a high-contrast white quiet zone so it scans reliably in Light & Dark modes.
 */
export function TotpQrSvg({
  value,
  size = 180,
  label = "Google Authenticator QR code",
}: {
  value: string;
  size?: number;
  label?: string;
}) {
  const svgData = useMemo(() => {
    const matrix = encodeQrMatrix(value);
    return qrMatrixToSvgPath(matrix, 3);
  }, [value]);

  return (
    <div
      className="inline-flex items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-white p-2"
      data-testid="totp-qr-container"
    >
      <svg
        role="img"
        aria-label={label}
        width={size}
        height={size}
        viewBox={`0 0 ${svgData.viewBoxSize} ${svgData.viewBoxSize}`}
        shapeRendering="crispEdges"
        className="block"
      >
        <rect width={svgData.viewBoxSize} height={svgData.viewBoxSize} fill="#FFFFFF" />
        <path d={svgData.path} fill="#111111" />
      </svg>
    </div>
  );
}
