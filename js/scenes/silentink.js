import * as THREE from 'three';
import { clamp, lerp, damp, smoothstep, TAU } from '../util/math.js';
import { createCanvasTexture } from '../util/shaders.js';

const FOV = 40;
const BASE_Z = 10.0;
const COLOR_PERIOD = 72;
const RIBBON_COUNT = 6;
const MAX_BOKEH = 40;
const BOKEH_COUNTS = [12, 24, 40];
const TRAIL_N = 16;
const TRAIL_LIFE = 1.6;
const BLOOM_N = 6;
const BLOOM_DURATION = 4.2;
const RIPPLE_LIFE = 1.8;
const PICK_SAMPLES = 26;
const PAPER_TEX_W = 320;
const PAPER_TEX_H = 200;

// Stop palette, cyclic: ink-blue -> teal -> jade -> sage -> gold -> ochre-rose
// -> blush -> dusk violet -> back to ink-blue.
const PALETTE_HEX = [
  '#3E6A9C', '#47879A', '#3F8F7F', '#6FA890',
  '#D3A659', '#CE9068', '#D48C94', '#7779B5',
];
const PAPER_BASE = [0.900, 0.868, 0.804];
const DEFAULT_BLOOM_HEX = '#3E6A9C';

// Six ribbons: varied depth, scale, tilt and colour family.
// offsets are positions along the cyclic palette (0..1).
const RIBBON_DEFS = [
  { cx: -0.20, cy: 0.55, cz: -0.6, len: 14.5, width: 1.30, roll: 0.24, ampY: 1.25, depthZ: 0.85, speed: 0.28, seed: 0.13, twist: 1.45, twistFreq: 4.2, twistSpeed: 0.32, opacity: 0.86, fade: 0.03, offsets: [0.00, 0.09, 0.19] },
  { cx: 0.80, cy: -1.00, cz: 0.30, len: 12.5, width: 1.00, roll: -0.32, ampY: 1.05, depthZ: 0.85, speed: 0.23, seed: 0.47, twist: 1.55, twistFreq: 4.8, twistSpeed: 0.28, opacity: 0.76, fade: 0.00, offsets: [0.24, 0.33, 0.43] },
  { cx: -1.00, cy: -0.70, cz: -2.0, len: 13.0, width: 0.95, roll: 0.33, ampY: 1.05, depthZ: 0.60, speed: 0.19, seed: 0.72, twist: 1.25, twistFreq: 4.0, twistSpeed: 0.25, opacity: 0.60, fade: 0.14, offsets: [0.47, 0.56, 0.66] },
  { cx: 1.20, cy: 1.35, cz: -1.2, len: 11.5, width: 0.80, roll: -0.20, ampY: 0.90, depthZ: 0.70, speed: 0.26, seed: 0.29, twist: 1.35, twistFreq: 4.8, twistSpeed: 0.30, opacity: 0.60, fade: 0.08, offsets: [0.72, 0.82, 0.92] },
  { cx: -0.50, cy: -0.90, cz: 1.6, len: 13.5, width: 1.00, roll: -0.36, ampY: 1.00, depthZ: 0.75, speed: 0.21, seed: 0.86, twist: 1.50, twistFreq: 4.5, twistSpeed: 0.27, opacity: 0.72, fade: 0.00, offsets: [0.95, 0.04, 0.14] },
  { cx: 0.20, cy: 1.85, cz: 0.7, len: 12.5, width: 0.40, roll: 0.12, ampY: 0.85, depthZ: 0.65, speed: 0.32, seed: 0.58, twist: 1.70, twistFreq: 5.4, twistSpeed: 0.36, opacity: 0.72, fade: 0.03, offsets: [0.15, 0.25, 0.54] },
];

