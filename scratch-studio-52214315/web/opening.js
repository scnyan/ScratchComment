"use strict";

/*
 * Opening: the two studios are brushed on side by side and crossed with one ×. Pictures and
 * members wind together into a single drop of ink, and the ink writes 悪魔合体 stroke by
 * stroke. The finished lettering then travels to its place in the page while the dark
 * ground dissolves around it.
 *
 * The lettering is the original artwork. title-order.webp only says when each of its
 * pixels is laid down (see tools/bake_title.py), so the last frame is the artwork itself.
 */
(() => {
    const root = document.documentElement;
    const opening = document.getElementById("opening");
    const replay = document.getElementById("replay-intro");
    const skip = document.getElementById("opening-skip");
    const inkCanvas = document.getElementById("opening-ink");
    const castCanvas = document.getElementById("opening-cast");
    const heroTitle = document.getElementById("hero-title");
    const themeColour = document.querySelector("meta[name=theme-color]");
    const pageColour = themeColour.content;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const visitKey = "akuma-opening-v21";

    const WIND = 2.5;               // the meeting starts to turn
    const GATHER = 3.35;            // everything has become one drop
    const WRITE = 4.61;             // baked length of the writing
    const HOLD = .55;
    const RELEASE = 1.25;           // ground dissolves, lettering moves to the page
    const WRITTEN = GATHER + WRITE;
    const LEAVE = WRITTEN + HOLD;
    const END = LEAVE + RELEASE;
    const ASPECT = 864 / 1536;
    // Camera stops: seconds into the writing, centre inside the artwork, 0 = close-up, 1 = whole
    const CAMERA = [
        [-.3, .364, .292, 0], [.92, .364, .292, .07],
        [1.27, .652, .3, 0], [2.6, .668, .33, .09],
        [2.98, .35, .74, 0], [3.52, .35, .75, .05],
        [3.84, .66, .75, .02], [4.2, .665, .745, .12],
        [4.78, .515, .5, 1],
    ];

    const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
    const mix = (from, to, amount) => from + (to - from) * amount;
    const ease = value => { const t = clamp(value); return t * t * t * (t * (t * 6 - 15) + 10); };
    const settle = value => 1 - Math.pow(1 - clamp(value), 3.4);

    let assets, painter, run = 0, frame = 0, cast = [];

    function picture(source) {
        const image = new Image();
        image.decoding = "async";
        image.src = source;
        return image.decode().then(() => image);
    }

    function load() {
        assets ??= (async () => {
            const members = fetch("/media/weekly-cast.json").then(response => {
                if (!response.ok) throw new Error("cast");
                return response.json();
            }).then(({counts}) => Promise.all(["kaso", "ruru"].map(async (group, side) => {
                const sheets = await Promise.all(Array.from({length: Math.ceil(counts[group] / 36)},
                    (_, index) => picture(`/media/${group}-weekly-${index}.webp`).catch(() => null)));
                return {side, count: counts[group], sheets: sheets.map(cutCircles)};
            }))).catch(() => []);
            const download = name => fetch(name).then(response => {
                if (!response.ok) throw new Error(name);
                return response.blob();
            });
            // The page began these downloads in its head; one lost on the way is asked for again.
            const texture = name => (window.openingFiles?.[name] ?? download(name)).catch(() => download(name)).catch(() => download(name))
                .then(blob => createImageBitmap(blob, {premultiplyAlpha: "none", colorSpaceConversion: "none"}));
            // A slow connection should not hold the lettering back: the members are optional.
            const [ink, order, atlas, left, right, groups] = await Promise.all([
                texture("/media/title-ink.webp?v=3"), texture("/media/title-order.webp?v=3"), texture("/media/versus.webp?v=1"),
                texture("/media/kaso-studio.webp?v=4"), texture("/media/ruru-studio.webp?v=4"),
                Promise.race([members, new Promise(resolve => setTimeout(resolve, 3500, []))]),
            ]);
            return {ink, order, atlas, left, right, groups};
        })().catch(error => { assets = undefined; throw error; });
        return assets;
    }

    function cutCircles(sheet) {
        if (!sheet) return null;
        const canvas = document.createElement("canvas");
        canvas.width = sheet.naturalWidth;
        canvas.height = sheet.naturalHeight;
        const context = canvas.getContext("2d");
        context.beginPath();
        for (let y = 26; y < canvas.height; y += 52)
            for (let x = 26; x < canvas.width; x += 52) {
                context.moveTo(x + 25, y);
                context.arc(x, y, 25, 0, 7);
            }
        context.clip();
        context.drawImage(sheet, 0, 0);
        return canvas;
    }

    // The meeting: each studio's own thumbnail is swept on with a wide brush, its name is
    // written, and the × falls between them. Then everything is wound into one drop.
    const SMOKE = `
        float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float noise(vec2 p) {
            vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
            return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        float cloud(vec2 p) {
            float sum = 0., gain = .5;
            for (int i = 0; i < 4; i++) { sum += gain * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.1; gain *= .5; }
            return sum;
        }
        // Ink smoke drifting in the dark
        vec3 dark(vec2 q, vec2 size, float clock, float smoke, out float wisps) {
            vec2 flow = q * 1.5 + vec2(clock * .035, -clock * .02);
            wisps = cloud(flow + 1.7 * cloud(flow * 1.3 + 3.));
            float rim = smoothstep(.15, .95, length(q * vec2(size.x > size.y ? .62 : 1., size.x > size.y ? 1. : .62)));
            return vec3(.012, .013, .024) + smoke * rim * smoothstep(.36, .86, wisps) * vec3(.42, .43, .50);
        }`;
    const MEETING = `#version 300 es
        precision highp float;
        uniform sampler2D atlas, left, right;
        uniform vec2 size, middle;
        uniform vec4 panelA, panelB, nameA, nameB, cross;   // centre and size, in pixels
        uniform float clock, smoke, drop, wind, photoA, photoB, writeA, writeB, slash;
        out vec4 colour;
        ${SMOKE}
        vec2 local(vec2 px, vec4 box, float tilt) {
            vec2 d = px - box.xy; float c = cos(tilt), s = sin(tilt);
            return vec2(c * d.x + s * d.y, c * d.y - s * d.x) / box.zw + .5;
        }
        // A flat brush going back and forth across the paper; t runs 0..1
        float sweep(vec2 uv, float t, float seed) {
            if (uv.x < -.12 || uv.x > 1.12 || uv.y < -.12 || uv.y > 1.12) return 0.;
            float rows = 4., y = uv.y + .035 * (noise(vec2(uv.x * 5., seed)) - .5);
            float row = clamp(floor(y * rows), 0., rows - 1.);
            float x = mod(row, 2.) < .5 ? uv.x : 1. - uv.x;
            float hair = noise(vec2(uv.y * 150., seed + row)) * .6 + noise(vec2(uv.y * 46., seed + 9.)) * .4;
            float front = (t * (1. + (rows - 1.) * .42) - row * .42) * 1.5 - .12;
            float laid = smoothstep(0., .05, front - x - hair * .24);
            float ends = min(uv.x, 1. - uv.x) + .02 - hair * .07 - .035 * noise(vec2(uv.y * 9., seed));
            float sides = min(uv.y, 1. - uv.y) + .012 - .05 * noise(vec2(uv.x * 7., seed + 4.)) - .012 * noise(vec2(uv.x * 60., seed));
            // bristles leave hairlines of bare paper as the brush lifts
            float bare = smoothstep(.74, .8, noise(vec2(uv.x * 5. + seed, uv.y * 210.))) * smoothstep(.2, .02, min(uv.x, 1. - uv.x));
            return laid * smoothstep(0., .008, ends) * smoothstep(0., .008, sides) * (1. - bare);
        }
        vec3 photo(sampler2D image, vec2 uv, float shape) {
            vec2 st = uv; st.y = (uv.y - .5) * shape + .5;
            st = (st - .5) * 1.09 + .5;             // the torn edge should not eat the picture
            vec3 c = texture(image, clamp(st, .003, .997)).rgb;
            return c * mix(.78, 1., smoothstep(.75, .3, length(uv - .5)));
        }
        // rows: where this lettering sits in the atlas. Returns ink and the dark breath around it.
        vec2 letters(vec2 uv, vec2 rows, float now) {
            if (uv.x <= 0. || uv.x >= 1. || uv.y <= 0. || uv.y >= 1.) return vec2(0.);
            vec2 st = vec2(uv.x, mix(rows.x, rows.y, clamp(uv.y, .004, .996)));
            vec2 here = texture(atlas, st).rg;
            vec2 far = textureLod(atlas, st, 4.5).rg;
            return vec2(here.r * smoothstep(0., .012, now - here.g),
                far.r * smoothstep(0., .1, now - min(1., far.g / max(far.r, .04))));
        }
        void main() {
            vec2 px = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
            float unit = min(size.x, size.y), wisps;
            vec2 q = (px - middle) / unit;
            vec3 back = dark(q, size, clock, smoke, wisps);

            // Winding up: the picture turns and falls into the middle, the centre first
            vec2 p = px; float gone = 0.;
            if (wind > 0.) {
                float r = length(q), pull = wind * wind * (3. - 2. * wind);
                float turn = -pull * (2.4 + 2.6 * exp(-r * 2.6));
                vec2 w = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * q / max(.02, 1. - pull);
                p = middle + w * unit;
                gone = pull;
            }
            float shapeA = 1.3333 * panelA.w / panelA.z, shapeB = 1.5584 * panelB.w / panelB.z;
            vec2 a = local(p, panelA, -.035), b = local(p, panelB, .03);
            vec3 c = back;
            c = mix(c, vec3(.90, .22, .25), sweep((a - .5) * .94 + .5 + vec2(.022, -.03), photoA * 1.25, 3.));
            c = mix(c, photo(left, a, shapeA), sweep(a, photoA * 1.25 - .2, 5.));
            c = mix(c, vec3(.60, .42, 1.), sweep((b - .5) * .94 + .5 + vec2(-.022, .03), photoB * 1.25, 13.));
            c = mix(c, photo(right, b, shapeB), sweep(b, photoB * 1.25 - .2, 17.));

            vec2 one = letters(local(p, nameA, -.035), vec2(576., 864.) / 1152., writeA);
            vec2 two = letters(local(p, nameB, .03), vec2(864., 1152.) / 1152., writeB);
            vec2 mark = letters(local(p, cross, 0.), vec2(0., 576.) / 1152., slash);
            c *= 1. - .8 * clamp(max(one.y, two.y) * 1.5, 0., 1.);
            c = mix(c, vec3(.98), max(one.x, two.x));
            c *= 1. - .72 * clamp(mark.y * 1.3, 0., 1.);
            c = mix(c, vec3(.98), mark.x);
            // colour drains to white ink on the way in
            float ink = dot(c - back, vec3(.33));
            c = mix(c, back + vec3(max(0., ink) * 1.5), smoothstep(.35, .9, gone));
            c = mix(c, back, smoothstep(.86, 1., gone));

            if (drop > 0.) {
                float t = atan(q.y, q.x), r = length(q);
                float edge = drop * (.86 + .16 * sin(t * 2. + clock * 5.) + .07 * sin(t * 5. - clock * 7.) + .04 * sin(t * 9. + 2.));
                c = mix(c, vec3(1.), 1. - smoothstep(edge - .006, edge + .002, r));
            }
            colour = vec4(c, 1.);
        }`;

    const VERTEX = `#version 300 es
        in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`;
    const FRAGMENT = `#version 300 es
        precision highp float;
        precision highp sampler2D;
        uniform sampler2D ink, order;
        uniform vec2 size, middle;
        uniform vec4 place;             // centre x, y and width, height of the artwork, in pixels
        uniform float now, clock, drop, melt, smoke;
        out vec4 colour;

        ${SMOKE}
        // Seconds since the brush passed one texel; negative while it is still dry.
        float age(ivec2 at) {
            vec4 t = texelFetch(order, clamp(at, ivec2(0), ivec2(1535, 863)), 0);
            float code = floor(t.r * 255. + .5) * 32. + floor((t.g * 255. + .5) / 8.);
            return code < .5 ? -9. : now - code / 4095. * 6.;
        }
        void main() {
            vec2 px = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
            float unit = min(size.x, size.y);
            vec2 q = (px - middle) / unit;
            float wisps;
            vec3 ground = dark(q, size, clock, smoke, wisps);

            // The lettering
            vec2 uv = (px - place.xy) / place.zw + .5;
            float letter = 0.; vec3 paint = vec3(1.);
            if (uv.x > 0. && uv.x < 1. && uv.y > 0. && uv.y < 1.) {
                vec4 body = texture(ink, uv);
                vec2 st = uv * vec2(1536., 864.) - .5; ivec2 i = ivec2(floor(st)); vec2 f = fract(st);
                vec4 ages = vec4(age(i), age(i + ivec2(1, 0)), age(i + ivec2(0, 1)), age(i + ivec2(1, 1)));
                vec4 wet = smoothstep(0., .022, ages);
                float laid = mix(mix(wet.x, wet.y, f.x), mix(wet.z, wet.w, f.x), f.y);
                float old = max(max(ages.x, ages.y), max(ages.z, ages.w));
                // Fresh ink is cool and slightly thin just behind the brush; it dries to the artwork's own white.
                float dry = smoothstep(.0, .34, old);
                float grain = noise(uv * vec2(900., 620.));
                paint = mix(mix(vec3(.60, .67, .86), vec3(.80, .85, .97), smoothstep(0., .07, old)) + (grain - .5) * .08, body.rgb, dry);
                letter = body.a * laid;
            }

            // One drop, made of everyone
            if (drop > 0.) {
                float a = atan(q.y, q.x), r = length(q);
                float edge = drop * (.86 + .16 * sin(a * 2. + clock * 5.) + .07 * sin(a * 5. - clock * 7.) + .04 * sin(a * 9. + 2.));
                float bead = 1. - smoothstep(edge - .006, edge + .002, r);
                letter = max(letter, bead);
                paint = mix(paint, vec3(1.), bead);
            }

            // The ground opens like ink thinning in water: red from one side, violet from the other
            float cover = 1.; vec3 stain = vec3(0.);
            if (melt > 0.) {
                float field = .62 * cloud(q * 2.1 + 11.) + .24 * cloud(q * 7. + 2.) + .34 * abs(q.x) + .08;
                float line = melt * 1.25;
                cover = smoothstep(line - .035, line + .05, field);
                float glow = smoothstep(line + .3, line, field) * smoothstep(0., .12, melt);
                stain = mix(vec3(.62, .12, .16), vec3(.36, .22, .66), smoothstep(-.14, .14, q.x + .12 * (wisps - .5))) * glow * .8;
            }
            vec3 back = (ground + stain) * cover;
            colour = vec4(mix(back, paint, letter), mix(cover, 1., letter));
        }`;

    function createPainter({ink, order, atlas, left, right}) {
        const gl = inkCanvas.getContext("webgl2", {alpha: true, premultipliedAlpha: true, antialias: false});
        if (!gl) return null;
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        const samplers = {ink, order, atlas, left, right};
        Object.entries(samplers).forEach(([name, source], unit) => {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
            const smooth = name !== "order";
            if (smooth) gl.generateMipmap(gl.TEXTURE_2D);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        });
        const scenes = [];
        for (const source of [MEETING, FRAGMENT]) {
            const program = gl.createProgram();
            for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, source]]) {
                const shader = gl.createShader(type);
                gl.shaderSource(shader, text);
                gl.compileShader(shader);
                gl.attachShader(program, shader);
            }
            gl.bindAttribLocation(program, 0, "p");
            gl.linkProgram(program);
            if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
            gl.useProgram(program);
            const at = {};
            for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i--;) {
                const {name} = gl.getActiveUniform(program, i);
                at[name] = gl.getUniformLocation(program, name);
                if (name in samplers) gl.uniform1i(at[name], Object.keys(samplers).indexOf(name));
            }
            scenes.push({program, at});
        }
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        return {
            lost: () => gl.isContextLost(),
            // boxes are in CSS pixels, values are plain numbers
            draw(scene, width, height, scale, boxes, values) {
                const w = Math.round(width * scale), h = Math.round(height * scale);
                if (inkCanvas.width !== w || inkCanvas.height !== h) { inkCanvas.width = w; inkCanvas.height = h; }
                const {program, at} = scenes[scene];
                gl.useProgram(program);
                gl.viewport(0, 0, w, h);
                gl.uniform2f(at.size, w, h);
                for (const [name, box] of Object.entries(boxes))
                    gl[`uniform${box.length}f`](at[name], ...box.map(value => value * scale));
                for (const [name, value] of Object.entries(values)) gl.uniform1f(at[name], value);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
            },
        };
    }

    // Two arms of one spiral. Values are fixed per member so every replay is the same film.
    function arrange(groups) {
        const list = [];
        for (const {side, count, sheets} of groups) {
            for (let i = 0; i < count; i++) {
                const sheet = sheets[Math.floor(i / 36)];
                if (!sheet) continue;
                const random = seed => { const v = Math.sin((i + 1) * seed + side * 41.7) * 43758.5453; return v - Math.floor(v); };
                list.push({
                    sheet, tile: i % 36, side,
                    along: (i + random(12.98) * 5) / count,
                    lane: (random(78.23) + random(37.71) - 1),
                    depth: .55 + .75 * random(93.98) ** 1.6,
                });
            }
        }
        return list.sort((a, b) => a.depth - b.depth);
    }

    const MEET = 1.95;              // length of the members' own flight
    function drawCast(time, width, height, middle, scale) {
        const context = castCanvas.getContext("2d");
        const w = Math.round(width * scale), h = Math.round(height * scale);
        if (castCanvas.width !== w || castCanvas.height !== h) { castCanvas.width = w; castCanvas.height = h; }
        context.setTransform(scale, 0, 0, scale, 0, 0);
        context.clearRect(0, 0, width, height);
        if (time <= 0 || time >= MEET) return;
        const reach = Math.hypot(width, height) * .62;
        const base = clamp(Math.min(width, height) * .1, 40, 84);
        const squash = width > height ? .72 : 1.22;
        for (const member of cast) {
            const begin = member.along * .86;
            const t = clamp((time - begin) / (MEET - .5 + member.along * .46 - begin));
            if (t <= 0 || t >= 1) continue;
            const pull = t * t * (1.9 - .9 * t);
            const radius = reach * (1 - pull) * (1 + member.lane * .34);
            const angle = (member.side ? 0 : Math.PI) + member.lane * .5 * (1 - t * .5) - .35 + pull * 3.5;
            const x = width / 2 + Math.cos(angle) * radius;
            const y = middle + Math.sin(angle) * radius * squash;
            const size = base * member.depth * (.2 + .8 * Math.pow(1 - pull, .55));
            context.globalAlpha = clamp(t * 7) * clamp((1 - t) * 7) * mix(.5, 1, clamp((member.depth - .55) / .5));
            context.drawImage(member.sheet, member.tile % 6 * 52, Math.floor(member.tile / 6) * 52, 52, 52,
                x - size / 2, y - size / 2, size, size);
        }
        context.globalAlpha = 1;
    }

    function camera(write, width, height) {
        const whole = Math.min(width * 1.2, height * 1.5);
        const close = Math.max(whole * 1.45, Math.min(width / .43, height * 2.5));
        let index = 0;
        while (index < CAMERA.length - 2 && write > CAMERA[index + 1][0]) index++;
        const from = CAMERA[index], to = CAMERA[index + 1];
        const t = ease((write - from[0]) / (to[0] - from[0]));
        const w = close * Math.pow(whole / close, mix(from[3], to[3], t));
        const x = mix(from[1], to[1], t), y = mix(from[2], to[2], t);
        return [width / 2 + (.5 - x) * w, height / 2 + (.5 - y) * w * ASPECT, w, w * ASPECT];
    }

    // Side by side on a wide screen, one above the other on a phone
    function meeting(time, width, height) {
        const wide = width > height * 1.05;
        const shape = 1.45;
        const w = wide ? Math.min(width * .41, height * .60 * shape) : Math.min(width * .90, height * .31 * shape);
        const h = w / shape, name = w * (wide ? .86 : .84), tall = name * 288 / 1024;
        const x = width / 2, y = height / 2;
        const apart = wide ? [w * .5 + width * .073, height * .022] : [width * .015, h * .5 + height * .043];
        // the two sides lean in, and jump when the × lands
        const lean = 1 - settle((time - .1) / 2.2), push = wide ? [lean * w * .07, 0] : [0, lean * h * .10];
        let shakeX = 0, shakeY = 0, punch = 1;
        for (const [hit, force] of [[1.72, .6], [2.0, 1]]) {
            const since = time - hit;
            if (since > 0 && since < .5) {
                const fade = Math.exp(-since * 11) * force * w * .02;
                shakeX += Math.sin(since * 61) * fade; shakeY += Math.cos(since * 53) * fade;
                punch += .035 * force * Math.exp(-since * 9);
            }
        }
        const box = (cx, cy, bw, bh) => [x + (cx - x) * punch + shakeX, y + (cy - y) * punch + shakeY, bw * punch, bh * punch];
        const ax = x - apart[0] - push[0], ay = y - apart[1] - push[1], bx = x + apart[0] + push[0], by = y + apart[1] + push[1];
        const markWide = wide ? Math.min(width * .24, w * .6) : Math.min(width * .40, height * .23);   // a sign between two names, not a picture
        return {
            panelA: box(ax, ay, w, h), panelB: box(bx, by, w, h),
            nameA: wide ? box(ax - w * .05, ay + h * .5 + tall * .18, name, tall) : box(ax - w * .07, ay - h * .5 - tall * .16, name, tall),
            nameB: wide ? box(bx + w * .05, by + h * .5 + tall * .18, name, tall) : box(bx + w * .07, by + h * .5 + tall * .16, name, tall),
            cross: box(x, y, markWide, markWide * 576 / 1024),
        };
    }

    function render(time) {
        // The film covers the tallest the screen can get; its middle is the middle of what is visible now.
        const frameBox = opening.getBoundingClientRect();
        const width = frameBox.width, height = frameBox.height;
        const visible = Math.min(innerHeight, height);
        const scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(3.2e6 / (width * height)));
        const middle = [width / 2, visible / 2];
        const write = time - GATHER;
        const beadSize = time < GATHER ? .085 * settle((time - GATHER + .5) / .45) : .085 * (1 - clamp((time - GATHER) / .09));
        const drop = time > GATHER - .5 ? beadSize : 0;
        const smoke = clamp(time / .8);
        drawCast((time - 1.9) * MEET / (GATHER - 1.9), width, height, visible / 2, scale);
        if (time < GATHER) {
            painter.draw(0, width, height, scale, {middle, ...meeting(time, width, visible)}, {
                clock: time, smoke, drop, wind: clamp((time - WIND) / (GATHER - .12 - WIND)),
                photoA: clamp((time - .08) / .72), photoB: clamp((time - .34) / .72),
                writeA: clamp((time - .62) / .86) * 1.03, writeB: clamp((time - .86) / .86) * 1.03,
                slash: clamp((time - 1.58) / .46) * 1.35,
            });
            return;
        }

        let place = camera(write, width, visible);
        // The brush landing is felt, briefly, at the first stroke of each character
        for (const hit of [0, 1.2, 2.97, 3.79]) {
            const since = write - hit - .05;
            if (since > 0 && since < .4) place[1] += Math.sin(since * 46) * Math.exp(-since * 13) * place[3] * .011;
        }
        // Lay the page out while the finished lettering stands still, so the hand-over itself never stalls
        if (time > WRITTEN + .12) root.classList.add("opening-warm");
        const leave = clamp((time - LEAVE) / RELEASE);
        if (leave > 0) {
            if (root.classList.contains("opening-cover")) {
                opening.classList.add("leaving");
                root.classList.remove("opening-cover");
            }
            const box = heroTitle.getBoundingClientRect();
            const t = ease(leave / .62);
            const target = [box.left - frameBox.left + box.width / 2, box.top - frameBox.top + box.height / 2, box.width, box.height];
            place = place.map((value, index) => mix(value, target[index], t));
        }
        painter.draw(1, width, height, scale, {middle, place}, {
            now: write, clock: time, drop, melt: settle((leave - .2) / .8), smoke,
        });
    }

    function stop() {
        run++;
        cancelAnimationFrame(frame);
        if (opening.open) opening.close();
        opening.classList.remove("playing", "leaving", "fading");
        root.classList.remove("opening-boot", "opening-active", "opening-cover", "opening-warm");
        themeColour.content = pageColour;
        castCanvas.width = castCanvas.width;
        dispatchEvent(new Event("opening:done"));
    }

    // Leaving early is a short dissolve, never a cut
    function leaveEarly() {
        if (!opening.open || opening.classList.contains("fading")) return;
        root.classList.remove("opening-cover", "opening-warm", "opening-active");
        opening.classList.add("fading");
        setTimeout(stop, motion.matches ? 0 : 420);
    }

    async function play() {
        if (opening.open || motion.matches || typeof opening.showModal !== "function") return stop();
        const id = ++run;
        try { sessionStorage.setItem(visitKey, "seen"); } catch {}
        scrollTo({top: 0, behavior: "instant"});
        opening.showModal();
        root.classList.add("opening-active", "opening-cover");
        themeColour.content = "#030306";
        root.classList.remove("opening-boot", "veiled");      // the same runners go on, now inside the film
        try {
            const ready = await Promise.race([load(),
                new Promise((_, reject) => setTimeout(reject, 9000, new Error("slow")))]);
            if (id !== run) return;
            if (!painter || painter.lost()) painter = createPainter(ready);
            if (!painter) return leaveEarly();
            cast = arrange(ready.groups);
            await heroTitle.decode().catch(() => {});
        } catch {
            if (id === run) leaveEarly();
            return;
        }
        if (id !== run) return;
        if (opening.classList.contains("fading")) return;
        opening.classList.add("playing");
        let time = 0, last;
        const tick = stamp => {
            if (id !== run) return;
            // A stalled frame pauses the film instead of skipping strokes
            time += Math.min(.05, (stamp - (last ?? stamp)) / 1000);
            last = stamp;
            if (time >= END) return stop();
            render(time);
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname))       // hold one frame while designing
            addEventListener("opening:seek", event => { cancelAnimationFrame(frame); render(event.detail); });
    }

    opening.addEventListener("cancel", event => { event.preventDefault(); leaveEarly(); });
    skip.addEventListener("click", leaveEarly);
    replay.addEventListener("click", play);
    const motionChanged = () => {
        replay.hidden = motion.matches;
        if (motion.matches && opening.open) stop();
    };
    motion.addEventListener("change", motionChanged);
    motionChanged();
    if (root.classList.contains("opening-boot")) play();
    else dispatchEvent(new Event("opening:done"));
})();
