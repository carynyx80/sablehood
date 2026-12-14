"use client";

import { useEffect, useRef } from "react";

/** Animated values the intro drives; read every frame by the renderer. */
export interface DoorState {
  rise: number; // 0 = below the fold, 1 = standing
  open: number; // 0 = closed, 1 = halves apart
  seam: number; // gold seam intensity
}

const VERT = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;

// The door: an arched slab with anisotropic fur-like noise on --pelt, a slow rim light, and a gold seam
// broken by a keyhole. Each half slides outward as `open` rises. Output is premultiplied alpha so the
// page behind shows through the gap.
const FRAG = `precision highp float;
uniform vec2 u_res;uniform float u_time,u_rise,u_open,u_seam,u_lite,u_dpr;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);
 return mix(mix(h(i),h(i+vec2(1.,0.)),u.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),u.x),u.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){if(u_lite>.5&&i>=3)break;v+=a*n(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return v;}
float arch(vec2 p,float w,float s){if(p.y>s)return length(p-vec2(0.,s))-w;
 vec2 d=vec2(abs(p.x)-w,max(-p.y,p.y-s));return length(max(d,0.))+min(max(d.x,d.y),0.);}
void main(){
 vec2 fc=gl_FragCoord.xy;float W=u_res.x,H=u_res.y;
 float dh=H*.70;float hw=min(dh*.21,W*.34);float st=dh-hw;
 float e=1.-pow(1.-clamp(u_rise,0.,1.),3.);
 vec2 base=vec2(W*.5,H*.08-(1.-e)*dh*1.15);
 vec2 p=fc-base;
 float side=p.x<0.?-1.:1.;
 float gap=u_open*hw*1.25;
 vec2 q=p;q.x-=side*gap;
 float d=arch(q,hw,st);
 float half_=step(0.,q.x*side);
 float inside=step(d,0.)*half_;
 float aa=smoothstep(1.2*u_dpr,-1.2*u_dpr,d)*half_;
 float sc=u_lite>.5?2.6:2.;
 vec2 fp=vec2(q.x*.9,q.y*.16)/(sc*u_dpr);
 float fur=fbm(fp+vec2(0.,u_time*.015));
 float fine=n(vec2(q.x*.7,q.y*.04)/u_dpr+u_time*.02);
 vec3 pelt=vec3(.075,.075,.09);
 vec3 col=pelt*(.62+.62*fur)+vec3(.018)*fine;
 float shade=.82+.18*smoothstep(-hw,hw,q.x*side*-1.);
 col*=shade;
 float edge=smoothstep(-10.*u_dpr,0.,d);
 float sweep=.5+.5*sin(u_time*.33+q.y/H*3.2-q.x/W*2.);
 vec3 gild=vec3(.89,.706,.373);
 col+=gild*edge*(.18+.32*sweep)*.55;
 float sd=abs(q.x);
 float ky=st*.62;float kd=abs(q.y-ky);
 float notch=1.-step(16.*u_dpr,kd);
 float seam=(1.-smoothstep(.6*u_dpr,1.9*u_dpr,sd))*(1.-notch);
 float kc=length(vec2(q.x,q.y-(ky+5.*u_dpr)))-3.4*u_dpr;
 float slot=max(abs(q.x)-(1.3*u_dpr+(ky+2.*u_dpr-q.y)*.08),max(q.y-(ky+2.*u_dpr),(ky-9.*u_dpr)-q.y));
 float key=1.-smoothstep(-.8*u_dpr,.8*u_dpr,min(kc,slot));
 float glow=exp(-sd/(9.*u_dpr))*.22;
 col=mix(col,gild,clamp(seam+key,0.,1.)*u_seam);
 col+=gild*glow*u_seam*(1.-u_open);
 float a=aa;
 gl_FragColor=vec4(col*a,a);
}`;

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
  return s;
}

