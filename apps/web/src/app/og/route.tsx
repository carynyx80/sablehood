import { ImageResponse } from "next/og";
import { brand } from "@/config";

export const runtime = "edge";

const W = 1200;
const H = 630;

/** Brand-driven Open Graph image: black ground, lime light and grid, the arch mark, the page title. From brand.ts. */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const title = (searchParams.get("title") ?? brand.tagline).slice(0, 120);
  const kicker = (searchParams.get("kicker") ?? brand.name).slice(0, 60);
  const [display, mono] = await Promise.all([
    fetch(new URL("../../fonts/Geist-SemiBold.ttf", import.meta.url)).then((r) => r.arrayBuffer()),
    fetch(new URL("../../fonts/GeistMono-Medium.ttf", import.meta.url)).then((r) => r.arrayBuffer()),
  ]);
  const t = brand.theme;
  const grid = `${t.bone}12`;
  return new ImageResponse(
    (
      <div
        style={{
          width: W,
          height: H,
          display: "flex",
          backgroundColor: t.sable,
          backgroundImage: `radial-gradient(60% 70% at 82% 108%, ${t.gild}40, transparent 70%), radial-gradient(50% 50% at 0% 0%, ${t.gild}14, transparent 70%)`,
          color: t.bone,
          position: "relative",
          fontFamily: "Geist",
        }}
      >
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            backgroundImage: `linear-gradient(to right, ${grid} 1px, transparent 1px), linear-gradient(to bottom, ${grid} 1px, transparent 1px)`,
            backgroundSize: "60px 60px",
          }}
        />
        <div style={{ position: "absolute", right: 168, top: 86, width: 86, height: 86, borderRadius: 43, border: `7px solid ${t.gild}`, display: "flex" }} />
        <div style={{ position: "absolute", right: 200, top: 118, width: 22, height: 22, borderRadius: 11, background: t.gild, display: "flex" }} />
        <div
          style={{
            position: "absolute",
            right: 150,
            bottom: 0,
            width: 300,
            height: 410,
            borderTopLeftRadius: 150,
            borderTopRightRadius: 150,
            background: `linear-gradient(170deg, ${t.sun}, ${t.gild} 50%, ${t.gildDeep})`,
            display: "flex",
          }}
        />
        <div style={{ position: "absolute", right: 296, bottom: 222, width: 8, height: 130, borderRadius: 4, background: t.onAccent, display: "flex" }} />
        <div style={{ position: "absolute", right: 285, bottom: 176, width: 30, height: 30, borderRadius: 15, background: t.onAccent, display: "flex" }} />
        <div style={{ position: "absolute", right: 292, bottom: 150, width: 16, height: 34, background: t.onAccent, display: "flex" }} />
        <div style={{ position: "absolute", right: 296, bottom: 0, width: 8, height: 130, borderRadius: 4, background: t.onAccent, display: "flex" }} />
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "72px 80px", width: 760 }}>
          <div style={{ display: "flex", alignItems: "center", fontFamily: "GeistMono", fontSize: 22, letterSpacing: 5, textTransform: "uppercase", color: t.gild }}>
            <div style={{ width: 12, height: 12, background: t.gild, marginRight: 16, display: "flex" }} />
            {kicker}
          </div>
          <div style={{ display: "flex", fontSize: title.length > 48 ? 66 : 84, lineHeight: 1.02, letterSpacing: -3 }}>{title}</div>
          <div style={{ display: "flex", fontFamily: "GeistMono", fontSize: 22, color: t.ash, letterSpacing: 2 }}>{brand.chain.name}</div>
        </div>
      </div>
    ),
    {
      width: W,
      height: H,
      fonts: [
        { name: "Geist", data: display, style: "normal", weight: 600 },
        { name: "GeistMono", data: mono, style: "normal", weight: 500 },
      ],
    },
  );
}
