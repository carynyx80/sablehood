import { ImageResponse } from "next/og";
import { brand } from "@/config";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen icon: the lime arch on black, its black seam and keyhole, a ringed sat in orbit. Colours from brand.ts. */
export default function AppleIcon() {
  const t = brand.theme;
  return new ImageResponse(
    (
      <div
        style={{
          width: 180,
          height: 180,
          backgroundColor: t.sable,
          backgroundImage: `radial-gradient(80% 60% at 50% 100%, ${t.gild}33, transparent 70%)`,
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "center",
          position: "relative",
        }}
      >
        <div style={{ position: "absolute", top: 24, right: 26, width: 34, height: 34, borderRadius: 17, border: `5px solid ${t.gild}`, display: "flex" }} />
        <div style={{ position: "absolute", top: 37, right: 39, width: 8, height: 8, borderRadius: 4, background: t.gild, display: "flex" }} />
        <div
          style={{
            width: 100,
            height: 128,
            borderTopLeftRadius: 50,
            borderTopRightRadius: 50,
            background: `linear-gradient(170deg, ${t.sun}, ${t.gild} 55%, ${t.gildDeep})`,
            display: "flex",
            justifyContent: "center",
            position: "relative",
          }}
        >
          <div style={{ position: "absolute", top: 16, left: 47, width: 6, height: 32, borderRadius: 3, background: t.onAccent, display: "flex" }} />
          <div style={{ position: "absolute", top: 52, left: 40, width: 20, height: 20, borderRadius: 10, background: t.onAccent, display: "flex" }} />
          <div style={{ position: "absolute", top: 66, left: 45, width: 10, height: 16, background: t.onAccent, display: "flex" }} />
          <div style={{ position: "absolute", top: 90, left: 47, width: 6, height: 38, borderRadius: 3, background: t.onAccent, display: "flex" }} />
        </div>
      </div>
    ),
    size,
  );
}