/** Full-screen door renderer. WebGL when available, Canvas 2D otherwise. DPR ≤ 2; lighter on small screens. */
export function DoorCanvas({ state, className, still }: { state: React.RefObject<DoorState>; className?: string; still?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const lite =
      window.matchMedia("(max-width: 767px)").matches || (navigator.hardwareConcurrency ?? 8) <= 4 ? 1 : 0;
    const dpr = Math.min(window.devicePixelRatio || 1, lite ? 1.5 : 2);
    let raf = 0;
    let running = true;
    const t0 = performance.now();

    const resize = () => {
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const hgt = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== hgt) {
        canvas.width = w;
        canvas.height = hgt;
      }
    };

    let draw: () => void;
    let dispose = () => {};
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: "low-power" });
    if (gl) {
      try {
        const prog = gl.createProgram()!;
        gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
        gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("link");
        gl.useProgram(prog);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(prog, "a");
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        const u = (name: string) => gl.getUniformLocation(prog, name);
        const uRes = u("u_res"), uTime = u("u_time"), uRise = u("u_rise"), uOpen = u("u_open"), uSeam = u("u_seam");
        gl.uniform1f(u("u_lite"), lite);
        gl.uniform1f(u("u_dpr"), dpr);
        draw = () => {
          resize();
          const s = state.current;
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.uniform2f(uRes, canvas.width, canvas.height);
          gl.uniform1f(uTime, (performance.now() - t0) / 1000);
          gl.uniform1f(uRise, s.rise);
          gl.uniform1f(uOpen, s.open);
          gl.uniform1f(uSeam, s.seam);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        };
        dispose = () => {
          gl.deleteBuffer(buf);
          gl.deleteProgram(prog);
        };
      } catch {
        draw = draw2d(canvas, state, dpr, resize);
      }
    } else {
      draw = draw2d(canvas, state, dpr, resize);
    }

    const loop = () => {
      if (!running) return;
      draw();
      raf = still ? 0 : requestAnimationFrame(loop);
    };
    const onVis = () => {
      const hidden = document.visibilityState === "hidden";
      if (hidden && running) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (!hidden && !running) {
        running = true;
        loop();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    const ro = new ResizeObserver(() => still && draw());
    ro.observe(canvas);
    loop();
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
      ro.disconnect();
      dispose();
    };
  }, [state, still]);

  return <canvas ref={ref} className={className} aria-hidden data-testid="door-canvas" />;
}

/** Canvas 2D fallback: same geometry, a pre-rendered grain tile instead of the shader noise. */
function draw2d(
  canvas: HTMLCanvasElement,
  state: React.RefObject<DoorState>,
  dpr: number,
  resize: () => void,
): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const tile = document.createElement("canvas");
  tile.width = 96;
  tile.height = 192;
  const tctx = tile.getContext("2d")!;
  const img = tctx.createImageData(tile.width, tile.height);
  for (let y = 0; y < tile.height; y++)
    for (let x = 0; x < tile.width; x++) {
      const v = 16 + Math.random() * 14 + Math.sin(y * 0.15 + x * 0.02) * 3;
      const i = (y * tile.width + x) * 4;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v + 4;
      img.data[i + 3] = 255;
    }
  tctx.putImageData(img, 0, 0);
  const pattern = ctx.createPattern(tile, "repeat");
  return () => {
    resize();
    const s = state.current;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const dh = H * 0.7;
    const hw = Math.min(dh * 0.21, W * 0.34);
    const st = dh - hw;
    const e = 1 - (1 - Math.min(1, Math.max(0, s.rise))) ** 3;
    const baseY = H - (H * 0.08 - (1 - e) * dh * 1.15);
    const gap = s.open * hw * 1.25;
    for (const side of [-1, 1]) {
      const cx = W / 2 + side * gap;
      ctx.save();
      ctx.beginPath();
      ctx.rect(side < 0 ? 0 : cx, 0, side < 0 ? cx : W - cx, H);
      ctx.clip();
      ctx.beginPath();
      ctx.moveTo(cx - hw, baseY);
      ctx.lineTo(cx - hw, baseY - st);
      ctx.arc(cx, baseY - st, hw, Math.PI, 0);
      ctx.lineTo(cx + hw, baseY);
      ctx.closePath();
      ctx.fillStyle = pattern ?? "#131317";
      ctx.fill();
      ctx.strokeStyle = `rgba(227,180,95,${0.25 * s.seam})`;
      ctx.lineWidth = 2 * dpr;
      ctx.stroke();
      ctx.restore();
      const ky = baseY - st * 0.62;
      ctx.fillStyle = `rgba(227,180,95,${s.seam})`;
      ctx.fillRect(cx - 0.9 * dpr, baseY - st - hw, 1.8 * dpr, st + hw - (baseY - ky) - 16 * dpr);
      ctx.fillRect(cx - 0.9 * dpr, ky + 16 * dpr, 1.8 * dpr, baseY - ky - 16 * dpr);
    }
  };
}
