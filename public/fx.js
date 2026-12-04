/*
 * ReSkilled visual effects.
 *
 * 1. Shader field: a full-page animated gradient, ported from the plane
 *    "positionMix" shader in ruucm/shadergradient (MIT).
 * 2. Liquid glass: the refraction model (rounded-rect distance, edge and rim
 *    falloff, ripple, gradient tint) from dashersw/liquid-glass-js (MIT),
 *    drawn inside the field shader for every element marked data-glass,
 *    so no page screenshots (html2canvas) are needed.
 * 3. Liquid wordmark: the liquid-metal logo shader from
 *    collidingScopes/liquid-logo (MIT), fed with the ReSkilled wordmark.
 *
 * Everything degrades to plain CSS when WebGL is unavailable, and holds a
 * still frame when the visitor prefers reduced motion.
 */
(function () {
    'use strict';

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const root = document.documentElement;
    const MAX_GLASS = 16;

    function compile(gl, vsSrc, fsSrc) {
        const make = (type, src) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, src); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn(gl.getShaderInfoLog(s)); return null; }
            return s;
        };
        const vs = make(gl.VERTEX_SHADER, vsSrc), fs = make(gl.FRAGMENT_SHADER, fsSrc);
        if (!vs || !fs) return null;
        const p = gl.createProgram();
        gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(p)); return null; }
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(p, 'a_position');
        gl.useProgram(p);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        return p;
    }
    const VERT = 'attribute vec2 a_position; void main(){ gl_Position = vec4(a_position, 0.0, 1.0); }';

    /* Classic periodic 3D noise, as used by shadergradient. */
    const CNOISE = `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
vec3 fade(vec3 t){return t*t*t*(t*(t*6.0-15.0)+10.0);}
float cnoise(vec3 P){
  vec3 Pi0=floor(P),Pi1=Pi0+vec3(1.0);Pi0=mod289(Pi0);Pi1=mod289(Pi1);
  vec3 Pf0=fract(P),Pf1=Pf0-vec3(1.0);
  vec4 ix=vec4(Pi0.x,Pi1.x,Pi0.x,Pi1.x),iy=vec4(Pi0.yy,Pi1.yy),iz0=Pi0.zzzz,iz1=Pi1.zzzz;
  vec4 ixy=permute(permute(ix)+iy),ixy0=permute(ixy+iz0),ixy1=permute(ixy+iz1);
  vec4 gx0=ixy0*(1.0/7.0),gy0=fract(floor(gx0)*(1.0/7.0))-0.5;gx0=fract(gx0);
  vec4 gz0=vec4(0.5)-abs(gx0)-abs(gy0),sz0=step(gz0,vec4(0.0));
  gx0-=sz0*(step(0.0,gx0)-0.5);gy0-=sz0*(step(0.0,gy0)-0.5);
  vec4 gx1=ixy1*(1.0/7.0),gy1=fract(floor(gx1)*(1.0/7.0))-0.5;gx1=fract(gx1);
  vec4 gz1=vec4(0.5)-abs(gx1)-abs(gy1),sz1=step(gz1,vec4(0.0));
  gx1-=sz1*(step(0.0,gx1)-0.5);gy1-=sz1*(step(0.0,gy1)-0.5);
  vec3 g000=vec3(gx0.x,gy0.x,gz0.x),g100=vec3(gx0.y,gy0.y,gz0.y),g010=vec3(gx0.z,gy0.z,gz0.z),g110=vec3(gx0.w,gy0.w,gz0.w);
  vec3 g001=vec3(gx1.x,gy1.x,gz1.x),g101=vec3(gx1.y,gy1.y,gz1.y),g011=vec3(gx1.z,gy1.z,gz1.z),g111=vec3(gx1.w,gy1.w,gz1.w);
  vec4 norm0=taylorInvSqrt(vec4(dot(g000,g000),dot(g010,g010),dot(g100,g100),dot(g110,g110)));
  g000*=norm0.x;g010*=norm0.y;g100*=norm0.z;g110*=norm0.w;
  vec4 norm1=taylorInvSqrt(vec4(dot(g001,g001),dot(g011,g011),dot(g101,g101),dot(g111,g111)));
  g001*=norm1.x;g011*=norm1.y;g101*=norm1.z;g111*=norm1.w;
  float n000=dot(g000,Pf0),n100=dot(g100,vec3(Pf1.x,Pf0.yz)),n010=dot(g010,vec3(Pf0.x,Pf1.y,Pf0.z)),n110=dot(g110,vec3(Pf1.xy,Pf0.z));
  float n001=dot(g001,vec3(Pf0.xy,Pf1.z)),n101=dot(g101,vec3(Pf1.x,Pf0.y,Pf1.z)),n011=dot(g011,vec3(Pf0.x,Pf1.yz)),n111=dot(g111,Pf1);
  vec3 f=fade(Pf0);
  vec4 n_z=mix(vec4(n000,n100,n010,n110),vec4(n001,n101,n011,n111),f.z);
  vec2 n_yz=mix(n_z.xy,n_z.zw,f.y);
  return 2.2*mix(n_yz.x,n_yz.y,f.x);
}`;

    /* ---------------- Shader field + liquid glass ---------------- */
    const FIELD_FRAG = `
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform float u_scale;
uniform float u_dim;
uniform float u_intro;
uniform float u_hero;
uniform int u_count;
uniform vec4 u_rects[${MAX_GLASS}];
uniform float u_radii[${MAX_GLASS}];
${CNOISE}

const vec3 INK  = vec3(0.063, 0.055, 0.122);
const vec3 IRIS = vec3(0.290, 0.215, 0.760);
const vec3 ROSE = vec3(0.560, 0.150, 0.360);
const vec3 MARI = vec3(0.950, 0.610, 0.200);

// The displaced-plane colour mix from shadergradient, flattened to 2D:
// height comes from layered noise, colour from position plus height.
vec3 fieldAt(vec2 px){
  vec2 uv = px / u_res;
  vec2 p = vec2(uv.x * u_res.x / u_res.y, uv.y);
  float t = u_time * 0.055;
  float n1 = cnoise(vec3(p * 1.05, t));
  float n2 = cnoise(vec3(p * 2.4 + n1 * 0.45, t * 1.3 + 7.0));
  float h = n1 * 0.78 + n2 * 0.32;

  vec3 col = INK;
  col = mix(col, IRIS, smoothstep(-0.45, 0.9, h + (uv.y - 0.5) * 0.8) * 0.75);
  col = mix(col, ROSE, smoothstep(0.05, 0.95, h * 0.9 + uv.x * 0.45 - 0.15) * 0.6);
  col = mix(col, MARI, smoothstep(0.35, 1.05, h * 0.9 + uv.y * 0.45 + uv.x * 0.3 - 0.35) * 0.8);

  // soft "lighting" across the displaced surface
  float shade = 0.80 + 0.32 * cnoise(vec3(p * 0.7 + 3.0, t * 0.6));
  col *= shade;

  // brighter at the top of the page, calmer where people read
  float lift = smoothstep(-0.15, 1.05, uv.y);
  // Full colour behind the hero; below it (and on other pages) the field goes quiet.
  float strength = mix(0.42, 1.0, lift) * mix(0.2, 1.0, (1.0 - u_dim) * u_hero) * u_intro;
  return mix(INK, col, strength);
}

float sdRound(vec2 q, vec2 b, float r){
  vec2 d = abs(q) - b + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}

float grain(vec2 c){ return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }

void main(){
  vec2 px = gl_FragCoord.xy;
  vec3 col = fieldAt(px);

  for (int i = 0; i < ${MAX_GLASS}; i++){
    if (i >= u_count) break;
    vec4 R = u_rects[i];
    float rad = u_radii[i];
    vec2 q = px - R.xy;
    float d = sdRound(q, R.zw, rad);
    if (d < 1.5){
      vec2 g = vec2(sdRound(q + vec2(1.0, 0.0), R.zw, rad) - sdRound(q - vec2(1.0, 0.0), R.zw, rad),
                    sdRound(q + vec2(0.0, 1.0), R.zw, rad) - sdRound(q - vec2(0.0, 1.0), R.zw, rad));
      vec2 nrm = normalize(g + 1e-5);
      float dist = max(-d, 0.0) / u_scale;            // css px from the edge
      float edgeI = exp(-dist / 14.0);
      float rimI  = exp(-dist / 3.0);
      float baseI = 1.0 - exp(-dist / 60.0);

      // refraction: pull the field inward near the edge (lens), ripple along the rim
      vec2 off = -nrm * (edgeI * 26.0 + rimI * 9.0 + baseI * 3.0);
      off += vec2(-nrm.y, nrm.x) * sin(dist * 0.9) * rimI * 3.0;
      off *= u_scale;

      // small frosted blur
      vec3 gc = fieldAt(px + off) * 0.5
              + fieldAt(px + off + vec2(10.0, 7.0) * u_scale) * 0.25
              + fieldAt(px + off - vec2(8.0, 10.0) * u_scale) * 0.25;

      // vertical tint, as in liquid-glass-js (top lighter than bottom)
      float vy = clamp((px.y - (R.y - R.w)) / (2.0 * R.w), 0.0, 1.0);
      gc = mix(gc * 0.74, vec3(0.93, 0.92, 1.0), 0.035 + 0.045 * vy);

      // rim light: bright along the upper-left, faint along the lower-right
      float hi = pow(max(dot(nrm, normalize(vec2(-0.5, 0.86))), 0.0), 2.0);
      float lo = pow(max(dot(nrm, normalize(vec2(0.5, -0.86))), 0.0), 3.0);
      gc += vec3(1.0, 0.96, 0.9) * rimI * (hi * 0.55 + lo * 0.16);
      gc += vec3(0.6, 0.55, 1.0) * edgeI * 0.05;

      float mask = 1.0 - smoothstep(-0.8, 0.8, d);
      col = mix(col, gc, mask);
      break;
    }
  }

  col += (grain(px + fract(u_time) * 61.0) - 0.5) * 0.008; // dither only, prevents banding
  gl_FragColor = vec4(col, 1.0);
}`;

    let introValue = reduceMotion ? 1 : 0;
    const startTime = performance.now();

    function initField() {
        const canvas = document.getElementById('field');
        if (!canvas) return null;
        const gl = canvas.getContext('webgl', { antialias: false, alpha: false, depth: false, powerPreference: 'low-power' });
        if (!gl) return null;
        const prog = compile(gl, VERT, FIELD_FRAG);
        if (!prog) return null;
        const U = n => gl.getUniformLocation(prog, n);
        const loc = { res: U('u_res'), time: U('u_time'), scale: U('u_scale'), dim: U('u_dim'), intro: U('u_intro'), hero: U('u_hero'), count: U('u_count'), rects: U('u_rects'), radii: U('u_radii') };
        const rectData = new Float32Array(MAX_GLASS * 4), radData = new Float32Array(MAX_GLASS);
        let radiusCache = new WeakMap();
        let scale = 1, W = 0, H = 0;

        // Size from the canvas itself, not window.innerHeight: on phones the visible
        // height changes as the address bar slides, and the two can disagree.
        let cssH = window.innerHeight;
        function resize() {
            const box = canvas.getBoundingClientRect();
            const vw = box.width || window.innerWidth, vh = box.height || window.innerHeight;
            cssH = vh;
            const small = vw < 760;
            scale = Math.min(window.devicePixelRatio || 1, 2) * (small ? 0.5 : 0.6);
            W = Math.max(1, Math.round(vw * scale)); H = Math.max(1, Math.round(vh * scale));
            if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
            gl.viewport(0, 0, W, H);
        }

        function collectGlass(vh) {
            let n = 0;
            const modalOpen = document.querySelector('.modal-bg.open');
            if (modalOpen) return 0;
            const nodes = document.querySelectorAll('[data-glass]');
            for (const el of nodes) {
                if (n >= MAX_GLASS) break;
                const r = el.getBoundingClientRect();
                if (!r.width || !r.height || r.bottom < -40 || r.top > vh + 40) continue;
                if (el.closest('[hidden]') || el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue;
                let rad = radiusCache.get(el);
                if (rad === undefined) { rad = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0; radiusCache.set(el, rad); }
                rad = Math.min(rad, r.height / 2, r.width / 2);
                rectData[n * 4] = (r.left + r.width / 2) * scale;
                rectData[n * 4 + 1] = (vh - (r.top + r.height / 2)) * scale;
                rectData[n * 4 + 2] = r.width / 2 * scale;
                rectData[n * 4 + 3] = r.height / 2 * scale;
                radData[n] = rad * scale;
                n++;
            }
            return n;
        }

        function draw(now) {
            if (Math.abs(canvas.getBoundingClientRect().height - cssH) > 1) resize();
            const vh = cssH;
            const count = collectGlass(vh);
            const t = reduceMotion ? 12.0 : (now - startTime) / 1000 + 12.0;
            gl.uniform2f(loc.res, W, H);
            gl.uniform1f(loc.time, t);
            gl.uniform1f(loc.scale, scale);
            gl.uniform1f(loc.dim, Math.min(1, window.scrollY / (vh * 0.9)));
            gl.uniform1f(loc.intro, 0.35 + 0.65 * introValue);
            const home = document.getElementById('page1');
            gl.uniform1f(loc.hero, home && home.style.display !== 'none' ? 1.0 : 0.45);
            gl.uniform1i(loc.count, count);
            gl.uniform4fv(loc.rects, rectData);
            gl.uniform1fv(loc.radii, radData);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
        }

        // Border radii can change at breakpoints, so re-read them after a resize.
        window.addEventListener('resize', () => { radiusCache = new WeakMap(); resize(); });
        resize();
        return { draw };
    }

    /* ---------------- Liquid wordmark ---------------- */
    const LOGO_FRAG = `
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_reveal;
uniform sampler2D u_logoTexture;

const float SPEED = 0.42;
const float ITER = 13.0;
const float SCALE = 2.9;
const float DOT_FACTOR = 0.05;
const float DOT_MULT = 0.32;
const float V_OFFSET = 5.6;
const float INTENSITY = 0.11;
const float EXP_FACTOR = 0.35;
const vec3  COLOR_FACTORS = vec3(1.35, 0.55, -0.35);
const float COLOR_SHIFT = 0.55;
const float NOISE_INTENSITY = 0.8;
const float INTERACT = 0.45;

float random(vec2 st){ return fract(sin(dot(st.xy, vec2(12.9898, 78.233))) * 43758.5453123); }
vec3 m289(vec3 x){ return x - floor(x * (1.0/289.0)) * 289.0; }
vec4 m289(vec4 x){ return x - floor(x * (1.0/289.0)) * 289.0; }
vec4 perm(vec4 x){ return m289(((x*34.0)+1.0)*x); }
vec4 tis(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0); const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy)); vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz); vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy); vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx; vec3 x2 = x0 - i2 + C.yyy; vec3 x3 = x0 - D.yyy;
  i = m289(i);
  vec4 p = perm(perm(perm(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857; vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z); vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy; vec4 y = y_ * ns.x + ns.yyyy; vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy); vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0)*2.0 + 1.0; vec4 s1 = floor(b1)*2.0 + 1.0; vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy; vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x); vec3 p1 = vec3(a0.zw, h.y); vec3 p2 = vec3(a1.xy, h.z); vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = tis(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0); m = m * m;
  return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
float detectEdges(vec2 uv, float threshold){
  float dx = 1.0 / u_resolution.x, dy = 1.0 / u_resolution.y;
  vec4 c = texture2D(u_logoTexture, uv);
  float diff = length(c - texture2D(u_logoTexture, uv - vec2(dx, 0.0))) + length(c - texture2D(u_logoTexture, uv + vec2(dx, 0.0)))
             + length(c - texture2D(u_logoTexture, uv - vec2(0.0, dy))) + length(c - texture2D(u_logoTexture, uv + vec2(0.0, dy)));
  return smoothstep(0.0, threshold, diff);
}
void main(){
  vec2 r = u_resolution; vec2 FC = gl_FragCoord.xy;
  float time = u_time * SPEED;
  vec2 uv = FC / r;
  vec2 logoUV = vec2(uv.x, 1.0 - uv.y);
  vec4 logoColor = texture2D(u_logoTexture, logoUV);
  float logoAlpha = logoColor.a;
  if (logoAlpha <= 0.02) { gl_FragColor = vec4(0.0); return; }

  // pour-in reveal: a noisy front that sweeps left to right
  float front = u_reveal * 1.35 - (uv.x * 1.0 + snoise(vec3(uv * vec2(3.0, 5.0), 1.7)) * 0.12);
  float reveal = smoothstep(0.0, 0.14, front);
  if (reveal <= 0.0) { gl_FragColor = vec4(0.0); return; }

  float edge = detectEdges(logoUV, 0.2) * INTERACT;
  // The original tool runs on a square canvas; a wordmark is wide, so the
  // pattern is laid out across the width instead of the height.
  vec2 p = (FC * 2.0 - r) / r.x * 1.6;
  vec2 l = vec2(0.0);
  float dotP = dot(p, p);
  l.x += abs(DOT_FACTOR - dotP) * DOT_MULT;
  float edgeInfluence = edge * 20.0;
  vec2 v = p * (1.0 - l.x) / SCALE;
  v += vec2(sin(edge * 10.0), cos(edge * 8.0)) * edgeInfluence;
  float flowNoise = snoise(vec3(p * 2.0, time * 0.15)) * NOISE_INTENSITY;
  v += vec2(flowNoise, flowNoise * 0.7);
  vec4 o = vec4(0.0);
  for (float i = 0.0; i < 16.0; i++){
    if (i >= ITER) break;
    float idx = i + 1.0;
    vec2 offset = cos(v.yx * idx + vec2(0.0, idx) + time) / idx + V_OFFSET;
    if (edge > 0.1) offset *= 1.0 + edge * 4.0;
    v += offset;
    o += (sin(vec4(v.x, v.y, v.y, v.x)) + 1.0) * abs(v.x - v.y) * INTENSITY;
  }
  o = o.wxyz * COLOR_SHIFT + o * (1.0 - COLOR_SHIFT);
  vec4 expPy = exp(p.y * vec4(COLOR_FACTORS, 0.0));
  float expLx = exp(-EXP_FACTOR * l.x);
  vec4 ratio = expPy * expLx / o;
  vec4 e2 = exp(2.0 * ratio);
  o = (e2 - 1.0) / (e2 + 1.0);
  o += vec4(random(FC / 1.5 + time * 0.0004) * 0.03 - 0.015);
  o = clamp(o, 0.0, 1.0);
  // Map the metal's brightness onto the ReSkilled palette:
  // iris in the shadows, rose through the midtones, marigold and cream on top.
  float lum = pow(clamp(dot(o.rgb, vec3(0.3, 0.5, 0.2)), 0.0, 1.0), 1.6);
  vec3 c = mix(vec3(0.16, 0.12, 0.42), vec3(0.55, 0.42, 1.00), smoothstep(0.0, 0.45, lum));
  c = mix(c, vec3(0.90, 0.38, 0.55), smoothstep(0.3, 0.7, lum));
  c = mix(c, vec3(0.96, 0.69, 0.24), smoothstep(0.55, 0.88, lum));
  c = mix(c, vec3(1.00, 0.95, 0.86), smoothstep(0.86, 1.05, lum));
  float highlight = pow(0.5 + 0.5 * sin(edge * 6.0), 8.0) * edge;
  c += highlight * vec3(0.4, 0.3, 0.5);
  c += pow(edge * 1.2, 4.0) * vec3(0.9, 0.85, 1.0);
  float a = logoAlpha * reveal;
  gl_FragColor = vec4(c * a, a);
}`;

    function initWordmark() {
        const holder = document.getElementById('heroMark');
        const canvas = document.getElementById('heroMarkCanvas');
        if (!holder || !canvas) return null;
        const gl = canvas.getContext('webgl', { antialias: false, premultipliedAlpha: true, alpha: true });
        if (!gl) return null;
        const prog = compile(gl, VERT, LOGO_FRAG);
        if (!prog) return null;
        const U = n => gl.getUniformLocation(prog, n);
        const loc = { res: U('u_resolution'), time: U('u_time'), reveal: U('u_reveal'), tex: U('u_logoTexture') };
        const tex = gl.createTexture();
        const text = canvas.dataset.text || 'ReSkilled';
        const mask = document.createElement('canvas');
        let W = 0, H = 0, builtFor = 0;

        function build() {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const cssW = holder.clientWidth || 600;
            builtFor = holder.clientWidth;
            const font = getComputedStyle(holder).fontFamily || 'sans-serif';
            const ctx = mask.getContext('2d');
            // Fit the word to the holder's width.
            let size = 200;
            ctx.font = `800 ${size}px ${font}`;
            const m = ctx.measureText(text);
            size = size * (cssW * 0.985) / m.width;
            const cssH = Math.ceil(size * 1.02);
            holder.style.height = cssH + 'px';
            W = Math.round(cssW * dpr); H = Math.round(cssH * dpr);
            canvas.width = W; canvas.height = H;
            mask.width = W; mask.height = H;
            ctx.clearRect(0, 0, W, H);
            ctx.font = `800 ${size * dpr}px ${font}`;
            ctx.fillStyle = '#fff';
            ctx.textBaseline = 'alphabetic';
            ctx.fillText(text, (cssW * 0.0075) * dpr, H * 0.80);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.viewport(0, 0, W, H);
        }

        function draw(now) {
            if (holder.clientWidth && Math.abs(holder.clientWidth - builtFor) > 1) build();
            gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
            gl.uniform2f(loc.res, W, H);
            gl.uniform1f(loc.time, reduceMotion ? 8.0 : (now - startTime) / 1000 + 8.0);
            gl.uniform1f(loc.reveal, introValue);
            gl.uniform1i(loc.tex, 0);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
        }

        let visible = true;
        if ('IntersectionObserver' in window) {
            new IntersectionObserver(es => { visible = es[0].isIntersecting; }).observe(holder);
        }
        let resizeTimer;
        window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(build, 120); });
        build();
        holder.classList.add('is-live');
        return { draw, build, isVisible: () => visible && holder.offsetParent !== null };
    }

    /* ---------------- Orchestration ---------------- */
    function start() {
        const field = initField();
        if (!field) root.classList.add('no-gl');
        let mark = null;
        const fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
        fontsReady.then(() => { mark = initWordmark(); if (reduceMotion) frame(performance.now()); });

        // One orchestrated moment: the page lifts out of ink and the wordmark pours in.
        const INTRO_MS = 1900;
        const ease = x => 1 - Math.pow(1 - x, 3);

        let lastScroll = 0, lastDraw = 0;
        window.addEventListener('scroll', () => { lastScroll = performance.now(); if (reduceMotion) requestAnimationFrame(frame); }, { passive: true });
        window.addEventListener('resize', () => { if (reduceMotion) requestAnimationFrame(frame); });
        document.addEventListener('click', () => { if (reduceMotion) setTimeout(() => requestAnimationFrame(frame), 50); });

        function frame(now) {
            if (!reduceMotion) introValue = ease(Math.min(1, (now - startTime) / INTRO_MS));
            // Render every frame while scrolling (glass must track its element);
            // otherwise ~30fps is plenty for a slow gradient.
            const busy = now - lastScroll < 250 || introValue < 1;
            if (reduceMotion || busy || now - lastDraw > 32) {
                if (!document.hidden) {
                    if (field) field.draw(now);
                    if (mark && mark.isVisible()) mark.draw(now);
                }
                lastDraw = now;
            }
            if (!reduceMotion) requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
        window.ReSkilledFx = { redraw: () => requestAnimationFrame(frame) };
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
