import { ImageResponse } from "next/og";
import { brand } from "@/config";

export const runtime = "edge";

const W = 1200;
const H = 630;

/** Brand-driven Open Graph image: pastel light, the arched door with its seam, the page title. From brand.ts. */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const title = (searchParams.get("title") ?? brand.tagline).slice(0, 120);
  const kicker = (searchParams.get("kicker") ?? brand.name).slice(0, 60);
  const [display, ui] = await Promise.all([
    fetch(new URL("../../fonts/Fraunces-500.woff", import.meta.url)).then((r) => r.arrayBuffer()),
    fetch(new URL("../../fonts/PlusJakartaSans-600.woff", import.meta.url)).then((r) => r.arrayBuffer()),
  ]);
  const t = brand.theme;
  return new ImageResponse(
    (
      <div
        style={{
          width: W,
          height: H,
          display: "flex",
          background: `radial-gradient(70% 90% at 0% 0%, ${t.pastel.lilac}, transparent 70%), radial-gradient(60% 80% at 100% 0%, ${t.pastel.sky}, transparent 70%), radial-gradient(60% 70% at 80% 100%, ${t.pastel.peach}, transparent 70%), ${t.sable}`,
          color: t.bone,
          position: "relative",
          fontFamily: "Jakarta",
        }}
      >
        <div style={{ position: "absolute", right: 150, top: 92, width: 150, height: 150, borderRadius: 75, background: t.sun, display: "flex" }} />
        <div
          style={{
            position: "absolute",
            right: 140,
            bottom: 0,
            width: 280,
            height: 440,
            borderTopLeftRadius: 140,
            borderTopRightRadius: 140,
            background: `linear-gradient(160deg, ${t.gild}b3, ${t.gild})`,
            display: "flex",
          }}
        />
        <div style={{ position: "absolute", right: 277, bottom: 236, width: 6, height: 150, borderRadius: 3, background: t.onAccent, display: "flex" }} />
        <div style={{ position: "absolute", right: 267, bottom: 196, width: 26, height: 26, borderRadius: 13, background: t.onAccent, display: "flex" }} />
        <div style={{ position: "absolute", right: 274, bottom: 170, width: 12, height: 30, background: t.onAccent, display: "flex" }} />
        <div style={{ position: "absolute", right: 277, bottom: 20, width: 6, height: 130, borderRadius: 3, background: t.onAccent, display: "flex" }} />
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "72px 80px", width: 760 }}>
          <div style={{ display: "flex", fontSize: 24, letterSpacing: 5, textTransform: "uppercase", color: t.gild }}>{kicker}</div>
          <div style={{ display: "flex", fontFamily: "Fraunces", fontSize: title.length > 48 ? 64 : 80, lineHeight: 1.06, letterSpacing: -1.5 }}>
            {title}
          </div>
          <div style={{ display: "flex", fontSize: 26, color: t.ash }}>{brand.name}</div>
        </div>
      </div>
    ),
    {
      width: W,
      height: H,
      fonts: [
        { name: "Fraunces", data: display, style: "normal", weight: 500 },
        { name: "Jakarta", data: ui, style: "normal", weight: 600 },
      ],
    },
  );
}
