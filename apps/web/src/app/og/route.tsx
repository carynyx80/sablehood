import { ImageResponse } from "next/og";
import { brand } from "@/config";

export const runtime = "edge";

const W = 1200;
const H = 630;

/** Brand-driven Open Graph image: the door, its seam, the page title. Colours and name from brand.ts. */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const title = (searchParams.get("title") ?? brand.tagline).slice(0, 120);
  const kicker = (searchParams.get("kicker") ?? brand.name).slice(0, 60);
  const font = await fetch(new URL("../../fonts/InstrumentSerif-Regular.woff", import.meta.url)).then((r) => r.arrayBuffer());
  const t = brand.theme;
  return new ImageResponse(
    (
      <div style={{ width: W, height: H, display: "flex", background: t.sable, color: t.bone, position: "relative" }}>
        <div
          style={{
            position: "absolute",
            right: 120,
            bottom: 0,
            width: 300,
            height: 520,
            borderTopLeftRadius: 150,
            borderTopRightRadius: 150,
            background: `linear-gradient(180deg, ${t.stone}, ${t.pelt})`,
            border: "2px solid rgba(236,230,218,0.16)",
            borderBottom: "none",
            display: "flex",
          }}
        />
        <div style={{ position: "absolute", right: 269, bottom: 0, width: 3, height: 520, background: t.gild, display: "flex" }} />
        <div style={{ position: "absolute", right: 260, bottom: 250, width: 20, height: 20, borderRadius: 10, background: t.gild, display: "flex" }} />
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "72px 80px", width: 760 }}>
          <div style={{ display: "flex", fontSize: 26, letterSpacing: 6, textTransform: "uppercase", color: t.gild }}>{kicker}</div>
          <div style={{ display: "flex", fontFamily: "Instrument Serif", fontSize: title.length > 48 ? 64 : 84, lineHeight: 1.04 }}>{title}</div>
          <div style={{ display: "flex", fontSize: 26, color: t.ash }}>{brand.name}</div>
        </div>
      </div>
    ),
    { width: W, height: H, fonts: [{ name: "Instrument Serif", data: font, style: "normal", weight: 400 }] },
  );
}
