import { ImageResponse } from "next/og";
import { brand } from "@/config";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen icon: the arch on a lilac ground, its light seam and keyhole, the sun behind. Colours from brand.ts. */
export default function AppleIcon() {
  const t = brand.theme;
  return new ImageResponse(
    (
      <div
        style={{
          width: 180,
          height: 180,
          background: t.pastel.lilac,
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "center",
          position: "relative",
        }}
      >
        <div style={{ position: "absolute", top: 26, right: 30, width: 48, height: 48, borderRadius: 24, background: t.sun, display: "flex" }} />
        <div
          style={{
            width: 96,
            height: 136,
            borderTopLeftRadius: 48,
            borderTopRightRadius: 48,
            background: `linear-gradient(160deg, ${t.gild}cc, ${t.gild})`,
            display: "flex",
            justifyContent: "center",
            position: "relative",
          }}
        >
          <div style={{ position: "absolute", top: 18, left: 46, width: 4, height: 38, borderRadius: 2, background: t.onAccent, display: "flex" }} />
          <div style={{ position: "absolute", top: 60, left: 40, width: 16, height: 16, borderRadius: 8, background: t.onAccent, display: "flex" }} />
          <div style={{ position: "absolute", top: 72, left: 44, width: 8, height: 14, background: t.onAccent, display: "flex" }} />
          <div style={{ position: "absolute", top: 98, left: 46, width: 4, height: 38, borderRadius: 2, background: t.onAccent, display: "flex" }} />
        </div>
      </div>
    ),
    size,
  );
}
