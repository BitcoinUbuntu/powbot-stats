/* The robot, live in a web page. Needs robot-model.js (made by export_web.py) loaded first. No other library.

     const robot = await startRobot(canvas);      null if this browser can't show him
     robot.play("wink");      one of robot.acts, or robot.setAuto(false) to stop the random ones
     robot.stand("phone");    "phone" (as drawn, holding his phone) or "standing" (hands free)

   He is drawn with WebGL 2 in the same cartoon look as the Blender renders: flat tones, one light with hard shadows,
   ink shells, and a thick line round the whole figure. */
"use strict";

/* Undo the packing done by export_web.py, once. Every point becomes 16 bytes: position (3 x 16 bits), normal and way to
   the ink shell (6 x 8 bits), tone, 3 spare; every other shape 12 bytes a point. */
async function unpackRobot(model) {
  const zipped = Uint8Array.from(atob(model.data), c => c.charCodeAt(0));
  const bytes = new Uint8Array(await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const take = {}; let from = 0;
  for (const [kind, count] of Object.entries(model.streams)) {
    const low = from; let i = 0; from += 2 * count;
    take[kind] = () => { const v = bytes[low + i] | bytes[low + count + i++] << 8; return v & 1 ? -(v + 1) / 2 : v / 2; };
  }
  const { place, normal, shell, wave } = model.fine, toWhole = [place / model.scale * 32767, normal, shell];
  let size = 0; const room = n => { const at = size; size += n + 3 & ~3; return at; };
  for (const m of model.meshes) {
    m.vertices = room(m.count * 16); m.index = [room(m.corners * 2), m.corners];
    if (m.shapes) m.shapes = Object.fromEntries(m.shapes.map(name => [name, room(m.count * 12)]));
  }
  const data = new ArrayBuffer(size);
  for (const m of model.meshes) {
    // The triangles come first: they say from which point each new point is measured
    const index = new Uint16Array(data, m.index[0], m.corners), near = new Int32Array(m.count); let known = 0, last = -1;
    for (let c = 0; c < m.corners; c += 3) for (let k = 0, here = -1; k < 3; k++) {
      const back = take.corner(), v = back ? known - back : known++;
      if (!back) near[v] = here >= 0 ? here : last;
      index[c + k] = here = last = v;
    }
    const steps = kind => {
      const rows = new Int32Array(m.count * 9);
      for (let c = 0; c < 9; c++) for (let v = 0; v < m.count; v++) rows[v * 9 + c] = take[kind + c]() + (near[v] < 0 ? 0 : rows[near[v] * 9 + c]);
      return rows;
    };
    const drawn = steps("point"), write = (at, stride, rows, add) => {
      const out = new DataView(data, at, m.count * stride);
      for (let v = 0; v < m.count; v++) for (let c = 0; c < 9; c++) {
        const whole = Math.round((rows[v * 9 + c] + (add ? add[v * 9 + c] : 0)) * toWhole[c / 3 | 0]);
        if (c < 3) out.setInt16(v * stride + c * 2, whole, true); else out.setInt8(v * stride + 3 + c, Math.max(-127, Math.min(127, whole)));
      }
    };
    write(m.vertices, 16, drawn);
    for (const name in m.shapes) write(m.shapes[name], 12, steps("shape"), drawn);
    const tones = new Uint8Array(data, m.vertices, m.count * 16);
    for (let v = 0; v < m.count; v++) tones[v * 16 + 12] = take.tone0() + (near[v] < 0 ? 0 : tones[near[v] * 16 + 12]);
  }
  for (const w of Object.values(model.waves)) {
    const rows = Array.from({ length: w.length }, () => new Float32Array(w.numbers));
    for (let c = 0; c < w.numbers; c++) { let v = 0; for (const row of rows) row[c] = (v += take.wave()) * wave; }
    w.frames = rows.map(r => ({ open: r[0], joints: [0, 1, 2].map(j => r.subarray(1 + j * 16, 17 + j * 16)), "Upper arm": r.subarray(49, 193), "Wrist": r.subarray(193, 337) }));
  }
  return data;
}

/* The same in a background worker, so the page doesn't freeze meanwhile. Where a worker isn't allowed, on the page itself. */
async function unpackAside(model) {
  let worker, url;
  try {
    url = URL.createObjectURL(new Blob([`${unpackRobot}
      onmessage = async e => { try { const data = await unpackRobot(e.data); postMessage({ data, meshes: e.data.meshes, waves: e.data.waves }, [data]); } catch { postMessage(null); } };`], { type: "text/javascript" }));
    worker = new Worker(url);
    const { data, meshes, waves } = await new Promise((done, failed) => {
      worker.onmessage = e => e.data ? done(e.data) : failed(); worker.onerror = failed; worker.postMessage(model);
    });
    Object.assign(model, { meshes, waves });
    return data;
  } catch { return unpackRobot(model); }
  finally { worker?.terminate(); URL.revokeObjectURL(url); }
}

async function startRobot(canvas, options = {}) {
  const model = window.ROBOT_MODEL;
  if (typeof DecompressionStream === "undefined") return null;
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });
  if (!gl) return null;                       // the page can show a still picture instead
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- how he behaves: the numbers to tune ----------
  // For each pose: which way his head points when he looks straight at the visitor, how far it may turn from its resting
  // position (checked for clipping in Blender: turn, nod, tilt), what the camera frames, and his random movements.
  const SNAP = { pivot: 29, yaw: -20, tilt: 8, nod: -9, lens: [-0.81, -0.26, 1.25] };  // the turn towards the visitor, how he peeps round the phone, and where the flash is
  const STANCES = {
    phone: { toVisitor: 16, home: 0, yaw: [-24, 34], nod: [-12, 12], tilt: 8, height: 13.65, width: 12.28, across: 0.95, centre: 5.645, greet: "notice", acts: ["notice", "wave", "look", "wink", "hop", "dance", "doze", "scroll", "snap", "twirl", "antennas"], click: "snap" },
    standing: { toVisitor: 27, home: 16, yaw: [-30, 42], nod: [-20, 17], tilt: 14, height: 14.03, width: 11.8, across: 0.2, centre: 5.785, greet: "wave", acts: ["wave", "look", "wink", "hop", "dance", "doze", "twirl", "antennas"], click: "wave" },
  };
  const LOOK = { yaw: 22, up: 13, down: 11, eyeX: 0.09, eyeZ: 0.07 };  // furthest his head turns (degrees) and his eyes slide
  const EYES_FOLLOW = 0.07, HEAD_FOLLOW = 0.32;                       // seconds to catch up: the eyes lead, the head comes after
  const SPIN = { across: 240, start: 6, flick: 1800, carry: 0.45, pull: 22, brake: 7.5 };  // dragging him round: degrees for a drag as wide as he is, pixels before it counts as a drag, fastest flick (degrees a second), then how he swings back
  const DIZZY = { flings: 2, turns: 2, within: 4 };                   // he gets dizzy after this many flings in a row that each send him round at least this many times, let go within so many seconds of each other. One fling never does it, however hard
  const TIP = [0.6, 0.5, 2.39], REACH = { mouse: 16, touch: 24 };    // the end of an antenna, measured from its foot, and how near a click has to be (pixels)
  const ROOM = { hand: 1.4, tip: 0.35, most: 0.9 };                   // what the camera keeps in the picture round the wrist (for the fingers) and the end of an antenna, and the most it may ease back: more shows as a pulse, while a fingertip cut off for a moment in a fast spin doesn't
  const SHAKE = { turn: 27, dip: 5, rate: 3.2, slows: 0.45, time: 1.75 };  // shaking his head clear: degrees to each side, how far the chin dips, swings a second, how much it slows. For scale, a head-shaking test at the doctor is about 45 degrees twice a second
  const PAUSE = [3.5, 7.5];                                           // seconds between random acts
  const BLINK = [2.2, 5.5];                                           // seconds between blinks
  const NECK_LEAN = 8.5;                                              // degrees

  // ---------- small maths ----------
  const { sin, cos, PI, min, max, abs, exp, hypot } = Math;
  const rad = d => d * PI / 180, clamp = (v, a, b) => min(b, max(a, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const soft = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const between = (t, a, b, c, d) => soft((t - a) / (b - a)) - soft((t - c) / (d - c));  // 0, up to 1, back to 0
  const random = ([a, b]) => mix(a, b, Math.random());
  function mul(a, b) {
    const m = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
      m[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return m;
  }
  const chain = (...all) => all.reduce(mul);
  const move = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
  function turn(axis, degrees) {
    const c = cos(rad(degrees)), s = sin(rad(degrees));
    return new Float32Array(axis === "x" ? [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]
      : axis === "y" ? [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1] : [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  }
  function backwards(m) {             // undo a move without scaling
    const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0], at = [m[12], m[13], m[14]];
    return new Float32Array([...r, ...[0, 1, 2].map(i => -(m[i * 4] * at[0] + m[i * 4 + 1] * at[1] + m[i * 4 + 2] * at[2])), 1]);
  }
  const place = m => move(m[12], m[13], m[14]);
  const turnOnly = m => { const r = Float32Array.from(m); r[12] = r[13] = r[14] = 0; return r; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => { const l = hypot(...a) || 1; return a.map(v => v / l); };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  // ---------- drawing programs ----------
  const HIP = { y: 0.11, z: 1.8225, deep: 0.23, tall: 0.17, corner: 0.15, from: 0.45, to: 1.2 };  // the same sizes as in build_robot.py
  // The highlights on the coin and the ear caps are worked out from the light, so they slide as he turns. At rest they are the shapes in the drawing.
  const toneAt = name => model.tones.findIndex(t => t.name === name), SHINE = { slide: 0.45, roll: 0.35 };   // smaller slides further; most the bands lean (radians)
  const EARS = [1, -1].map(out => {   // the same places as in build_robot.py: middle, axis outwards, and the way its highlight faces
    const axis = unit([out * 0.968, -0.218, -0.128]), y = unit([0, 1, 2].map(i => (i === 2 ? 1 : 0) - axis[2] * axis[i])), x = cross(y, axis), a = rad(90 + out * 44);
    return { at: [out * 2.596 + (out < 0 ? -0.025 : 0), -0.633, -0.499].map((v, i) => v + axis[i] * 0.03), axis, x, y, shine: x.map((v, i) => v * cos(a) + y[i] * sin(a)) };
  });
  const vec = v => `vec3(${v.map(n => n.toFixed(5)).join(", ")})`;
  const VERTEX = `#version 300 es
    layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNormal; layout(location=2) in vec3 aShell; layout(location=3) in float aTone;
    uniform mat4 uModel, uView, uLight, uToNeck; uniform bool uInk, uHose, uCast; uniform vec3 uPath[48], uSide[48];
    out vec3 vNormal, vNeck, vOn; out vec4 vShade; flat out int vTone;
    void main() {
      vec3 p = aPos * ${model.scale.toFixed(1)}, n = aNormal;
      if (uInk) p += aShell * ${model.shell};
      if (uHose) {                      // bend the straight hose along its path
        float at = clamp(aPos.z * ${model.scale.toFixed(1)} / 3.0, 0.0, 1.0) * 47.0; int i = int(min(at, 46.0)); float t = at - float(i);
        vec3 along = normalize(mix(uPath[min(i + 1, 47)] - uPath[max(i - 1, 0)], uPath[min(i + 2, 47)] - uPath[i], t));
        vec3 side = mix(uSide[i], uSide[i + 1], t); side = normalize(side - dot(side, along) * along);
        vec3 up = cross(along, side);
        p = mix(uPath[i], uPath[i + 1], t) + p.x * side + p.y * up;
        n = n.x * side + n.y * up + n.z * along;
      }
      vOn = p; vec4 world = uModel * vec4(p, 1.0);
      vNormal = mat3(uModel) * n; vTone = int(aTone + 0.5);
      vShade = uLight * vec4(world.xyz + normalize(vNormal) * 0.035, 1.0);
      vNeck = (uToNeck * world).xyz;
      gl_Position = uView * world;
      if (uCast && vTone == ${model.tones.findIndex(t => t.name === "Drawn line")}) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);  // drawn lines cast no shadow
      if (vTone == ${toneAt("Coin glare")} || vTone == ${toneAt("Ear glare")}) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);  // the painted highlights: drawn live instead
      if (uInk && dot(aShell, aShell) == 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);  // parts without a line
    }`;
  const FIGURE = `#version 300 es
    precision highp float; precision highp sampler2DShadow;
    in vec3 vNormal, vNeck, vOn; in vec4 vShade; flat in int vTone; out vec4 colour;
    uniform bool uInk, uShine; uniform vec4 uCoinShine; uniform vec3 uEarShine[2]; uniform int uCollar; uniform vec3 uToLight, uInkColour, uRight, uUp; uniform sampler2DShadow uShadow, uPhoneShadow; uniform bool uPhoneShade, uCoin[${model.tones.length}];
    uniform vec4 uTones[${model.tones.length * 4}]; uniform bool uRim[${model.tones.length}];
    vec3 screen(vec3 c) { return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
    float over(float v) { return smoothstep(-0.7, 0.7, v / max(fwidth(v), 1e-4)); }   // 1 where v is above 0, with a smooth edge
    float coinShine() {                // two slanted bands of light, with more waiting past the edge
      vec2 c = vOn.xz + vec2(0.0, 0.25); float inside = over(1.775 - length(c));
      c = vec2(c.x * uCoinShine.z - c.y * uCoinShine.w, c.x * uCoinShine.w + c.y * uCoinShine.z) - uCoinShine.xy;
      float q = dot(c, vec2(-0.76, 0.65)), r = dot(c, vec2(0.65, 0.76));
      float band = over(q - 0.155 + 0.177 * r) * over(0.593 - q) * over(r - 0.096 - 0.632 * q + 5.0 * length(uCoinShine.xy));
      return inside * max(max(band, over(q - 1.37) * over(2.4 - q)), max(over(q - 3.0) * over(3.6 - q), over(q + 2.7) * over(-1.95 - q)));
    }
    float earShine() {                 // a slice of the two outer bands, on the side that faces the light
      bool left = vOn.x > 0.0; vec3 e = vOn - (left ? ${vec(EARS[0].at)} : ${vec(EARS[1].at)}), X = left ? ${vec(EARS[0].x)} : ${vec(EARS[1].x)}, Y = left ? ${vec(EARS[0].y)} : ${vec(EARS[1].y)}, Z = left ? ${vec(EARS[0].axis)} : ${vec(EARS[1].axis)}, l = left ? uEarShine[0] : uEarShine[1];
      vec2 c = vec2(dot(e, X), dot(e, Y)), way = vec2(dot(l, X), dot(l, Y)); float strong = length(way); way /= max(strong, 1e-4);
      float along = dot(c, way), across = abs(c.x * way.y - c.y * way.x), half_ = 0.2679 * smoothstep(0.1, 0.6, strong);
      return over(along * half_ - across) * step(0.0, along) * over(length(c) - 0.785) * over(dot(e, Z) - 0.06);
    }
    vec3 toned(int t, float lit, float fine, float seen) {
      vec3 dark = uTones[t * 4].yzw, c = dark;
      for (int k = 1; k < 4; k++) { vec4 tone = uTones[t * 4 + k]; c = mix(c, tone.yzw, smoothstep(tone.x - fine, tone.x + fine, lit)); }
      return mix(dark, c, seen);
    }
    void main() {
      if (uCollar == 1 && (length(vNeck.xy) > 1.325 || vNeck.z < 0.0 || vNeck.z > 1.2)) discard;  // the line where neck and head meet
      if (uCollar == 2) {              // the lines where the hip meets the two blocks that hold the wheels: a rounded box a little larger than each block
        vec2 d = abs(vNeck.yz - vec2(${HIP.y}, ${HIP.z})) - vec2(${HIP.deep}, ${HIP.tall}) + ${HIP.corner};
        if (abs(vNeck.x) < ${HIP.from} || abs(vNeck.x) > ${HIP.to} || length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) > ${HIP.corner}) discard;
      }
      if (uInk) { colour = vec4(screen(uInkColour), 1.0); return; }
      vec3 n = normalize(gl_FrontFacing ? vNormal : -vNormal);
      float lit = max(0.0, dot(n, uToLight)), fine = max(fwidth(lit), 1e-4) * 0.7, seen = 0.0;
      vec3 at = vShade.xyz * 0.5 + 0.5; at.z -= 0.0012;
      bool phone = uPhoneShade && !uCoin[vTone];  // the phone's own shadow map, so its shadow can miss his face
      for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
        vec3 near = at + vec3(float(x), float(y), 0.0) / 2048.0;
        seen += min(texture(uShadow, near), phone ? texture(uPhoneShadow, near) : 1.0);
      }
      seen = smoothstep(0.3, 0.7, seen / 9.0);
      vec3 c = toned(vTone, lit, fine, seen);
      if (uShine) {
        float coin = coinShine(), ear = earShine();   // worked out for every point, so their edges stay smooth
        if (vTone == ${toneAt("Coin")}) c = mix(c, toned(${toneAt("Coin glare")}, lit, fine, seen), coin);
        if (vTone == ${toneAt("Ear metal")}) c = mix(c, toned(${toneAt("Ear glare")}, lit, fine, seen), ear);
      }
      if (uRim[vTone]) {               // a strip of bounced light along the lower right edge
        float edge = dot(vec2(dot(n, uRight), dot(n, uUp)), vec2(0.92, -0.39)), w = max(fwidth(edge), 1e-4) * 0.7;
        c = mix(c, uTones[vTone * 4 + 1].yzw, smoothstep(0.93 - w, 0.93 + w, edge));
      }
      colour = vec4(screen(c), 1.0);
    }`;
  const NOTHING = `#version 300 es
    precision mediump float; void main() {}`;
  const WHOLE = `#version 300 es
    out vec2 at; void main() { at = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0); }`;
  const OUTLINE = `#version 300 es
    precision highp float; in vec2 at; out vec4 colour; uniform sampler2D uPicture; uniform vec2 uReach, uFlashAt, uStarsAt, uSize; uniform vec3 uInkColour; uniform float uFlash, uStars, uTurning, uUnit;
    float spike(vec2 d, float reach) {  // about how far a point lies outside a star with four sharp points
      vec2 a = sqrt(abs(d) + 0.0004); float f = a.x + a.y - sqrt(max(reach, 0.001));
      return max(f / length(0.5 / a), max(abs(d.x), abs(d.y)) - reach);  // the second part stops the ink at the tip
    }
    void main() {
      vec4 figure = texture(uPicture, at); float ink = figure.a;
      if (ink < 1.0) for (int i = 0; i < 32; i++) {
        float a = float(i) * 0.19634954; vec2 way = vec2(cos(a), sin(a)) * uReach;
        ink = max(ink, max(texture(uPicture, at + way).a, texture(uPicture, at + way * 0.5).a));
      }
      colour = vec4(figure.rgb + uInkColour * ink * (1.0 - figure.a), figure.a + ink * (1.0 - figure.a));
      if (uStars > 0.02) {             // dizzy: four gold stars circling his head, passing behind it on the far side
        vec2 d = (at * uSize - uStarsAt) / uUnit; float fine = 0.75 / uUnit;
        for (int i = 0; i < 4; i++) {
          float a = uTurning + float(i) * 1.5708, near = -sin(a), size = uStars * (0.86 + 0.16 * near), t = a * 1.7; vec2 e = d - vec2(cos(a) * 4.35, sin(a) * 0.95);
          e = mat2(cos(t), sin(t), -sin(t), cos(t)) * e; float ring = atan(e.x, e.y), wedge = abs(mod(ring + 0.62832, 1.25664) - 0.62832);
          vec2 q = length(e) * vec2(sin(wedge), cos(wedge)); float star = dot(q - vec2(0.0, 0.62 * size), normalize(vec2(0.62 - 0.27 * 0.80902, 0.27 * 0.58779)));   // a five-pointed star
          vec4 c = mix(vec4(0.0), vec4(uInkColour, 1.0), 1.0 - smoothstep(-fine, fine, star - 0.11)); c = mix(c, vec4(1.0, 0.78, 0.24, 1.0), 1.0 - smoothstep(-fine, fine, star));
          colour = near > 0.0 ? c + colour * (1.0 - c.a) : colour + c * (1.0 - colour.a);
        }
      }
      if (uFlash > 0.0) {              // a cartoon star with an ink edge, and a soft glow round it
        vec2 d = (at * uSize - uFlashAt) / uUnit; float r = length(d);
        float grow = smoothstep(0.0, 0.05, uFlash) * (1.0 - smoothstep(0.12, 0.34, uFlash));
        float star = min(spike(d, 2.7 * grow), spike(vec2(d.x + d.y, d.x - d.y) * 0.7071, 1.7 * grow));  // units outside the star
        vec2 room = min(uFlashAt, uSize - uFlashAt) / uUnit; float fades = max(0.0, 1.0 - r * r / pow(min(room.x, room.y), 2.0));  // nothing left at the nearest edge, or the edge would show
        float glow = 0.85 * fades * fades * smoothstep(0.0, 0.04, uFlash) * (1.0 - smoothstep(0.08, 0.6, uFlash));
        colour = colour * (1.0 - glow) + vec4(glow);
        float fine = 0.75 / uUnit, shows = step(0.05, grow), inked = shows * (1.0 - smoothstep(-fine, fine, star - 0.075)), white = shows * (1.0 - smoothstep(-fine, fine, star));
        colour = mix(colour, vec4(uInkColour, 1.0), inked); colour = mix(colour, vec4(1.0), white);
      }
    }`;
  const breathe = () => new Promise(done => setTimeout(done));      // let the page get on with its own work between big steps
  const shaderAside = gl.getExtension("KHR_parallel_shader_compile");
  function build(vertex, fragment) {  // only starts the work; asking for a result too early would make the page wait
    const p = gl.createProgram(), parts = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([type, text]) => {
      const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); return s;
    });
    gl.linkProgram(p);
    return { p, parts };
  }
  async function program({ p, parts }) {
    while (shaderAside && !gl.isContextLost() && !gl.getProgramParameter(p, shaderAside.COMPLETION_STATUS_KHR)) await new Promise(done => setTimeout(done, 20));
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error([...parts.map(s => gl.getShaderInfoLog(s)), gl.getProgramInfoLog(p)].join("\n"));
    const at = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; at[n.replace("[0]", "")] = gl.getUniformLocation(p, n); }
    await breathe();
    return { p, at };
  }
  const underway = [build(VERTEX, FIGURE), build(VERTEX, NOTHING), build(WHOLE, OUTLINE)];

  // ---------- the model ----------
  const data = await (model.unpacked ||= unpackAside(model));
  const [figure, shadow, outline] = [await program(underway[0]), await program(underway[1]), await program(underway[2])];
  const meshes = model.meshes.map(m => {
    const mesh = { ...m, array: gl.createVertexArray(), buffer: gl.createBuffer(), length: m.index[1] };
    gl.bindVertexArray(mesh.array);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(data, m.vertices, m.count * 16), m.shapes ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 3, gl.SHORT, true, 16, 0); gl.vertexAttribPointer(1, 3, gl.BYTE, true, 16, 6);
    gl.vertexAttribPointer(2, 3, gl.BYTE, true, 16, 9); gl.vertexAttribPointer(3, 1, gl.UNSIGNED_BYTE, false, 16, 12);
    for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(data, m.index[0], m.index[1]), gl.STATIC_DRAW);
    if (m.shapes) { mesh.now = {}; mesh.work = new Uint8Array(data.slice(m.vertices, m.vertices + m.count * 16)); }
    return mesh;
  });

  function reshape(mesh, weights) {   // blend the drawn shape with the others, only when something changed
    const names = Object.keys(mesh.shapes);
    if (names.every(n => abs((mesh.now[n] || 0) - (weights[n] || 0)) < 0.002)) return;
    const base = new DataView(data, mesh.vertices), out = new DataView(mesh.work.buffer);
    const used = names.filter(n => (weights[n] || 0) > 0.001).map(n => [weights[n], new DataView(data, mesh.shapes[n])]);
    for (let i = 0; i < mesh.count; i++) {
      for (let k = 0; k < 3; k++) {
        const b = base.getInt16(i * 16 + k * 2, true); let v = b;
        for (const [w, s] of used) v += w * (s.getInt16(i * 12 + k * 2, true) - b);
        out.setInt16(i * 16 + k * 2, clamp(v, -32767, 32767), true);
      }
      for (let k = 6; k < 12; k++) {
        const b = base.getInt8(i * 16 + k); let v = b;
        for (const [w, s] of used) v += w * (s.getInt8(i * 12 + k) - b);
        out.setInt8(i * 16 + k, clamp(v, -127, 127));
      }
    }
    for (const n of names) mesh.now[n] = weights[n] || 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.work);
  }

  // ---------- light and camera ----------
  const INK = [0.018, 0.008, 0.012], inkOnScreen = INK.map(c => 1.055 * c ** (1 / 2.4) - 0.055);
  function flatView(x, y, z, centre, halfWide, halfHigh, deep) {  // a camera without perspective
    return new Float32Array([x[0] / halfWide, y[0] / halfHigh, -z[0] / deep, 0, x[1] / halfWide, y[1] / halfHigh, -z[1] / deep, 0,
      x[2] / halfWide, y[2] / halfHigh, -z[2] / deep, 0, -dot(x, centre) / halfWide, -dot(y, centre) / halfHigh, dot(z, centre) / deep, 1]);
  }
  let stance, toLight, right, up, back, lightView, view;
  function setStance(name) {
    const own = STANCES[name], m = model.stances[name], eye = m.camera, mats = {};
    for (const k in m.joints) mats[k] = new Float32Array(m.joints[k]);
    [right, up, back] = [eye.slice(0, 3), eye.slice(4, 7), eye.slice(8, 11)];
    toLight = unit(m.light);
    const lx = unit(cross([0, 0, 1], toLight)), ly = cross(toLight, lx);
    lightView = flatView(lx, ly, toLight, [0, 0, 5.8], 8.2, 8.2, 14);
    // Units of the robot: he is about 11.3 tall. There is room for the jump, and for the hand at full stretch.
    view = { height: own.height, width: own.width, centre: [0, 0, own.centre] };
    const bend = mats.Neck;               // how far the neck already leans in this pose, in degrees
    stance = { name, ...own, joints: mats, phone: m.phone && new Float32Array(m.phone), rest: { left: still(m.arms.left), right: still(m.arms.right) },
      neck: [-Math.asin(clamp(bend[9], -1, 1)) * 180 / PI, Math.asin(clamp(bend[8], -1, 1)) * 180 / PI] };
    const head = chain(mats.Torso, mats.Head, turn("z", own.home)), axis = k => [head[k * 4], head[k * 4 + 1], head[k * 4 + 2]];   // where the light is, going by where the drawing has its highlights
    stance.shine = { coin: axis(1).map(v => -v), roll: Math.atan2(dot(axis(0), up), dot(axis(2), up)), ears: EARS.map(e => [0, 1, 2].map(i => axis(0)[i] * e.shine[0] + axis(1)[i] * e.shine[1] + axis(2)[i] * e.shine[2])) };
    aim(1);
  }
  function aim(facing) {              // the phone makes him lopsided, so the camera sits off-centre; it moves to the middle as he turns away
    const across = stance.across * (1 + facing) / 2; view.centre[0] = right[0] * across; view.centre[1] = right[1] * across;
  }
  const shown = () => max(view.height, view.width * canvas.clientHeight / max(1, canvas.clientWidth));  // a narrow screen fits his width

  const SHADOW = 2048;
  function shadowStore() {
    const map = gl.createTexture(), target = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, map, 0);
    return [map, target];
  }
  const [shadowMap, shadowTarget] = shadowStore(), [phoneMap, phoneTarget] = shadowStore();  // the phone's is apart, so it can miss his face

  const smoothTarget = gl.createFramebuffer(), pictureTarget = gl.createFramebuffer();
  let picture, colourStore, depthStore, wide = 0, high = 0;
  function fit() {
    const scale = min(devicePixelRatio || 1, 2), w = max(1, Math.round(canvas.clientWidth * scale)), h = max(1, Math.round(canvas.clientHeight * scale));
    if (w === wide && h === high) return;
    [wide, high, canvas.width, canvas.height] = [w, h, w, h];
    [picture, colourStore, depthStore].forEach((old, i) => old && (i ? gl.deleteRenderbuffer(old) : gl.deleteTexture(old)));
    picture = gl.createTexture(); colourStore = gl.createRenderbuffer(); depthStore = gl.createRenderbuffer();
    const samples = min(4, gl.getParameter(gl.MAX_SAMPLES));
    gl.bindFramebuffer(gl.FRAMEBUFFER, smoothTarget);
    gl.bindRenderbuffer(gl.RENDERBUFFER, colourStore); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colourStore);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthStore); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthStore);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, pictureTarget);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
  }

  // ---------- arms ----------
  const HOSES = { "Upper arm": 0, "Wrist": 1 };
  function hoseFrames(points) {       // a sideways direction at each point that never spins, so the hose doesn't twist
    const sides = new Float32Array(144); let side = null;
    for (let i = 0; i < 48; i++) {
      const a = max(0, i - 1) * 3, b = min(47, i + 1) * 3, along = unit([points[b] - points[a], points[b + 1] - points[a + 1], points[b + 2] - points[a + 2]]);
      side = side || unit(cross(along, abs(along[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0]));
      const d = dot(side, along); side = unit(side.map((v, k) => v - d * along[k]));
      sides.set(side, i * 3);
    }
    return { points, sides };
  }
  function still(arm) { return { joints: arm.joints.map(m => new Float32Array(m)), hoses: Object.keys(HOSES).map(h => hoseFrames(new Float32Array(arm[h]))) }; }
  const wave = () => model.waves[stance.name], waveSeconds = () => (wave().length - 1) / wave().fps;
  function waving(frame) {            // the left arm at any moment of the wave made in Blender
    const clip = wave().frames, at = clamp(frame - 1, 0, clip.length - 1), i = min(Math.floor(at), clip.length - 2), t = at - i, a = clip[i], b = clip[i + 1];
    const blend = (p, q) => Float32Array.from(p, (v, k) => mix(v, q[k], t));
    return { open: mix(a.open, b.open, t), joints: a.joints.map((m, k) => blend(m, b.joints[k])), hoses: Object.keys(HOSES).map(h => hoseFrames(blend(a[h], b[h]))) };
  }

  function leftArm(wanted, dt) {
    if (!wanted && !arm.frame) return stance.rest.left;
    const { up: raised, down: lowering, length } = wave(), pace = (arm.hurry ? 4.5 : 1.5) * wave().fps * dt, settle = arm.hurry ? 0.08 : 0.3, was = arm.frame;
    if (wanted) { arm.frame = wanted; arm.hurry = false; }
    else if (was < raised) arm.frame = was - pace;         // interrupted on the way up: back the way it came
    else if (was < lowering) arm.frame = lowering;     // interrupted while waving: settle the raised hand first
    else if (arm.since >= settle) arm.frame = was + pace; // then lower it
    if (was && abs(arm.frame - was) > 4) { arm.from = arm.pose; arm.since = 0; }
    if (arm.frame < 1 || arm.frame > length) { arm.frame = 0; arm.pose = null; arm.hurry = false; return stance.rest.left; }
    arm.since += dt;
    const next = waving(arm.frame), t = soft(arm.since / settle);
    if (arm.from && t < 1) {
      const blend = (p, q) => Float32Array.from(p, (v, k) => mix(v, q[k], t));
      next.open = mix(arm.from.open, next.open, t);
      next.joints = next.joints.map((m, i) => blend(arm.from.joints[i], m));
      next.hoses = next.hoses.map((h, i) => hoseFrames(blend(arm.from.hoses[i].points, h.points)));
    }
    return arm.pose = next;
  }

  // ---------- acts: each changes "s" for a while. t is seconds since it started ----------
  function shakeOff(s, t) {           // shakes his head clear: winds up to one side, whips from side to side, dies away. The chin dips through the middle, the body and antennas drag behind
    if (t < 0 || t > SHAKE.time) return;
    const wind = between(t, 0, 0.18, 0.18, 0.32), on = between(t, 0.16, 0.28, 0.75, 1.55), u = max(0, t - 0.16), a = 2 * PI * (SHAKE.rate * u - SHAKE.slows * u * u);
    s.yaw += -15 * wind + on * (4 + SHAKE.turn * sin(a)); s.nod += 7 * wind + SHAKE.dip * on * cos(2 * a); s.tilt -= 6 * on * sin(a - 0.7);
    s.pivot -= 3 * on * sin(a - 0.5); s.lean += 1.6 * on * sin(a - 0.9); s.bob -= 0.1 * wind + 0.05 * on;
    s.wagLeft -= 15 * on * sin(a - 1.1); s.wagRight -= 15 * on * sin(a - 1.3);
  }
  function giggle(s, t, from, to) {   // a laugh shakes the body, not only the face
    const on = between(t, from, from + 0.1, to - 0.3, to); s.bob += 0.035 * on * sin(t * 30); s.nod += 1.1 * on * sin(t * 30 - 0.7);
  }
  const acts = {
    wave: { get time() { return waveSeconds(); }, run(t, s) {   // with the phone, his left hand lets go of it and takes hold again
      const { fps, length, up: raised, down: lowering } = wave(), f = 1 + t * fps, on = between(f, 4, raised, lowering, length - 3);
      s.arm = f; s.tilt += 2 * on; s.meet = between(f, 0, 8, lowering, length - 3);
      if (f > 13 && f < lowering + 4) s.face = "laugh";
    } },
    look: { time: 4.6, run(t, s) {      // looks around for something, then smiles
      const left = between(t, 0.12, 0.6, 1.3, 1.85), rightWay = between(t, 1.55, 2.15, 2.9, 3.5), eyes = between(t, 1.42, 1.6, 2.8, 3.1) - between(t, 0, 0.15, 1.2, 1.45);   // the eyes go first, the head follows
      s.follow = 1 - between(t, 0, 0.4, 3.0, 3.6); s.yaw += -24 * left + 24 * rightWay; s.nod += -5 * left + 4 * rightWay + 3 * between(t, 1.5, 1.7, 1.75, 2.0);
      s.eyeX += LOOK.eyeX * eyes; s.tilt += 3 * rightWay - 3 * left; s.blink = between(t, 1.52, 1.6, 1.66, 1.78);
      if (t > 3.3) s.face = "smile";
    } },
    wink: { time: 2.2, run(t, s) {      // looks the visitor in the eye first, then winks
      const on = between(t, 0.3, 0.6, 1.6, 2.1); s.meet = between(t, 0, 0.2, 1.7, 2.1); s.tilt += 9 * on; s.nod += 3 * on; s.face = t < 0.5 || t > 1.6 ? "smile" : "wink";
    } },
    hop: { time: 1.9, run(t, s) {       // startled into a little jump, then laughs about it
      s.bob -= 0.14 * (between(t, 0, 0.16, 0.16, 0.3) + between(t, 0.62, 0.72, 0.74, 1.0));
      const air = clamp((t - 0.2) / 0.46, 0, 1); s.hop = 0.75 * 4 * air * (1 - air); s.nod += -7 * between(t, 0.15, 0.3, 0.5, 0.66) + 7 * between(t, 0.62, 0.74, 0.76, 1.0); giggle(s, t, 0.95, 1.8);
      s.face = t < 0.85 ? "surprised" : "laugh";
    } },
    notice: { time: 3, run(t, s) {      // busy with his phone, he looks up, notices the visitor and is pleased
      const down = between(t, 0, 0.35, 0.8, 1.05), up2 = between(t, 0.9, 1.3, 2.4, 3);
      s.follow = 1 - 0.8 * down; s.nod += 5 * down - 4 * up2; s.yaw -= 5 * down; s.meet = up2; s.tilt += 4 * up2;
      s.eyeZ -= 0.05 * between(t, 0, 0.15, 0.7, 0.85); s.blink = between(t, 0.84, 0.92, 0.95, 1.06); giggle(s, t, 1.3, 2.3);
      s.face = t < 0.85 ? null : t < 1.25 ? "surprised" : "laugh";
    } },
    snap: { time: 5.6, run(t, s) {      // turns the phone's camera on the visitor, aims with one eye shut, takes a photo, laughs at it
      const aim = between(t, 0, 0.75, 2.75, 3.5), see = between(t, 3.2, 3.8, 5.0, 5.6), kick = between(t, 1.95, 2.0, 2.02, 2.3);
      s.pivot = SNAP.pivot * aim; s.yaw += SNAP.yaw * aim; s.tilt += SNAP.tilt * aim; s.nod += SNAP.nod * aim;
      s.follow = 1 - 0.85 * max(aim, see); s.still = aim; s.bob -= 0.07 * aim + 0.05 * kick; s.nod -= 3 * kick;
      s.flash = t > 1.95 && t < 2.55 ? t - 1.95 : 0;
      s.nod += 6 * see + 1.5 * sin(t * 16) * between(t, 4.0, 4.2, 4.9, 5.2); s.yaw -= 5 * see;
      s.face = t < 0.45 ? "smile" : t < 1.95 ? "aim" : t < 2.9 ? "laugh" : t < 3.8 ? "smile" : "laugh";
    } },
    scroll: { time: 4.2, run(t, s) {    // reads something on the phone, and it is funny
      const down = between(t, 0, 0.5, 3.5, 4.2); s.follow = 1 - down; s.nod += 6 * down; s.yaw -= 5 * down;
      s.eyeZ += 0.05 * down * (((t * 1.4) % 1) * -2 + 0.6); giggle(s, t, 2.4, 3.8);
      s.face = t < 1.2 ? "drawn" : t < 2.4 ? "smile" : "laugh";
    } },
    dance: { time: 4, run(t, s) {
      const on = between(t, 0, 0.4, 3.5, 4), beat = 2 * PI * t / 1.0;
      s.lean += 2.6 * on * sin(beat); s.tilt += 9 * on * sin(beat - 0.5); s.bob += 0.09 * on * (abs(cos(beat)) - 0.6); s.face = t < 3.6 ? "smile" : null;
    } },
    doze: { time: 6.2, run(t, s) {      // his head droops, he catches himself, nods off properly, then wakes with a start and a small jump
      const down = 0.6 * between(t, 0.2, 1.35, 1.5, 1.66) + between(t, 1.95, 3.3, 4.55, 4.73), asleep = between(t, 2.6, 3.3, 4.45, 4.55), T = t - 1.35;
      s.follow = 1 - between(t, 0, 0.8, 4.55, 4.85); s.nod += 11 * down; s.tilt += 7 * down; s.still = between(t, 0, 1, 4.55, 4.75);
      s.bob += 0.05 * asleep * sin((t - 2.6) * 2 * PI / 2); s.nod -= 1.5 * asleep * sin((t - 2.6) * 2 * PI / 2);   // breathing in his sleep
      const air = clamp((T - 3.24) / 0.31, 0, 1); s.hop = 0.35 * 4 * air * (1 - air); s.bob -= 0.08 * between(T, 3.52, 3.6, 3.62, 3.82);
      s.nod -= 6 * between(T, 3.25, 3.4, 3.7, 4.2); s.blink = 0.55 * between(t, 0.2, 0.7, 2.2, 2.4) + between(t, 5.3, 5.36, 5.4, 5.5) + between(t, 5.56, 5.62, 5.66, 5.76);   // heavy eyelids, then blinking awake
     
      s.face = t > 0.8 && t < 1.52 || t > 2.3 && t < 4.55 ? "sleep" : t >= 4.55 && t < 5.25 ? "surprised" : "smile";
    } },
    antennas: { time: 5.2, run(t, s) {  // one antenna twitches, then the other, then both go wild until he shakes his head
      const first = between(t, 0.2, 0.3, 0.7, 0.85), second = between(t, 1.15, 1.25, 1.65, 1.8), both = between(t, 2.05, 2.3, 2.95, 3.15), up = between(t, 0.3, 0.55, 2.8, 3.0);
      s.wagRight = 20 * (first + both) * sin(t * 34); s.wagLeft = 20 * second * sin(t * 34) + 20 * both * sin(t * 38);
      s.follow = 1 - between(t, 0.1, 0.4, 4.3, 4.9); s.eyeZ += LOOK.eyeZ * up; s.eyeX += LOOK.eyeX * (between(t, 0.3, 0.45, 1.1, 1.3) * -1 + between(t, 1.1, 1.3, 2.0, 2.2));
      s.tilt += -4 * between(t, 0.3, 0.6, 1.0, 1.3) + 4 * between(t, 1.1, 1.4, 1.9, 2.2); s.nod -= 5 * up;
      shakeOff(s, t - 2.9); s.blink = between(t, 4.5, 4.56, 4.6, 4.7);
      s.face = t < 0.3 ? null : t < 1.9 ? "drawn" : t < 2.9 ? "surprised" : t < 4.2 ? "squeeze" : "smile";
    } },
  };
  // Only ever answers to the visitor, so not among the random movements
  acts.poke = { time: 2.1, run(t, s) {   // someone twanged an antenna: it whips about, he looks at it, then giggles
    const side = poked === "left" ? 1 : -1, ring = exp(-t * 2.1) * sin(t * 30) * soft(t / 0.04) * (1 - soft((t - 1.6) / 0.4)), look = between(t, 0.05, 0.25, 0.75, 1.05), giggle = between(t, 0.9, 1.05, 1.6, 1.95);
    s[side > 0 ? "wagLeft" : "wagRight"] = 20 * ring; s[side > 0 ? "wagRight" : "wagLeft"] = 5 * ring;
    s.follow = 1 - between(t, 0, 0.15, 1.4, 2.0); s.eyeX += LOOK.eyeX * side * look; s.eyeZ += LOOK.eyeZ * look; s.yaw += 10 * side * look; s.tilt -= 5 * side * look; s.nod -= 4 * look;
    s.hop = 0.12 * between(t, 0, 0.09, 0.09, 0.2); s.bob += 0.05 * giggle * sin(t * 38); s.face = t < 0.85 ? "surprised" : "laugh";
  } };
  acts.dizzy = { time: 5.8, run(t, s) {   // whirled round too fast: he sways with stars round his head, shakes it off, and laughs
    const on = soft(t / 0.35) * (1 - soft((t - 2.2) / 1.0)), w = t * 2 * PI * 0.95;
    s.follow = 1 - between(t, 0, 0.2, 4.7, 5.3); s.still = on;
    s.lean += 5 * on * sin(w); s.pivot += 8 * on * sin(w - 0.9); s.tilt += 8 * on * sin(w - 0.7); s.nod += 7 * on * cos(w - 0.7); s.yaw += 9 * on * sin(w - 1.2); s.bob -= 0.07 * on * abs(sin(w));
    s.eyeX += LOOK.eyeX * on * cos(t * 11); s.eyeZ += LOOK.eyeZ * on * sin(t * 11);
    s.wagLeft = 9 * on * sin(t * 13); s.wagRight = 9 * on * sin(t * 11 + 1); shakeOff(s, t - 3.1); giggle(s, t, 4.6, 5.6);
    s.stars = between(t, 0.1, 0.4, 3.2, 3.45); s.face = t < 3.1 ? "surprised" : t < 4.45 ? "squeeze" : "laugh";
  } };
  let poked = "left";
  acts.twirl = { time: 2.6, run(t, s) {  // winds up, spins once all the way round, and is pleased with himself
    if (t < spin.from.at) spin.from = { at: 0, angle: spin.angle };
    spin.from.at = t;
    const was = spin.angle, wind = between(t, 0, 0.32, 0.32, 0.6), over = between(t, 1.2, 1.45, 1.45, 1.85);
    spin.angle = mix(spin.from.angle, 360, soft((t - 0.3) / 1.1)) - 16 * wind + 7 * over;
    spin.speed = clamp((spin.angle - was) * 60, -SPIN.flick, SPIN.flick);
    s.bob -= 0.12 * wind + 0.05 * over; s.lean += 2 * between(t, 0.3, 0.7, 1.0, 1.4); giggle(s, t, 1.45, 2.4);
    s.face = t < 0.35 ? "smile" : t < 1.2 ? "surprised" : "laugh";
  } };
  const FACES = {  // the shape of the left eye, right eye and mouth
    drawn: [], sleep: ["Shut", "Shut", "Smile"], smile: [null, null, "Smile"], laugh: ["Happy", "Happy", "Laugh"], wink: ["Happy", null, "Smile"], aim: ["Shut", null, "Smile"], squeeze: ["Shut", "Shut", "Smile"],
    surprised: ["Wide", "Wide", "Surprised"],
  };
  setStance(STANCES[options.stance] ? options.stance : "phone");

  // ---------- the visitor ----------
  const pointer = { x: 0, y: 0, here: false, moved: -99 };
  const listeners = new AbortController(), on = { signal: listeners.signal, passive: true };
  let clock = 0, act = null, began = 0, next = 1.2, bag = [], auto = !calm, resting = "drawn", restUntil = 8, blinkAt = 2;
  addEventListener("pointermove", e => { pointer.x = e.clientX; pointer.y = e.clientY; pointer.here = true; pointer.moved = clock; }, on);
  addEventListener("pointerdown", e => { pointer.x = e.clientX; pointer.y = e.clientY; pointer.here = true; pointer.moved = clock; }, on);
  document.documentElement.addEventListener("pointerleave", () => { pointer.here = false; }, on);
  // A click always gets its answer: at once, or after a wave, a jump or a spin, which would look broken cut short
  const FINISH = ["wave", "hop", "twirl"];
  let asked = null;
  canvas.addEventListener("click", e => {
    if (paused || spin.dragged) return;
    const side = antennaAt(e, e.pointerType === "touch" ? REACH.touch : REACH.mouse), wanted = side ? "poke" : stance.click;
    if (side) poked = side;
    if (act === wanted && !side) return;
    if (FINISH.includes(act)) asked = wanted; else play(wanted);
  }, on);
  function antennaAt(e, reach) {      // which antenna is under the pointer, if any: measured to its upper part, as the foot is on his ear
    const at = stats.pose?.at; if (!at) return null;
    const box = canvas.getBoundingClientRect(), unitPx = box.height / shown(), x = e.clientX - box.left - box.width / 2, y = box.top + box.height / 2 - e.clientY;
    let best = null, nearest = reach;
    for (const side of ["left", "right"]) {
      const m = at[`Antenna ${side}`], spot = k => { const q = [side === "left" ? TIP[0] * k : -TIP[0] * k, TIP[1] * k, TIP[2] * k], w = [0, 1, 2].map(i => m[i] * q[0] + m[4 + i] * q[1] + m[8 + i] * q[2] + m[12 + i] - view.centre[i]); return [dot(w, right) * unitPx, dot(w, up) * unitPx]; };
      const [ax, ay] = spot(0.4), [bx, by] = spot(1.05), k = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1), 0, 1), far = hypot(x - mix(ax, bx, k), y - mix(ay, by, k));
      if (far < nearest) { nearest = far; best = side; }
    }
    return best;
  }

  // Dragging sideways turns him round; when let go he swings back to face the visitor. Up and down still scrolls the page.
  const spin = { angle: 0, speed: 0, goal: 0, held: false, dragged: false, id: null, x: 0, start: 0, seen: 0, rate: 1, count: 0, flung: -99, top: 0, trail: [], from: { at: 9, angle: 0 } };
  canvas.style.touchAction = "pan-y"; canvas.style.cursor = "grab";
  canvas.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button || paused) return;
    spin.id = e.pointerId; spin.x = e.clientX; spin.dragged = false;
  }, on);
  canvas.addEventListener("pointermove", e => {
    if (e.pointerType === "mouse" && !spin.held && !paused) canvas.style.cursor = antennaAt(e, REACH.mouse) ? "pointer" : "grab";
    if (e.pointerId !== spin.id) return;
    if (!spin.held) {
      if (abs(e.clientX - spin.x) < SPIN.start) return;
      if (act === "twirl") act = null;
      if (act === "wave") { act = asked = null; arm.hurry = true; }   // taken hold of while waving: his arm comes down at once, or it would stick out of the picture as he turns
      spin.held = spin.dragged = true; spin.trail = []; spin.x = e.clientX; spin.start = spin.seen = spin.angle; spin.rate = SPIN.across * shown() / (stance.width * canvas.clientHeight); canvas.setPointerCapture(e.pointerId); canvas.style.cursor = "grabbing";
    }
    spin.angle = spin.start + (e.clientX - spin.x) * spin.rate;
    spin.trail.push([e.timeStamp, spin.angle]); while (e.timeStamp - spin.trail[0][0] > 200) spin.trail.shift();
  }, on);
  const letGo = e => {
    if (e.pointerId !== spin.id) return;
    spin.id = null; canvas.style.cursor = "grab";
    if (spin.held) { spin.held = false; spin.top = letGoSpeed(e.timeStamp); if (abs(spin.top) > abs(spin.speed)) spin.speed = spin.top; swingBack(spin.top); countFling(); }
  };
  for (const kind of ["pointerup", "pointercancel", "lostpointercapture"]) canvas.addEventListener(kind, letGo, on);
  function letGoSpeed(now) {          // his fastest stretch in the last moments of the swipe, from where the pointer was and when; 0 if it had stopped
    const trail = spin.trail, last = trail[trail.length - 1]; let top = 0;
    if (!last || now - last[0] > 90) return 0;
    for (const [t1, a1] of trail) for (const [t0, a0] of trail) if (t1 - t0 >= 30 && t1 - t0 <= 70) { const v = (a1 - a0) / (t1 - t0) * 1000; if (abs(v) > abs(top)) top = v; }
    return clamp(top, -SPIN.flick, SPIN.flick);
  }
  function swingBack(speed = spin.speed) { spin.goal = 360 * Math.round((spin.angle + speed * SPIN.carry) / 360); }  // on round after a flick, otherwise the shortest way
  function countFling() {             // a slow drag and a single turn don't count
    if (calm || abs(spin.top) < 500 || abs(spin.goal - spin.start) < (DIZZY.turns - 0.4) * 360) return;
    spin.count = clock - spin.flung < DIZZY.within ? spin.count + 1 : 1; spin.flung = clock;
  }
  function giddy() {                  // it shows once he is nearly back
    if (spin.count < DIZZY.flings || spin.held || abs(spin.goal - spin.angle) > 25 || abs(spin.speed) > 160) return;
    spin.count = 0; play("dizzy");
  }
  function turnRound(dt) {
    if (act === "twirl") { spin.goal = 360; return; }
    if (spin.held) {
      if (dt) spin.speed = clamp(catchUp(spin.speed, (spin.angle - spin.seen) / dt, 0.05, dt), -SPIN.flick, SPIN.flick);
      spin.seen = spin.angle; next = max(next, clock + 2); return;
    }
    if (!spin.angle && !spin.speed) return;
    for (let k = 0; k < 4; k++) { spin.speed += (SPIN.pull * (spin.goal - spin.angle) - SPIN.brake * spin.speed) * dt / 4; spin.angle += spin.speed * dt / 4; }
    if (abs(spin.goal - spin.angle) < 0.05 && abs(spin.speed) < 0.5) spin.angle = spin.speed = spin.goal = 0;
    else next = max(next, clock + 1);
  }

  function play(name) {
    if (!acts[name] || paused) return;
    if (act === "twirl") swingBack();
    act = name; began = clock; asked = null;
    if (name === "twirl") { spin.angle -= 360 * Math.round(spin.angle / 360); spin.from.at = 9; }
    if (name === "wave" && arm.frame) {   // the arm is still up from the last wave: lift it from where it is
      const { fps, up: raised, down: lowering } = wave(), f = arm.frame < raised ? arm.frame : arm.frame < lowering ? raised : max(1, raised - (arm.frame - lowering));
      began -= (f - 1) / fps;
    }
    canvas.dispatchEvent(new CustomEvent("robot-act", { detail: name }));
  }
  function choose() {                 // every act once, in a new order each time round, and never the same twice in a row
    if (!bag.length) { bag = [...stance.acts].sort(() => Math.random() - 0.5); if (bag[bag.length - 1] === choose.last) bag.reverse(); }
    return choose.last = bag.pop();
  }

  // ---------- moving ----------
  const now = { yaw: stance.home, nod: 0, eyeX: 0, eyeZ: 0, tilt: 0, wide: 0, face: {} };
  const shownLast = {}, left = {}, arm = { frame: 0, pose: null, from: null, since: 9, hurry: false };
  let started = null;
  const spring = { x: 0, vx: 0, y: 0, vy: 0 };
  const catchUp = (value, target, seconds, dt) => value + (target - value) * (1 - exp(-dt / seconds));

  function step(dt) {
    clock += dt;
    if (act && clock - began > acts[act].time) { act = null; next = clock + random(PAUSE); if (asked) play(asked); }
    if (!act && auto && clock > next) play(began ? choose() : stance.greet);
    if (clock > restUntil) { resting = resting === "drawn" ? "smile" : "drawn"; restUntil = clock + random([7, 14]); }  // his face at rest changes slowly

    const s = { yaw: 0, nod: 0, tilt: 0, bob: 0, lean: 0, hop: 0, pivot: 0, wagLeft: 0, wagRight: 0, stars: 0, blink: 0, flash: 0, eyeX: 0, eyeZ: 0, follow: 1, meet: 0, still: 0, arm: 0, face: null };
    if (act) acts[act].run(clock - began, s);
    turnRound(dt); giddy();
    if (spin.held && !s.face) s.face = "smile";
    const away = sin(rad(spin.angle)), facing = cos(rad(spin.angle));   // turned from the visitor, he looks back over his shoulder
    aim(facing);
    // Turned round, a jump reaches further out, so the camera eases back a little
    view.height = stance.height + soft((1 - facing) * 5) * max(0, s.hop);
    // When one act interrupts another, what is left of the old one fades out instead of jumping
    const sign = act + began, changed = sign !== started; started = sign;
    for (const k in s) if (typeof s[k] === "number" && k !== "arm" && k !== "flash") {
      left[k] = changed && k in shownLast ? shownLast[k] - s[k] : (left[k] || 0) * exp(-dt / 0.13);
      s[k] += left[k]; shownLast[k] = s[k];
    }
    const meet = clamp(s.meet, 0, 1) * max(0, facing), heed = s.follow * (1 - meet);   // meet: looks straight at the visitor, wherever the pointer is
    const alive = calm ? 0 : 1 - s.still, w = 2 * PI * clock / 4;

    // Where the visitor is, seen from his face: -1 to 1 each way
    const box = canvas.getBoundingClientRect(), unitPx = box.height / shown(), face = [0, -2, 8.4].map((v, i) => v - view.centre[i]);
    const dx = pointer.here ? pointer.x - (box.left + box.width / 2 + dot(face, right) * unitPx) : 0;
    const dy = pointer.here ? pointer.y - (box.top + box.height / 2 - dot(face, up) * unitPx) : 0;
    const lookX = Math.tanh(dx / (3.2 * unitPx + innerWidth * 0.18)) * heed, lookY = Math.tanh(dy / (3.2 * unitPx + innerHeight * 0.18)) * heed;

    now.eyeX = catchUp(now.eyeX, clamp(lookX * facing - away * s.follow, -1, 1) * LOOK.eyeX + s.eyeX, EYES_FOLLOW, dt);
    now.eyeZ = catchUp(now.eyeZ, -lookY * LOOK.eyeZ + s.eyeZ, EYES_FOLLOW, dt);
    const turnWith = calm ? 0.35 : 1;
    now.yaw = catchUp(now.yaw, mix(pointer.here ? mix(stance.home, stance.toVisitor, s.follow) : stance.home, stance.toVisitor, meet) + (lookX * LOOK.yaw * facing - 40 * away * s.follow) * turnWith, HEAD_FOLLOW, dt);
    now.nod = catchUp(now.nod, lookY * (lookY > 0 ? LOOK.down : LOOK.up) * turnWith, HEAD_FOLLOW, dt);
    now.tilt = catchUp(now.tilt, lookX * 4 * turnWith, HEAD_FOLLOW * 1.6, dt);
    const yaw = clamp(now.yaw + s.yaw, ...stance.yaw), nod = clamp(now.nod + s.nod + 1.2 * alive * sin(2 * w), ...stance.nod), tilt = clamp(now.tilt + s.tilt + 2.5 * alive * sin(w - 0.5), -stance.tilt, stance.tilt);

    // Antennas: springs that lag behind the head
    const pullX = nod - s.hop * 9, pullY = tilt - yaw * 0.35;
    if (!spring.set) Object.assign(spring, { x: pullX, y: pullY, set: true });
    for (let k = 0; k < 4; k++) {
      const h = dt / 4;
      spring.vx += (260 * (pullX - spring.x) - 11 * spring.vx) * h; spring.x += spring.vx * h;
      spring.vy += (260 * (pullY - spring.y) - 11 * spring.vy) * h; spring.y += spring.vy * h;
    }
    const swingX = clamp((spring.x - pullX) * 1.5, -14, 14), swingY = clamp((spring.y - pullY) * 1.5, -14, 14);

    // Joints
    const J = stance.joints, all = mul(move(0, 0, s.hop), turn("z", s.pivot + spin.angle)), at = {};
    at.Robot = all;
    at.Torso = chain(all, move(0, 0, s.bob + 0.06 * alive * sin(2 * w)), J.Torso, turn("z", clamp(yaw - stance.home, -30, 30) * 0.1), turn("y", s.lean + 1.2 * alive * sin(w)));
    at.Head = chain(at.Torso, J.Head, turn("z", yaw), turn("y", tilt), turn("x", nod));
    // The neck leans half as far as the head, but never so far that it touches the rim of the body (checked in Blender)
    const [bx, by] = stance.neck, nx = nod / 2, ny = tilt / 2; let lean = 1;
    if (hypot(bx + nx, by + ny) > NECK_LEAN) {     // the share of the extra lean that just reaches the limit
      const a = nx * nx + ny * ny, b = 2 * (bx * nx + by * ny), c = bx * bx + by * by - NECK_LEAN ** 2;
      lean = clamp((-b + Math.sqrt(max(0, b * b - 4 * a * c))) / (2 * a || 1), 0, 1);
    }
    at.Neck = chain(at.Torso, J.Neck, turn("z", yaw / 2), turn("y", tilt / 2 * lean), turn("x", nod / 2 * lean));
    const splay = calm ? 0 : 5 * soft(abs(spin.speed) / 800);   // spun fast, the antennas fly outwards
    for (const side of ["left", "right"]) at[`Antenna ${side}`] = chain(at.Head, place(J[`Antenna ${side}`]), turn("y", clamp(swingY + s[side === "left" ? "wagLeft" : "wagRight"] + (side === "left" ? splay : -splay), -20, 20)), turn("x", swingX), turnOnly(J[`Antenna ${side}`]));
    if (stance.phone) at.Phone = mul(at.Torso, stance.phone);
    const armLeft = leftArm(s.arm, dt), hoses = {};
    for (const [side, arm] of [["left", armLeft], ["right", stance.rest.right]]) {
      ["Shoulder joint", "Forearm", "Hand"].forEach((n, i) => at[`${n} ${side}`] = mul(at.Torso, arm.joints[i]));
      Object.keys(HOSES).forEach((n, i) => hoses[`${n} ${side}`] = arm.hoses[i]);
    }
    // Eyes slide over the coin, pressed flat enough to pass behind the bitcoin symbol
    const flat = move(now.eyeX, -2.39 * 0.6, now.eyeZ); flat[5] = 0.4;
    at.Eyes = mul(at.Head, flat);

    // Face
    if (clock > blinkAt + 0.3) blinkAt = clock + random(BLINK);
    if (clock < blinkAt && (s.face === "wink" || s.face === "aim")) blinkAt = max(blinkAt, clock + 0.3);   // a blink in the middle of a wink would shut both eyes
    const wanted = FACES[s.face || resting], shut = max(between(clock - blinkAt, 0, 0.08, 0.12, 0.25), clamp(s.blink, 0, 1));
    const weight = (part, shape) => (now.face[part + shape] = catchUp(now.face[part + shape] || 0, shape && wanted[part] === shape ? 1 : 0, 0.055, dt));
    const eyes = [0, 1].map(i => {
      const shapes = { Happy: weight(i, "Happy"), Wide: weight(i, "Wide"), Shut: weight(i, "Shut") };
      const blink = shut * (1 - min(1, shapes.Happy + shapes.Shut));
      for (const k in shapes) shapes[k] *= 1 - blink;
      shapes.Shut += blink;
      return shapes;
    });
    const mouth = {}; for (const k of ["Smile", "Laugh", "Surprised"]) mouth[k] = weight(2, k);
    for (const m of meshes) if (m.shapes)
      reshape(m, m.name.startsWith("Eye") ? eyes[m.name.endsWith("left") ? 0 : 1] : m.name === "Mouth" || m.name === "Tongue" ? mouth : { Open: m.name.includes("left") ? armLeft.open || 0 : 0 });
    // A hand still up, or an antenna swinging out, can reach past the picture as he turns: the camera eases back just that far, and only for that moment
    const out = (m, [x, y, z], room) => abs(dot([0, 1, 2].map(i => m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i] - view.centre[i]), right)) + room;
    const reach = max(arm.frame ? out(at["Hand left"], [0, 0, 0], ROOM.hand) : 0, out(at["Antenna left"], TIP, ROOM.tip), out(at["Antenna right"], [-TIP[0], TIP[1], TIP[2]], ROOM.tip));
    now.wide = catchUp(now.wide, clamp(2 * reach - stance.width, 0, ROOM.most), 2 * reach > stance.width + now.wide ? 0.03 : 0.2, dt); view.width = stance.width + now.wide;
    return { at, hoses, stars: s.stars, turning: clock * 4.2, flash: calm || facing < 0.7 ? 0 : s.flash };
  }

  // ---------- drawing ----------
  function shine(u, m) {              // slide the highlights to where the light now falls on his head
    const axis = k => [m[k * 4], m[k * 4 + 1], m[k * 4 + 2]], x = axis(0), y = axis(1), z = axis(2), s = stance.shine;
    let roll = Math.atan2(dot(x, up), dot(z, up)) - s.roll; roll = clamp(Math.atan2(sin(roll), cos(roll)), -SHINE.roll, SHINE.roll);
    const across = dot(x, s.coin) / SHINE.slide, high = dot(z, s.coin) / SHINE.slide;
    gl.uniform4f(u.uCoinShine, across * cos(roll) - high * sin(roll), across * sin(roll) + high * cos(roll), cos(roll), sin(roll));
    gl.uniform3fv(u.uEarShine, s.ears.flatMap(l => [dot(l, x), dot(l, y), dot(l, z)]));
  }
  function drawAll(prog, pose, onlyPhone = false) {
    for (const m of meshes) {
      if (m.joint === "Phone" ? !stance.phone || prog === shadow && !onlyPhone : onlyPhone) continue;  // its shadow has a map of its own
      if (prog.at.uPhoneShade) gl.uniform1i(prog.at.uPhoneShade, stance.phone && m.joint !== "Phone" ? 1 : 0);
      const collar = m.name === "Neck and head line" ? 1 : m.name === "Leg and hip line" ? 2 : 0;   // a whole black head and hip, cut down to lines only when drawn
      if (collar && prog === shadow) continue;
      const hose = pose.hoses[m.name];
      gl.uniformMatrix4fv(prog.at.uModel, false, hose ? pose.at.Torso : m.name.startsWith("Eye") ? pose.at.Eyes : pose.at[m.joint]);
      gl.uniform1i(prog.at.uHose, hose ? 1 : 0); if (prog.at.uShine) gl.uniform1i(prog.at.uShine, m.name === "Head" ? 1 : 0);
      if (prog.at.uCollar) { gl.uniform1i(prog.at.uCollar, collar); if (collar) gl.uniformMatrix4fv(prog.at.uToNeck, false, backwards(collar === 1 ? pose.at.Neck : pose.at.Robot)); }
      if (hose) { gl.uniform3fv(prog.at.uPath, hose.points); gl.uniform3fv(prog.at.uSide, hose.sides); }
      gl.bindVertexArray(m.array);
      gl.drawElements(gl.TRIANGLES, m.length, gl.UNSIGNED_SHORT, 0);
    }
  }
  const tones = new Float32Array(model.tones.length * 16);
  model.tones.forEach((t, i) => { for (let k = 0; k < 4; k++) tones.set(t.steps[k] || [2, 0, 0, 0], i * 16 + k * 4); });

  function draw(pose) {
    fit();
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget); gl.viewport(0, 0, SHADOW, SHADOW); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(shadow.p); gl.uniformMatrix4fv(shadow.at.uView, false, lightView); gl.uniform1i(shadow.at.uInk, 0); gl.uniform1i(shadow.at.uCast, 1);
    drawAll(shadow, pose);
    gl.bindFramebuffer(gl.FRAMEBUFFER, phoneTarget); gl.clear(gl.DEPTH_BUFFER_BIT); drawAll(shadow, pose, true);

    gl.bindFramebuffer(gl.FRAMEBUFFER, smoothTarget); gl.viewport(0, 0, wide, high);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(figure.p);
    const u = figure.at, halfHigh = shown() / 2;
    gl.uniformMatrix4fv(u.uView, false, flatView(right, up, back, view.centre, halfHigh * wide / high, halfHigh, 30));
    gl.uniformMatrix4fv(u.uLight, false, lightView);
    gl.uniform3fv(u.uToLight, toLight); gl.uniform3fv(u.uInkColour, INK); gl.uniform3fv(u.uRight, right); gl.uniform3fv(u.uUp, up);
    gl.uniformMatrix4fv(u.uToNeck, false, backwards(pose.at.Neck)); gl.uniform1i(u.uCast, 0);
    gl.uniform4fv(u.uTones, tones); gl.uniform1iv(u.uRim, model.tones.map(t => t.rim ? 1 : 0));
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shadowMap); gl.uniform1i(u.uShadow, 0);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, phoneMap); gl.uniform1i(u.uPhoneShadow, 2);
    gl.uniform1iv(u.uCoin, model.tones.map(t => /^(Coin|Symbol|Tongue)/.test(t.name) ? 1 : 0));
    shine(u, pose.at.Head); gl.uniform1i(u.uInk, 0); drawAll(figure, pose);
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); gl.uniform1i(u.uInk, 1); drawAll(figure, pose); gl.disable(gl.CULL_FACE);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, smoothTarget); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, pictureTarget);
    gl.blitFramebuffer(0, 0, wide, high, 0, 0, wide, high, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.DEPTH_TEST); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(outline.p); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, picture); gl.uniform1i(outline.at.uPicture, 1);
    const reach = 0.077 * high / shown(); gl.uniform2f(outline.at.uReach, reach / wide, reach / high); gl.uniform3fv(outline.at.uInkColour, inkOnScreen);
    gl.uniform1f(outline.at.uFlash, pose.at.Phone ? pose.flash : 0);
    gl.uniform1f(outline.at.uStars, pose.stars);
    if (pose.stars) {
      const m = pose.at.Head, from = [m[12] - view.centre[0], m[13] - view.centre[1], m[14] + 1.85 - view.centre[2]], unitPx = high / shown();
      gl.uniform2f(outline.at.uStarsAt, wide / 2 + dot(from, right) * unitPx, high / 2 + dot(from, up) * unitPx); gl.uniform1f(outline.at.uTurning, pose.turning);
      gl.uniform2f(outline.at.uSize, wide, high); gl.uniform1f(outline.at.uUnit, unitPx);
    }
    if (pose.flash && pose.at.Phone) {
      const m = pose.at.Phone, l = SNAP.lens, from = [0, 1, 2].map(i => m[i] * l[0] + m[4 + i] * l[1] + m[8 + i] * l[2] + m[12 + i] - view.centre[i]), unitPx = high / shown();
      gl.uniform2f(outline.at.uFlashAt, wide / 2 + dot(from, right) * unitPx, high / 2 + dot(from, up) * unitPx);
      gl.uniform2f(outline.at.uSize, wide, high); gl.uniform1f(outline.at.uUnit, unitPx);
    }
    gl.bindVertexArray(null); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---------- running: only while he is on screen ----------
  let last = 0, request = 0, onScreen = true, paused = false;
  const stats = { frames: 0, work: 0 };
  function tick(time) {
    request = requestAnimationFrame(tick);
    const start = performance.now(), dt = clamp((time - last) / 1000, 0, 0.05); last = time;
    draw(stats.pose = step(dt)); stats.frames++; stats.act = act; stats.work += performance.now() - start;
  }
  const watcher = new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting; run();
  });
  function run() {
    cancelAnimationFrame(request);
    if (onScreen && !paused) { last = performance.now(); request = requestAnimationFrame(tick); }
  }
  watcher.observe(canvas);
  function stand(name) {
    setStance(name); act = null; bag = []; next = clock + 0.8; began = 0; arm.frame = 0; arm.pose = arm.from = null; spin.angle = spin.speed = spin.goal = spin.count = 0; spin.flung = -99; spring.set = false;
    now.yaw = stance.home; now.nod = now.tilt = 0; for (const k in left) left[k] = shownLast[k] = 0;
  }
  function hold() {                   // back to the pose he starts from, the one in the still picture, and stay there
    paused = true; run();
    clock = 0; blinkAt = 2; restUntil = 8; resting = "drawn"; spin.held = false; spin.id = null; canvas.style.cursor = "";
    Object.assign(now, { eyeX: 0, eyeZ: 0, reach: 0, face: {} }); stand(stance.name); draw(step(0));
  }
  addEventListener("resize", () => { if (paused) draw(step(0)); }, on);

  return {
    acts: Object.keys(acts), play, stats, gl,
    stand,
    get stance() { return stance.name; },
    setAuto(value) { auto = value; next = clock + 1; },
    look(x, y) { Object.assign(pointer, { x, y, here: true }); },
    freeze(seconds, name, angle = 0) {  // for checks: one exact moment of an act, or turned round by an angle, nothing else running
      cancelAnimationFrame(request); watcher.disconnect(); auto = false; act = null; clock = 0; began = 0; blinkAt = 1e9; restUntil = 1e9;
      Object.assign(spin, { angle, seen: angle, speed: 0, goal: 0, held: !!angle, from: { at: 9, angle: 0 } });
      if (name) act = name;
      let pose; for (let i = 0; i <= Math.round(seconds * 60); i++) pose = step(i ? 1 / 60 : 0);
      draw(pose); return pose;
    },
    pause() { if (!paused) hold(); }, resume() { if (paused) { paused = false; canvas.style.cursor = "grab"; run(); } }, get paused() { return paused; },
    stop() { cancelAnimationFrame(request); watcher.disconnect(); listeners.abort(); },
  };
}