function hexToRgb(hex) {
  const v = Number.parseInt(String(hex).replace('#', ''), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

function rgbToHex(r, g, b) {
  const to = (v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`.toUpperCase();
}

const PALETTE = PALETTE_HEX.map(hexToRgb);

function easeTo(cur, target, lambda, dt) {
  const v = damp(cur, target, lambda, dt);
  return Math.abs(v - target) < 0.0005 ? target : v;
}

// ---- CPU noise for the one-time paper-field texture ----
function fract(x) {
  return x - Math.floor(x);
}

function hash21(x, y) {
  let px = fract(x * 123.34);
  let py = fract(y * 456.21);
  const d = px * (px + 45.32) + py * (py + 45.32);
  px += d;
  py += d;
  return fract(px * py);
}

function vnoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy);
  const b = hash21(ix + 1, iy);
  const c = hash21(ix, iy + 1);
  const d = hash21(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function fbm(x, y, oct) {
  let value = 0;
  let amp = 0.5;
  for (let i = 0; i < oct; i++) {
    value += amp * vnoise(x, y);
    const nx = x * 2.02 + 17.3;
    const ny = y * 2.02 + 9.1;
    x = nx;
    y = ny;
    amp *= 0.5;
  }
  return value;
}

// Domain-warped fbm fluid/paper field, authored in display sRGB.
function createPaperTexture(THREE) {
  return createCanvasTexture(THREE, PAPER_TEX_W, PAPER_TEX_H, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    const data = img.data;
    const cWarm = [0.960, 0.910, 0.800];
    const cBase = [0.932, 0.900, 0.828];
    const cCool = [0.884, 0.890, 0.836];
    const cDeep = [0.818, 0.766, 0.662];
    const cBlue = [0.64, 0.73, 0.82];
    const cBlush = [0.885, 0.700, 0.650];
    const cGold = [0.915, 0.790, 0.535];
    let p = 0;
    for (let y = 0; y < h; y++) {
      const ay = (y / (h - 1) - 0.5) * 1.07;
      for (let x = 0; x < w; x++) {
        const ax = (x / (w - 1) - 0.5) * 1.7;
        const qx = fbm(ax * 1.3, ay * 1.3 + 0.7, 4);
        const qy = fbm(ax * 1.3 + 5.2, ay * 1.3 + 1.3, 4);
        const rx = fbm(ax * 1.3 + 2.8 * qx + 1.7, ay * 1.3 + 2.8 * qy + 9.2, 4);
        const ry = fbm(ax * 1.3 + 2.8 * qx + 8.3, ay * 1.3 + 2.8 * qy + 2.8, 4);
        const f = fbm(ax * 1.75 + 2.4 * rx, ay * 1.75 + 2.4 * ry, 4);
        const f2 = fbm(ax * 1.05 - 1.8 * ry + 3.7, ay * 1.05 + 1.8 * rx + 1.1, 3);

        const t = clamp((f * 0.62 + f2 * 0.38 - 0.40) * 3.0, 0, 1);
        const tA = smoothstep(0.12, 0.54, t);
        const tB = smoothstep(0.50, 0.92, t) * 0.72;
        let r = lerp(cCool[0], cBase[0], tA);
        let g = lerp(cCool[1], cBase[1], tA);
        let b = lerp(cCool[2], cBase[2], tA);
        r = lerp(r, cWarm[0], tB);
        g = lerp(g, cWarm[1], tB);
        b = lerp(b, cWarm[2], tB);

        const deep = smoothstep(0.56, 0.92, f * f2 * 1.9 + rx * 0.25) * 0.50;
        r = lerp(r, cDeep[0], deep);
        g = lerp(g, cDeep[1], deep);
        b = lerp(b, cDeep[2], deep);

        const wB = clamp((rx - 0.47) * 2.0, 0, 1) * 0.11;
        r = lerp(r, cBlue[0], wB);
        g = lerp(g, cBlue[1], wB);
        b = lerp(b, cBlue[2], wB);
        const wR = clamp((ry - 0.49) * 2.0, 0, 1) * 0.10;
        r = lerp(r, cBlush[0], wR);
        g = lerp(g, cBlush[1], wR);
        b = lerp(b, cBlush[2], wR);
        const wG = clamp((f2 - 0.50) * 2.0, 0, 1) * 0.11;
        r = lerp(r, cGold[0], wG);
        g = lerp(g, cGold[1], wG);
        b = lerp(b, cGold[2], wG);

        data[p] = Math.round(clamp(r, 0, 1) * 255);
        data[p + 1] = Math.round(clamp(g, 0, 1) * 255);
        data[p + 2] = Math.round(clamp(b, 0, 1) * 255);
        data[p + 3] = 255;
        p += 4;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: false });
}

const FULLSCREEN_VS = /* glsl */ `varying vec2 vUv;
void main() {
vUv=uv;
gl_Position=vec4(position.xy,1.0,1.0);
}`;

const BACKDROP_FS = /* glsl */ `uniform sampler2D uPaper;
uniform float uTime,uAmp,uCalm,uWarp,uAspect,uIntro;
uniform vec2 uPointer;
uniform float uPointerActive;
uniform vec3 uWashA,uWashB,uWashC;
varying vec2 vUv;
float grainHash(vec2 p) {
p=fract(p*vec2(123.34,456.21));
p+=dot(p,p+45.32);
return fract(p.x*p.y);
}
void main() {
vec2 c=(vUv-0.5)*2.0;
vec2 p=c*vec2(uAspect,1.0);
vec2 pr=uPointer*vec2(uAspect,1.0);
vec2 dp=p-pr;
float pd2=dot(dp,dp);
float pfall=exp(-pd2/(0.30*0.30))*uPointerActive;
vec2 dir=dp/max(sqrt(pd2),1e-4);
vec2 bend=(dir*0.0075+vec2(-dir.y,dir.x)*0.0045)*pfall*uWarp;
float t=uTime;
vec2 uv=vUv+bend+vec2(sin(p.y*1.3+t*0.05),cos(p.x*1.1-t*0.04))*0.007;
uv=(uv-0.5)*1.05+0.5;
vec3 col=texture2D(uPaper,clamp(uv,0.002,0.998)).rgb;
float live=uAmp*uIntro;
float s1=sin(p.x*1.05+0.8*sin(p.y*0.9+t*0.03)-t*0.05+1.3);
float s2=sin(p.y*1.35-p.x*0.55+0.9*sin(p.x*1.1-t*0.04)+t*0.04+4.1);
float s3=sin(p.x*0.65-p.y*1.1+1.1*sin(p.y*1.3+p.x*0.4+t*0.028)-t*0.032+2.4);
col=mix(col,uWashA,smoothstep(0.46,0.95,s1)*0.12*live);
col=mix(col,uWashB,smoothstep(0.46,0.95,s2)*0.12*live);
col=mix(col,uWashC,smoothstep(0.48,0.95,s3)*0.12*live);
col+=uWashA*pfall*0.08*mix(1.0,0.35,uCalm);
float vr=length(c*vec2(0.90,1.0));
float vig=smoothstep(0.50,1.42,vr);
float corner=smoothstep(0.78,1.38,vr);
col*=mix(1.0,0.86,vig);
col=mix(col,col*vec3(0.96,0.89,0.78),vig*0.85);
col*=mix(1.0,0.92,corner);
col+=(grainHash(vUv*vec2(1373.0,881.0)+7.0)-0.5)*0.022;
gl_FragColor=vec4(clamp(col,0.0,1.0),1.0);
}`;

const RIBBON_VS = /* glsl */ `uniform float uTime,uAmp,uAspect,uTanHalf,uFitX;
uniform vec2 uPointer;
uniform float uPointerActive,uWarp;
uniform vec4 uRipple;
uniform vec3 uCenter;
uniform float uLen,uAmpY,uDepthZ,uRoll,uSpeed,uSeed,uWidth,uTwist,uTwistFreq,uTwistSpeed,uReach;
varying vec2 vUv;
varying float vFace;
varying float vNear;
varying float vN1;
varying float vN2;
vec3 flowPoint(float u,float t) {
float ph=uSeed*6.2831853;
float sp=uSpeed;
vec3 p;
p.x=(u-0.5)*uLen;
p.y=uAmpY*(sin(u*3.1+t*sp+ph)*0.62
+sin(u*5.7-t*sp*0.63+ph*1.7+1.3)*0.30
+sin(u*1.3+t*sp*0.41+ph*0.4)*0.45)*uAmp;
p.z=uDepthZ*(sin(u*2.3+t*sp*0.52+ph*1.3)*0.6
+sin(u*4.9+t*sp*0.31+ph*2.2)*0.3)*uAmp;
float roll=uRoll+0.10*uAmp*sin(t*sp*0.27+ph*0.9);
float cr=cos(roll);
float sr=sin(roll);
p.xy=vec2(cr*p.x-sr*p.y,sr*p.x+cr*p.y);
p+=uCenter;
p.x*=uFitX;
return p;
}
void main() {
float u=uv.x;
float v=uv.y*2.0-1.0;
float t=uTime;
float ph=uSeed*6.2831853;
float sp=uSpeed;
float a1=u*3.1+t*sp+ph;
float a2=u*5.7-t*sp*0.63+ph*1.7+1.3;
float a3=u*1.3+t*sp*0.41+ph*0.4;
float za=u*2.3+t*sp*0.52+ph*1.3;
float zb=u*4.9+t*sp*0.31+ph*2.2;
float lx=(u-0.5)*uLen;
float ly=uAmpY*(sin(a1)*0.62+sin(a2)*0.30+sin(a3)*0.45)*uAmp;
float lz=uDepthZ*(sin(za)*0.6+sin(zb)*0.3)*uAmp;
float dy=uAmpY*(cos(a1)*0.62*3.1+cos(a2)*0.30*5.7+cos(a3)*0.45*1.3)*uAmp;
float dz=uDepthZ*(cos(za)*0.6*2.3+cos(zb)*0.3*4.9)*uAmp;
float roll=uRoll+0.10*uAmp*sin(t*sp*0.27+ph*0.9);
float cr=cos(roll);
float sr=sin(roll);
vec3 pc=vec3((cr*lx-sr*ly+uCenter.x)*uFitX,sr*lx+cr*ly+uCenter.y,lz+uCenter.z);
vec3 T=vec3((cr*uLen-sr*dy)*uFitX,sr*uLen+cr*dy,dz);
T=normalize(T+vec3(1e-4,0.0,0.0));
vec3 B=normalize(cross(T,vec3(0.0,1.0,0.0))+vec3(0.0,0.0,1e-4));
vec3 N=normalize(cross(T,B));
float twist=uTwist*(sin(u*uTwistFreq+t*uTwistSpeed+ph)*0.82
+0.34*sin(u*uTwistFreq*2.3-t*uTwistSpeed*0.7+ph*1.9))*(0.45+0.55*uAmp);
vec3 across=cos(twist)*B+sin(twist)*N;
float wprof=0.55+0.45*sqrt(max(sin(3.14159265*u),0.0));
vec3 pos=pc+across*v*(uWidth*wprof);
vec3 normal=normalize(cross(T,across));
vN1=0.5+0.5*sin(u*13.0+v*2.3+1.6*sin(u*5.0-v*1.7+ph*3.0+t*0.06)+t*0.10+ph*4.0);
vN2=0.5+0.5*sin(u*21.0-v*4.2+1.4*sin(u*7.0+v*3.0-ph*2.0+t*0.05)+t*0.07+ph*7.0);
vec4 mv=modelViewMatrix*vec4(pos,1.0);
vec4 clip=projectionMatrix*mv;
vec2 ndc=clip.xy/max(clip.w,1e-4);
float warpOn=uPointerActive*uWarp;
vNear=0.0;
if (uPointerActive>0.001) {
vec2 d=(ndc-uPointer)*vec2(uAspect,1.0);
float d2=dot(d,d);
float fall=exp(-d2/(0.26*0.26));
vNear=fall;
float dl=sqrt(d2);
vec2 dir=d/max(dl,1e-4);
vec2 tang=vec2(-dir.y,dir.x);
float swirlSign=sin(uSeed*43.0+1.3);
vec2 push=(dir*0.75+tang*0.46*swirlSign)*fall;
push+=-dir*0.42*exp(-d2/0.012);
mv.xy+=push*(-mv.z)*uTanHalf*0.17*warpOn;
mv.z+=fall*0.26*warpOn*(0.4+0.6*sin(u*6.2831+uSeed*20.0));
if (warpOn>0.001) {
float endU=step(0.5,u);
vec3 pe=mix(flowPoint(0.0,t),flowPoint(1.0,t),endU);
vec4 ce=projectionMatrix*modelViewMatrix*vec4(pe,1.0);
vec2 en=ce.xy/max(ce.w,1e-4);
vec2 ed=(uPointer-en)*vec2(uAspect,1.0);
float efall=exp(-dot(ed,ed)/(0.40*0.40));
float endW=mix(1.0-smoothstep(0.0,0.17,u),smoothstep(0.83,1.0,u),endU);
mv.xy+=ed*(-mv.z)*uTanHalf*uReach*endW*efall*warpOn;
}
}
if (uRipple.w>0.001) {
vec2 rp=(ndc-uRipple.xy)*vec2(uAspect,1.0);
float rd=length(rp);
float ringW=0.07+uRipple.z*0.24;
float ringX=(rd-uRipple.z)/ringW;
float ring=exp(-ringX*ringX)*uRipple.w;
mv.xy+=(rp/max(rd,1e-4))*ring*(-mv.z)*uTanHalf*0.10;
}
vec3 nView=normalize(normalMatrix*normal);
vec3 viewDir=normalize(-mv.xyz);
vFace=abs(dot(nView,viewDir));
vUv=uv;
gl_Position=projectionMatrix*mv;
}`;

const RIBBON_FS = /* glsl */ `uniform float uCalm,uPointerActive,uOpacity;
uniform vec3 uColA,uColB,uColC;
varying vec2 vUv;
varying float vFace;
varying float vNear;
varying float vN1;
varying float vN2;
void main() {
float u=vUv.x;
float av=abs(vUv.y*2.0-1.0);
float n1=clamp(vN1,0.0,1.0);
float n2=clamp(vN2,0.0,1.0);
float core=1.0-av;
float edge=smoothstep(0.0,0.62,core+(n1-0.5)*0.26);
float ends=smoothstep(0.0,0.07,u)*(1.0-smoothstep(0.93,1.0,u));
float dens=0.66+0.34*(n1*0.55+n2*0.45);
float alpha=edge*ends*dens*uOpacity;
vec3 col=mix(uColA,uColB,smoothstep(0.02,0.56,u+(n1-0.5)*0.14));
col=mix(col,uColC,smoothstep(0.44,0.98,u+(n2-0.5)*0.14));
float fold=clamp(vFace,0.0,1.0);
fold*=sqrt(fold);
col*=mix(0.70,1.12,fold);
col=mix(col,vec3(0.98,0.95,0.88),fold*fold*fold*0.12);
float thread=smoothstep(0.62,0.95,n2+0.25*core)*(0.30+0.70*core);
col=mix(col,vec3(0.98,0.95,0.88),thread*0.34);
float rim=smoothstep(0.50,0.94,av);
col=mix(col,col*0.74,rim*0.45);
float lift=vNear*uPointerActive*0.30*mix(1.0,0.35,uCalm);
col=mix(col,col*1.10+vec3(0.035,0.032,0.028),lift);
gl_FragColor=vec4(col,clamp(alpha,0.0,0.96));
}`;

const BOKEH_VS = /* glsl */ `attribute float aSize;
attribute float aPhase;
attribute float aSpeed;
attribute float aTint;
attribute float aAlpha;
uniform float uTime,uAmp,uCalm,uWarp,uAspect,uTanHalf,uFitX,uPixelRatio,uIntro;
uniform vec2 uPointer;
uniform float uPointerActive;
uniform vec4 uTrail[${TRAIL_N}];
varying vec3 vColor;
varying float vAlpha;
vec3 bokehTint(float k) {
vec3 c=mix(vec3(0.99,0.965,0.90),vec3(0.95,0.82,0.55),smoothstep(0.0,0.22,k));
c=mix(c,vec3(0.72,0.84,0.94),smoothstep(0.22,0.44,k));
c=mix(c,vec3(0.72,0.89,0.83),smoothstep(0.44,0.64,k));
c=mix(c,vec3(0.76,0.86,0.93),smoothstep(0.64,0.80,k));
c=mix(c,vec3(0.95,0.78,0.77),smoothstep(0.80,1.0,k));
return c;
}
void main() {
float t=uTime;
float ph=aPhase*6.2831853;
vec3 p=position;
p.x+=sin(t*(0.16+aPhase*0.12)+ph*3.0)*0.55*uAmp;
p.y+=sin(t*(0.20+aSpeed*0.10)+ph*5.0)*0.34*uAmp;
p.z+=cos(t*(0.13+aSpeed*0.09)+ph*4.0)*0.45*uAmp;
p.x*=uFitX;
vec4 mv=modelViewMatrix*vec4(p,1.0);
vec4 clip=projectionMatrix*mv;
vec2 ndc=clip.xy/max(clip.w,1e-4);
vec2 dp=(ndc-uPointer)*vec2(uAspect,1.0);
float pfall=exp(-dot(dp,dp)/(0.26*0.26))*uPointerActive;
float bendOn=uPointerActive*uWarp;
mv.xy+=(dp/max(length(dp),1e-4))*pfall*bendOn*(-mv.z)*uTanHalf*0.20;
mv.z+=pfall*bendOn*0.35;
clip=projectionMatrix*mv;
ndc=clip.xy/max(clip.w,1e-4);
dp=(ndc-uPointer)*vec2(uAspect,1.0);
float nearP=exp(-dot(dp,dp)/(0.22*0.22))*uPointerActive;
float wakeSum=0.0;
for (int i=0;i<${TRAIL_N};i++) {
vec4 w=uTrail[i];
if (w.w>0.002) {
vec2 wd=(ndc-w.xy)*vec2(uAspect,1.0);
float r2=max(w.z*w.z*1.7,0.0006);
wakeSum+=exp(-dot(wd,wd)/r2)*w.w;
}
}
float tw=0.56+0.44*uAmp*(0.5+0.5*sin(t*(0.5+aPhase*0.8)+aSpeed*6.2831853));
float react=mix(1.0,0.30,uCalm);
float glow=(nearP*1.1+wakeSum*1.7)*react;
float boost=1.0+glow;
vAlpha=clamp(tw*boost*aAlpha*uIntro,0.0,0.96);
vColor=mix(bokehTint(aTint),vec3(1.0,0.99,0.95),clamp(glow*0.45,0.0,0.75));
gl_Position=clip;
gl_PointSize=uPixelRatio*aSize*(1.0+nearP*0.24*react+min(wakeSum,1.4)*0.28*react)*(105.0/max(-mv.z,1.5));
}`;

const BOKEH_FS = /* glsl */ `varying vec3 vColor;
varying float vAlpha;
void main() {
float r=length(gl_PointCoord-vec2(0.5))*2.0;
float a=smoothstep(1.0,0.0,r);
a=a*a*a;
gl_FragColor=vec4(vColor,a*vAlpha);
}`;

const TRAIL_FS = /* glsl */ `uniform float uAspect;
uniform int uTrailCount;
uniform vec4 uTrail[${TRAIL_N}];
uniform vec3 uTrailColor;
varying vec2 vUv;
void main() {
vec2 ndc=vec2(vUv.x*2.0-1.0,vUv.y*2.0-1.0);
vec2 p=ndc*vec2(uAspect,1.0);
vec3 accCol=vec3(0.0);
float accA=0.0;
for (int i=0;i<${TRAIL_N};i++) {
if (i>=uTrailCount) break;
vec4 tr=uTrail[i];
if (tr.w>0.004) {
vec2 d=p-tr.xy*vec2(uAspect,1.0);
float dd=dot(d,d)/max(tr.z*tr.z,0.0004);
float a=(exp(-dd*1.5)*0.50+exp(-dd*0.42)*0.50)*tr.w*0.32;
a=clamp(a,0.0,0.72);
accCol=accCol*(1.0-a)+uTrailColor*a;
accA=accA*(1.0-a)+a;
}
}
if (accA<0.003) discard;
gl_FragColor=vec4(accCol/max(accA,1e-4),accA);
}`;

const BLOOM_FS = /* glsl */ `uniform float uAspect;
uniform int uBloomCount;
uniform vec4 uBloomA[${BLOOM_N}];
uniform vec3 uBloomB[${BLOOM_N}];
uniform vec4 uBloomC[${BLOOM_N}];
varying vec2 vUv;
void main() {
vec2 ndc=vec2(vUv.x*2.0-1.0,vUv.y*2.0-1.0);
vec2 p=ndc*vec2(uAspect,1.0);
vec3 accCol=vec3(0.0);
float accA=0.0;
for (int i=0;i<${BLOOM_N};i++) {
if (i>=uBloomCount) break;
vec4 bl=uBloomA[i];
if (bl.w>0.003 && bl.z<1.0) {
vec4 cfg=uBloomC[i];
vec3 col=uBloomB[i];
vec2 d=p-bl.xy*vec2(uAspect,1.0);
float dist=length(d);
float ang=atan(d.y,d.x);
float prog=clamp(bl.z,0.0,1.0);
float grow=1.0-pow(1.0-prog,2.4);
float R=cfg.x*(0.08+0.92*grow);
float lifeFade=pow(1.0-prog,1.45)*bl.w;
float wob=1.0+0.07*sin(ang*3.0+cfg.y*6.0+prog*2.0)
+0.035*sin(ang*7.0-cfg.y*3.0+prog*4.0);
float rw=0.055+0.22*R*(0.35+0.65*prog);
float rd=(dist-R*wob)/rw;
float ring=exp(-rd*rd);
float halo=exp(-dist*dist/max(R*R*1.5+0.012,1e-4));
float fill=exp(-dist*dist/max(R*R*0.55,1e-4));
float coreR=R*0.32+0.016;
float core=exp(-dist*dist/(coreR*coreR))*(1.0-prog)*(1.0-prog);
float drops=0.0;
for (int k=0;k<6;k++) {
float fk=float(k);
float seedA=fract(sin((fk+1.0)*12.9898+cfg.y*78.233)*43758.5453);
float seedB=fract(sin((fk+2.0)*4.1414+cfg.y*37.719)*9137.13);
float sa=cfg.y*17.0+fk*2.39996+seedA*2.2+0.35*sin(prog*3.0+fk*1.7+cfg.y*5.0);
float sd=R*(1.02+0.28*seedB);
vec2 sp=vec2(cos(sa),sin(sa))*sd;
float srad=(0.030+0.034*seedA)*(0.65+0.7*grow);
vec2 dd=d-sp;
drops+=exp(-dot(dd,dd)/max(srad*srad,1e-5))*(0.55+0.45*seedB);
}
float a=(ring*0.36+halo*0.18+fill*0.22*(0.30+0.70*(1.0-prog))+core*0.40+drops*0.17)*lifeFade;
a=clamp(a,0.0,0.66);
vec3 c=mix(col,col*0.86+vec3(0.02,0.02,0.015),clamp(ring*0.4,0.0,0.35));
accCol=accCol*(1.0-a)+c*a;
accA=accA*(1.0-a)+a;
}
}
if (accA<0.003) discard;
gl_FragColor=vec4(accCol/max(accA,1e-4),accA);
}`;

export default function createSilentInk(env) {
  const rng = typeof env.rng === 'function' ? env.rng : Math.random;
  const width0 = Math.max(1, Number(env.width) || 1);
  const height0 = Math.max(1, Number(env.height) || 1);

  let width = width0;
  let height = height0;
  let dpr = Math.max(1, Number(env.dpr) || 1);
  let quality = clamp(Number.isFinite(env.quality) ? Math.round(env.quality) : 2, 0, 2);

  const isReduced = () => Boolean(env.isReducedMotion && env.isReducedMotion());

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#E3DCCD');
  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(0, 0, BASE_Z);
  camera.lookAt(0, 0, 0);

  const disposables = new Set();
  const track = (resource) => {
    if (resource) disposables.add(resource);
    return resource;
  };
  const makeMat = (opts) =>
    track(new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, ...opts }));

  // shared uniforms (same objects referenced by every material)
  const trailVec4 = [];
  for (let i = 0; i < TRAIL_N; i++) trailVec4.push(new THREE.Vector4(0, 0, 0, 0));
  const bloomAVec4 = [];
  const bloomBVec3 = [];
  const bloomCVec4 = [];
  for (let i = 0; i < BLOOM_N; i++) {
    bloomAVec4.push(new THREE.Vector4(0, 0, 1, 0));
    bloomBVec3.push(new THREE.Vector3(0.35, 0.48, 0.64));
    bloomCVec4.push(new THREE.Vector4(0.5, 0, 0, 0));
  }

  const U = {
    uTime: { value: 0 }, uAmp: { value: 1 }, uCalm: { value: 0 }, uWarp: { value: 1 }, uIntro: { value: 1 },
    uAspect: { value: width / height }, uTanHalf: { value: Math.tan((FOV * 0.5 * Math.PI) / 180) },
    uFitX: { value: 1 }, uPixelRatio: { value: dpr },
    uPointer: { value: new THREE.Vector2(0, 0) }, uPointerActive: { value: 0 },
    uRipple: { value: new THREE.Vector4(0, 0, 0, 0) },
    uTrail: { value: trailVec4 }, uTrailColor: { value: new THREE.Vector3(PALETTE[0][0], PALETTE[0][1], PALETTE[0][2]) },
    uBloomA: { value: bloomAVec4 }, uBloomB: { value: bloomBVec3 }, uBloomC: { value: bloomCVec4 },
    uWashA: { value: new THREE.Vector3(0.8, 0.8, 0.8) },
    uWashB: { value: new THREE.Vector3(0.8, 0.8, 0.8) },
    uWashC: { value: new THREE.Vector3(0.8, 0.8, 0.8) },
  };

  // fullscreen quad (backdrop + interaction layers) and paper texture
  const quadGeo = track(new THREE.PlaneGeometry(2, 2, 1, 1));
  const paperTex = track(createPaperTexture(THREE));
  paperTex.wrapS = THREE.ClampToEdgeWrapping;
  paperTex.wrapT = THREE.ClampToEdgeWrapping;
  paperTex.minFilter = THREE.LinearFilter;
  paperTex.magFilter = THREE.LinearFilter;
  paperTex.generateMipmaps = false;

  const backdropMat = track(
    new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uPaper: { value: paperTex },
        uTime: U.uTime, uAmp: U.uAmp, uCalm: U.uCalm, uWarp: U.uWarp, uIntro: U.uIntro,
        uAspect: U.uAspect, uPointer: U.uPointer, uPointerActive: U.uPointerActive,
        uWashA: U.uWashA, uWashB: U.uWashB, uWashC: U.uWashC,
      },
      vertexShader: FULLSCREEN_VS,
      fragmentShader: BACKDROP_FS,
    }),
  );
  const backdrop = new THREE.Mesh(quadGeo, backdropMat);
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -100;
  scene.add(backdrop);

  // ---- ribbons ----
  const ribbonGeoHi = track(new THREE.PlaneGeometry(1, 1, 72, 7));
  const ribbonGeoLo = track(new THREE.PlaneGeometry(1, 1, 48, 5));

  const ribbons = [];
  for (let i = 0; i < RIBBON_COUNT; i++) {
    const def = RIBBON_DEFS[i];
    const c0 = () => new THREE.Vector3(0.4, 0.5, 0.6);
    const uniforms = {
      uTime: U.uTime, uAmp: U.uAmp, uCalm: U.uCalm, uWarp: U.uWarp, uAspect: U.uAspect,
      uTanHalf: U.uTanHalf, uFitX: U.uFitX, uPointer: U.uPointer, uPointerActive: U.uPointerActive,
      uRipple: U.uRipple,
      uCenter: { value: new THREE.Vector3(def.cx, def.cy, def.cz) },
      uLen: { value: def.len }, uAmpY: { value: def.ampY }, uDepthZ: { value: def.depthZ },
      uRoll: { value: def.roll }, uSpeed: { value: def.speed }, uSeed: { value: def.seed },
      uWidth: { value: def.width }, uTwist: { value: def.twist }, uTwistFreq: { value: def.twistFreq },
      uTwistSpeed: { value: def.twistSpeed }, uReach: { value: 0.34 }, uOpacity: { value: def.opacity },
      uColA: { value: c0() }, uColB: { value: c0() }, uColC: { value: c0() },
    };
    const mat = makeMat({ uniforms, vertexShader: RIBBON_VS, fragmentShader: RIBBON_FS });
    const mesh = new THREE.Mesh(ribbonGeoHi, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const baseA = [0.3, 0.4, 0.5];
    const baseB = [0.3, 0.4, 0.5];
    const baseC = [0.3, 0.4, 0.5];
    ribbons.push({
      def, mesh, mat, uniforms,
      seed: def.seed, len: def.len, ampY: def.ampY, depthZ: def.depthZ, roll: def.roll,
      speed: def.speed, cx: def.cx, cy: def.cy, cz: def.cz, width: def.width, fade: def.fade,
      baseA, baseB, baseC, bases: [baseA, baseB, baseC],
      cols: [uniforms.uColA, uniforms.uColB, uniforms.uColC],
    });
  }
  // paint order: far to near (stable for equal depth)
  ribbons.slice().sort((a, b) => a.cz - b.cz).forEach((r, i) => { r.mesh.renderOrder = 2 + i; });

  // ---- bokeh specks ----
  const bokehGeo = track(new THREE.BufferGeometry());
  {
    const pos = new Float32Array(MAX_BOKEH * 3);
    const size = new Float32Array(MAX_BOKEH);
    const phase = new Float32Array(MAX_BOKEH);
    const speed = new Float32Array(MAX_BOKEH);
    const tint = new Float32Array(MAX_BOKEH);
    const alpha = new Float32Array(MAX_BOKEH);
    for (let i = 0; i < MAX_BOKEH; i++) {
      // low-discrepancy placement so any prefix (tier / reduced) is well spread
      const u1 = (i * 0.6180339887 + 0.17 * rng()) % 1;
      const u2 = (i * 0.7548776662 + 0.13 + 0.12 * rng()) % 1;
      const u3 = (i * 0.5698402909 + 0.41 + 0.10 * rng()) % 1;
      pos[i * 3] = lerp(-5.0, 5.0, u1);
      pos[i * 3 + 1] = lerp(-2.8, 2.95, u2);
      pos[i * 3 + 2] = lerp(-3.8, 3.0, u3);
      const big = i % 5 === 0;
      size[i] = big ? 2.9 + rng() * 1.1 : 1.1 + rng() * 1.65;
      alpha[i] = (big ? 0.40 + rng() * 0.22 : 0.58 + rng() * 0.34) * (1 - u3 * 0.20);
      phase[i] = rng();
      speed[i] = rng();
      tint[i] = rng();
    }
    bokehGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    bokehGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    bokehGeo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    bokehGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
    bokehGeo.setAttribute('aTint', new THREE.BufferAttribute(tint, 1));
    bokehGeo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
    bokehGeo.setDrawRange(0, BOKEH_COUNTS[quality]);
  }
  const bokehMat = makeMat({
    uniforms: {
      uTime: U.uTime, uAmp: U.uAmp, uCalm: U.uCalm, uWarp: U.uWarp, uAspect: U.uAspect,
      uTanHalf: U.uTanHalf, uFitX: U.uFitX, uPixelRatio: U.uPixelRatio, uIntro: U.uIntro,
      uPointer: U.uPointer, uPointerActive: U.uPointerActive, uTrail: U.uTrail,
    },
    vertexShader: BOKEH_VS,
    fragmentShader: BOKEH_FS,
  });
  const bokeh = new THREE.Points(bokehGeo, bokehMat);
  bokeh.frustumCulled = false;
  bokeh.renderOrder = 40;
  scene.add(bokeh);

  // interaction layers: colour trail + ink blooms (drawn only while active)
  const trailMat = makeMat({
    uniforms: {
      uAspect: U.uAspect, uTrail: U.uTrail, uTrailColor: U.uTrailColor, uTrailCount: { value: 0 },
    },
    vertexShader: FULLSCREEN_VS,
    fragmentShader: TRAIL_FS,
  });
  const trailLayer = new THREE.Mesh(quadGeo, trailMat);
  trailLayer.frustumCulled = false;
  trailLayer.renderOrder = 55;
  trailLayer.visible = false;
  scene.add(trailLayer);

  const bloomMat = makeMat({
    uniforms: {
      uAspect: U.uAspect, uBloomA: U.uBloomA, uBloomB: U.uBloomB, uBloomC: U.uBloomC,
      uBloomCount: { value: 0 },
    },
    vertexShader: FULLSCREEN_VS,
    fragmentShader: BLOOM_FS,
  });
  const bloomLayer = new THREE.Mesh(quadGeo, bloomMat);
  bloomLayer.frustumCulled = false;
  bloomLayer.renderOrder = 60;
  bloomLayer.visible = false;
  scene.add(bloomLayer);

  // ---- state ----
  let elapsed = 0, motionTime = 0, amp = 1, speed = 1, calm = 0, intro = 0;
  let initialized = false, entered = false, lastReduced = null;
  let presses = 0, moves = 0, wheels = 0, blooms = 0;
  let lastBloomColor = DEFAULT_BLOOM_HEX;
  let pointerNx = 0, pointerNy = 0, pointerActive = false, pointerSpeed = 0;
  let smoothNx = 0, smoothNy = 0, smoothActive = 0;
  let lastTrailX = 0, lastTrailY = 0, trailHas = false, trailCursor = 0;
  let wheelTarget = 0, wheelEased = 0, camSwayX = 0, camSwayY = 0;
  let rippleAge = -1, rippleNx = 0, rippleNy = 0, rippleStrength = 1;
  let fitX = 1, aspect = width / height, activeRibbons = RIBBON_COUNT;

  // preallocated scratch
  const _fp = [0, 0, 0];
  const _pv = new THREE.Vector3();
  const _pickPts = new Float32Array((PICK_SAMPLES + 1) * 2);
  const _sample = [0, 0, 0];

  const trail = [];
  for (let i = 0; i < TRAIL_N; i++) {
    trail.push({ x: 0, y: 0, vx: 0, vy: 0, radius: 0.06, life: 0, strength: 0 });
  }
  const bloomSlots = [];
  for (let i = 0; i < BLOOM_N; i++) {
    bloomSlots.push({
      active: false, x: 0, y: 0, progress: 1, strength: 0, maxRadius: 0.5, seed: 0, colour: [0, 0, 0],
    });
  }

  function samplePalette(pos, out) {
    const n = PALETTE.length;
    const p = pos - Math.floor(pos);
    const f = p * n;
    const i0 = Math.floor(f) % n;
    const i1 = (i0 + 1) % n;
    let k = f - Math.floor(f);
    k = k * k * (3 - 2 * k);
    const a = PALETTE[i0];
    const b = PALETTE[i1];
    out[0] = a[0] + (b[0] - a[0]) * k;
    out[1] = a[1] + (b[1] - a[1]) * k;
    out[2] = a[2] + (b[2] - a[2]) * k;
    return out;
  }

  function flowPointAt(rib, u, t, ampNow, fitNow, out) {
    const ph = rib.seed * TAU;
    const sp = rib.speed;
    const lx = (u - 0.5) * rib.len;
    const w1 = Math.sin(u * 3.1 + t * sp + ph);
    const w2 = Math.sin(u * 5.7 - t * sp * 0.63 + ph * 1.7 + 1.3);
    const w3 = Math.sin(u * 1.3 + t * sp * 0.41 + ph * 0.4);
    const ly = rib.ampY * (w1 * 0.62 + w2 * 0.30 + w3 * 0.45) * ampNow;
    const z1 = Math.sin(u * 2.3 + t * sp * 0.52 + ph * 1.3);
    const z2 = Math.sin(u * 4.9 + t * sp * 0.31 + ph * 2.2);
    const lz = rib.depthZ * (z1 * 0.6 + z2 * 0.3) * ampNow;
    const roll = rib.roll + 0.10 * ampNow * Math.sin(t * sp * 0.27 + ph * 0.9);
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const rx = cr * lx - sr * ly;
    const ry = sr * lx + cr * ly;
    out[0] = (rx + rib.cx) * fitNow;
    out[1] = ry + rib.cy;
    out[2] = lz + rib.cz;
    return out;
  }

  function applyCounts(reduced) {
    let count = BOKEH_COUNTS[quality];
    if (reduced) count = Math.max(1, Math.floor(count * 0.25));
    bokehGeo.setDrawRange(0, count);
    activeRibbons = quality === 0 ? RIBBON_COUNT - 1 : RIBBON_COUNT;
    const geo = quality === 0 ? ribbonGeoLo : ribbonGeoHi;
    for (let i = 0; i < RIBBON_COUNT; i++) {
      const r = ribbons[i];
      const visible = i < activeRibbons;
      r.mesh.visible = visible;
      if (r.mesh.geometry !== geo) r.mesh.geometry = geo;
    }
    lastReduced = reduced;
  }

  function syncLayout() {
    aspect = width / height;
    fitX = clamp(aspect / 1.55, 0.46, 1.0);
    camera.aspect = aspect;
    camera.fov = FOV;
    camera.updateProjectionMatrix();
    U.uAspect.value = aspect;
    U.uFitX.value = fitX;
    U.uTanHalf.value = Math.tan((FOV * 0.5 * Math.PI) / 180);
    U.uPixelRatio.value = dpr;
  }

  function softPaperCol(out, s, k) {
    out.set(
      lerp(s[0], PAPER_BASE[0], k),
      lerp(s[1], PAPER_BASE[1], k),
      lerp(s[2], PAPER_BASE[2], k),
    );
  }

  function updatePalette(cycle) {
    for (let i = 0; i < RIBBON_COUNT; i++) {
      const r = ribbons[i];
      const off = r.def.offsets;
      for (let k = 0; k < 3; k++) {
        samplePalette(cycle + off[k], _sample);
        const base = r.bases[k];
        base[0] = _sample[0]; base[1] = _sample[1]; base[2] = _sample[2];
        softPaperCol(r.cols[k].value, _sample, r.fade);
      }
    }
    // current accent: the palette colour at the cycle head (ink-blue at t = 0)
    samplePalette(cycle, _sample);
    U.uTrailColor.value.set(_sample[0], _sample[1], _sample[2]);
    // slow background washes that cycle through the stop palette
    samplePalette(cycle + 0.06, _sample);
    softPaperCol(U.uWashA.value, _sample, 0.42);
    samplePalette(cycle + 0.38, _sample);
    softPaperCol(U.uWashB.value, _sample, 0.46);
    samplePalette(cycle + 0.70, _sample);
    softPaperCol(U.uWashC.value, _sample, 0.48);
  }

  function emitTrail(cx, cy, sp) {
    const dx = (cx - lastTrailX) * aspect;
    const dy = cy - lastTrailY;
    const dist = Math.hypot(dx, dy);
    if (!trailHas) {
      trailHas = true;
      lastTrailX = cx;
      lastTrailY = cy;
      return;
    }
    if (dist < 0.022 && !(dist > 0.008 && sp > 0.35)) return;
    const slot = trail[trailCursor];
    trailCursor = (trailCursor + 1) % TRAIL_N;
    slot.x = cx;
    slot.y = cy;
    slot.vx = clamp(dx / Math.max(dist, 1e-4), -1, 1) * Math.min(sp, 2.2);
    slot.vy = clamp(dy / Math.max(dist, 1e-4), -1, 1) * Math.min(sp, 2.2);
    slot.radius = 0.084 + Math.min(sp, 2.5) * 0.020;
    slot.life = 1;
    slot.strength = clamp(0.56 + sp * 0.40, 0.56, 1.0);
    lastTrailX = cx;
    lastTrailY = cy;
  }

  // Pick the ribbon whose projected screen band is nearest the press point.
  function pickRibbonAt(nx, ny) {
    let hitIdx = -1;
    let hitU = 0;
    let bestScore = Infinity;
    camera.updateMatrixWorld();
    for (let r = 0; r < activeRibbons; r++) {
      const rib = ribbons[r];
      for (let s = 0; s <= PICK_SAMPLES; s++) {
        const u = s / PICK_SAMPLES;
        flowPointAt(rib, u, motionTime, amp, fitX, _fp);
        _pv.set(_fp[0], _fp[1], _fp[2]).project(camera);
        _pickPts[s * 2] = _pv.x;
        _pickPts[s * 2 + 1] = _pv.y;
      }
      const halfW = (rib.width * 0.42) / 3.64;
      const bandTol = 0.07 + halfW;
      for (let s = 0; s < PICK_SAMPLES; s++) {
        const ax = _pickPts[s * 2];
        const ay = _pickPts[s * 2 + 1];
        const bx = _pickPts[s * 2 + 2];
        const by = _pickPts[s * 2 + 3];
        const ex = (bx - ax) * aspect;
        const ey = by - ay;
        const px = (nx - ax) * aspect;
        const py = ny - ay;
        const len2 = ex * ex + ey * ey;
        const tSeg = len2 > 1e-9 ? clamp((px * ex + py * ey) / len2, 0, 1) : 0;
        const ddx = px - ex * tSeg;
        const ddy = py - ey * tSeg;
        const dist = Math.hypot(ddx, ddy);
        if (dist < bandTol && dist - halfW < bestScore) {
          bestScore = dist - halfW;
          hitIdx = r;
          hitU = (s + tSeg) / PICK_SAMPLES;
        }
      }
    }
    if (hitIdx < 0) return null;
    const rib = ribbons[hitIdx];
    const t1 = smoothstep(0.0, 0.55, hitU);
    const t2 = smoothstep(0.42, 1.0, hitU);
    const r0 = lerp(lerp(rib.baseA[0], rib.baseB[0], t1), rib.baseC[0], t2);
    const g0 = lerp(lerp(rib.baseA[1], rib.baseB[1], t1), rib.baseC[1], t2);
    const b0 = lerp(lerp(rib.baseA[2], rib.baseB[2], t1), rib.baseC[2], t2);
    return [r0, g0, b0];
  }

  function pointerMove(nx, ny, vx, vy) {
    moves += 1;
    const cx = clamp(Number.isFinite(nx) ? nx : 0, -1.4, 1.4);
    const cy = clamp(Number.isFinite(ny) ? ny : 0, -1.4, 1.4);
    pointerNx = cx;
    pointerNy = cy;
    pointerActive = true;
    const sp = Math.hypot(Number(vx) || 0, Number(vy) || 0);
    if (sp > pointerSpeed) pointerSpeed = sp;
    emitTrail(cx, cy, sp);
  }

  function pointerLeave() {
    pointerActive = false;
    pointerSpeed = 0;
    trailHas = false;
  }

  function pointerPress(nx, ny) {
    presses += 1;
    blooms += 1;
    const cx = clamp(Number.isFinite(nx) ? nx : 0, -1.4, 1.4);
    const cy = clamp(Number.isFinite(ny) ? ny : 0, -1.4, 1.4);

    const hitTint = pickRibbonAt(cx, cy);
    let tr;
    let tg;
    let tb;
    if (hitTint) {
      tr = hitTint[0];
      tg = hitTint[1];
      tb = hitTint[2];
    } else {
      tr = U.uTrailColor.value.x;
      tg = U.uTrailColor.value.y;
      tb = U.uTrailColor.value.z;
    }
    lastBloomColor = rgbToHex(tr, tg, tb);

    // slot: first inactive, else the most advanced bloom
    let target = bloomSlots[0];
    let bestProg = -1;
    for (let i = 0; i < BLOOM_N; i++) {
      const b = bloomSlots[i];
      if (!b.active) {
        target = b;
        break;
      }
      if (b.progress > bestProg) {
        bestProg = b.progress;
        target = b;
      }
    }
    target.active = true;
    target.x = cx;
    target.y = cy;
    target.progress = 0;
    target.strength = hitTint ? 0.95 : 0.82;
    target.maxRadius = 0.44;
    target.seed = (blooms * 0.6180339887) % 1;
    target.colour[0] = tr;
    target.colour[1] = tg;
    target.colour[2] = tb;

    rippleAge = 0;
    rippleNx = cx;
    rippleNy = cy;
    rippleStrength = hitTint ? 0.95 : 0.78;
  }

  function wheel(delta, _nx, _ny) {
    wheels += 1;
    if (isReduced()) {
      wheelTarget = 0;
      return;
    }
    const d = clamp(Number.isFinite(delta) ? delta : 0, -1, 1);
    wheelTarget = clamp(wheelTarget + d * 0.55, -1.6, 2.4);
  }

  function enter() {
    entered = true;
  }

  function resize(w, h, dprArg, q) {
    width = Math.max(1, Number(w) || width);
    height = Math.max(1, Number(h) || height);
    if (Number.isFinite(dprArg) && dprArg > 0) dpr = dprArg;
    if (Number.isFinite(q)) quality = clamp(Math.round(q), 0, 2);
    env.width = width;
    env.height = height;
    env.dpr = dpr;
    env.quality = quality;
    syncLayout();
    applyCounts(isReduced());
    update(0, null);
    scene.updateMatrixWorld(true);
  }

  function setQuality(q) {
    if (!Number.isFinite(q)) return;
    quality = clamp(Math.round(q), 0, 2);
    env.quality = quality;
    applyCounts(isReduced());
  }

  function diagnostics() {
    return {
      id: 'silentink',
      presses,
      moves,
      wheels,
      blooms,
      ribbons: activeRibbons,
      lastBloomColor,
      reduced: isReduced(),
      quality,
    };
  }

  function update(dtArg, elapsedArg) {
    const dt = clamp(Number.isFinite(dtArg) ? dtArg : 0, 0, 0.05);
    elapsed = Number.isFinite(elapsedArg) ? elapsedArg : elapsed + dt;

    const reduced = isReduced();
    if (reduced !== lastReduced) applyCounts(reduced);

    const ampTarget = reduced ? 0.5 : 1;
    const speedTarget = reduced ? 0.5 : 1;
    const calmTarget = reduced ? 1 : 0;
    if (!initialized) {
      initialized = true;
      amp = ampTarget;
      speed = speedTarget;
      calm = calmTarget;
    }
    amp = easeTo(amp, ampTarget, 3.2, dt);
    speed = easeTo(speed, speedTarget, 3.2, dt);
    calm = easeTo(calm, calmTarget, 3.2, dt);
    // Eased rate accumulation: toggling calm motion changes rate/amplitude, never phase.
    motionTime += dt * speed;
    const warpOn = 1 - calm;
    const wakeScale = lerp(1, 0.22, calm);
    const bloomRate = lerp(1, 0.58, calm);
    const bloomSize = lerp(1, 0.58, calm);

    intro = easeTo(intro, entered ? 1 : 0, 1.8, dt);
    const introMix = 0.86 + 0.14 * intro;

    // ---- pointer smoothing ----
    smoothActive = easeTo(smoothActive, pointerActive ? 1 : 0, 3.4, dt);
    smoothNx = damp(smoothNx, pointerNx, 16, dt);
    smoothNy = damp(smoothNy, pointerNy, 16, dt);
    pointerSpeed = damp(pointerSpeed, 0, 3.4, dt);

    // ---- camera: eased wheel dolly, gentle pointer sway, zero under calm ----
    if (reduced) wheelTarget = 0;
    wheelEased = easeTo(wheelEased, wheelTarget, 2.4, dt);
    const swayTX = pointerActive && !reduced ? pointerNx * 0.32 : 0;
    const swayTY = pointerActive && !reduced ? pointerNy * 0.20 : 0;
    camSwayX = easeTo(camSwayX, swayTX, 2.0, dt);
    camSwayY = easeTo(camSwayY, swayTY, 2.0, dt);
    camera.position.set(camSwayX, camSwayY, BASE_Z - wheelEased);
    camera.lookAt(camSwayX * 0.42, camSwayY * 0.42, 0);
    camera.updateMatrixWorld();

    // ---- palette cycle ----
    updatePalette(motionTime / COLOR_PERIOD);

    // ---- shared uniforms ----
    U.uTime.value = motionTime;
    U.uAmp.value = amp;
    U.uCalm.value = calm;
    U.uWarp.value = warpOn;
    U.uIntro.value = introMix;
    U.uPointer.value.set(smoothNx, smoothNy);
    U.uPointerActive.value = smoothActive;

    // ---- ripple (ribbon response to latest press) ----
    if (rippleAge >= 0) {
      rippleAge += dt * lerp(1, 0.65, calm);
      if (rippleAge > RIPPLE_LIFE) {
        rippleAge = -1;
        U.uRipple.value.set(0, 0, 0, 0);
      } else {
        const rp = rippleAge * 0.46;
        const k = clamp(1 - rippleAge / RIPPLE_LIFE, 0, 1);
        U.uRipple.value.set(rippleNx, rippleNy, rp, k * k * rippleStrength);
      }
    }

    // ---- trail (colour touch + bokeh wake) ----
    let anyTrail = false;
    let trailTop = 0;
    for (let i = 0; i < TRAIL_N; i++) {
      const tr = trail[i];
      if (tr.life > 0) {
        tr.life -= dt / TRAIL_LIFE;
        if (tr.life <= 0) {
          tr.life = 0;
          trailVec4[i].set(0, 0, 0, 0);
        } else {
          tr.x += tr.vx * dt * 0.075;
          tr.y += tr.vy * dt * 0.075;
          tr.radius += dt * 0.060;
          const fade = Math.pow(tr.life, 1.15);
          trailVec4[i].set(tr.x, tr.y, tr.radius, tr.strength * fade * wakeScale);
          anyTrail = true;
          if (i + 1 > trailTop) trailTop = i + 1;
        }
      }
    }
    trailMat.uniforms.uTrailCount.value = trailTop;
    trailLayer.visible = anyTrail;

    // ---- ink blooms ----
    let bloomTop = 0;
    for (let i = 0; i < BLOOM_N; i++) {
      const b = bloomSlots[i];
      if (b.active) {
        b.progress += (dt * bloomRate) / BLOOM_DURATION;
        if (b.progress >= 1) {
          b.active = false;
          b.progress = 1;
          bloomAVec4[i].set(0, 0, 1, 0);
        } else {
          bloomAVec4[i].set(b.x, b.y, b.progress, b.strength);
          bloomBVec3[i].set(b.colour[0], b.colour[1], b.colour[2]);
          bloomCVec4[i].set(b.maxRadius * bloomSize, b.seed, 0, 0);
          if (i + 1 > bloomTop) bloomTop = i + 1;
        }
      }
    }
    bloomMat.uniforms.uBloomCount.value = bloomTop;
    bloomLayer.visible = bloomTop > 0;
  }

  function dispose() {
    for (const resource of disposables) {
      if (resource && typeof resource.dispose === 'function') resource.dispose();
    }
    disposables.clear();
    ribbons.length = 0;
    trail.length = 0;
    bloomSlots.length = 0;
    for (let i = 0; i < TRAIL_N; i++) trailVec4[i].set(0, 0, 0, 0);
    for (let i = 0; i < BLOOM_N; i++) {
      bloomAVec4[i].set(0, 0, 1, 0);
      bloomBVec3[i].set(0, 0, 0);
      bloomCVec4[i].set(0, 0, 0, 0);
    }
    scene.clear();
  }

  resize(width0, height0, dpr, quality);

  return {
    scene,
    camera,
    enter,
    update,
    resize,
    setQuality,
    pointerMove,
    pointerPress,
    pointerLeave,
    wheel,
    diagnostics,
    dispose,
    palette: { hue: '#8FB3B8', veil: ['#EFE9DC', '#7C93AE'] },
  };
}
