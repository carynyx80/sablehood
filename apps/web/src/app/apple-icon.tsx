import { ImageResponse } from "next/og";
import { brand } from "@/config";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  const t = brand.theme;
  return new ImageResponse(
    (
      <div style={{ width: 180, height: 180, background: t.sable, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
        <div
          style={{
            width: 84,
            height: 136,
            borderTopLeftRadius: 42,
            borderTopRightRadius: 42,
            background: t.stone,
            border: "2px solid rgba(236,230,218,0.28)",
            borderBottom: "none",
            display: "flex",
            justifyContent: "center",
            position: "relative",
          }}
        >
          <div style={{ width: 5, height: 132, background: t.gild, display: "flex" }} />
          <div style={{ position: "absolute", top: 60, left: 35, width: 14, height: 14, borderRadius: 7, background: t.gild, display: "flex" }} />
        </div>
      </div>
    ),
    size,
  );
}
