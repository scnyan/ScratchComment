"use strict";

/*
 * Opening: two studios' members spiral together, become one drop of ink, and the
 * ink writes 悪魔合体 stroke by stroke. The finished lettering then travels to its
 * place in the page while the dark ground dissolves around it.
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
    const names = Array.from(opening.querySelectorAll(".opening-name"));
    const heroTitle = document.getElementById("hero-title");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const visitKey = "akuma-opening-v20";

    const GATHER = 1.95;            // members meet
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
            const texture = name => fetch(name).then(response => {
                if (!response.ok) throw new Error(name);
                return response.blob();
            }).then(blob => createImageBitmap(blob, {premultiplyAlpha: "none", colorSpaceConversion: "none"}));
            // A slow connection should not hold the lettering back: the members are optional.
            const [ink, order, groups] = await Promise.all([
                texture("/media/title-ink.webp?v=3"), texture("/media/title-order.webp?v=3"),
                Promise.race([members, new Promise(resolve => setTimeout(resolve, 3500, []))]),
            ]);
            return {ink, order, groups};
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

    const VERTEX = `#version 300 es
        in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`;
    const FRAGMENT = `#version 300 es
        precision highp float;
        precision highp sampler2D;
        uniform sampler2D ink, order;
        uniform vec2 size;
        uniform vec4 place;             // centre x, y and width, height of the artwork, in pixels
        uniform float now, clock, drop, melt, smoke;
        out vec4 colour;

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
        // Seconds since the brush passed one texel; negative while it is still dry.
        float age(ivec2 at) {
            vec4 t = texelFetch(order, clamp(at, ivec2(0), ivec2(1535, 863)), 0);
            float code = floor(t.r * 255. + .5) * 32. + floor((t.g * 255. + .5) / 8.);
            return code < .5 ? -9. : now - code / 4095. * 6.;
        }
        void main() {
            vec2 px = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
            float unit = min(size.x, size.y);
            vec2 q = (px - size * .5) / unit;

            // Ink smoke drifting in the dark
            vec2 flow = q * 1.5 + vec2(clock * .035, -clock * .02);
            float wisps = cloud(flow + 1.7 * cloud(flow * 1.3 + 3.));
            float rim = smoothstep(.15, .95, length(q * vec2(size.x > size.y ? .62 : 1., size.x > size.y ? 1. : .62)));
            vec3 ground = vec3(.012, .013, .024) + smoke * rim * smoothstep(.36, .86, wisps) * vec3(.42, .43, .50);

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

    function createPainter({ink, order}) {
        const gl = inkCanvas.getContext("webgl2", {alpha: true, premultipliedAlpha: true, antialias: false});
        if (!gl) return null;
        const program = gl.createProgram();
        for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
        }
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        [ink, order].forEach((source, unit) => {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
            const smooth = unit === 0;
            if (smooth) gl.generateMipmap(gl.TEXTURE_2D);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        });
        const at = Object.fromEntries(["ink", "order", "size", "place", "now", "clock", "drop", "melt", "smoke"]
            .map(name => [name, gl.getUniformLocation(program, name)]));
        gl.uniform1i(at.ink, 0);
        gl.uniform1i(at.order, 1);
        return {
            lost: () => gl.isContextLost(),
            draw({width, height, scale, place, now, clock, drop, melt, smoke}) {
                const w = Math.round(width * scale), h = Math.round(height * scale);
                if (inkCanvas.width !== w || inkCanvas.height !== h) { inkCanvas.width = w; inkCanvas.height = h; }
                gl.viewport(0, 0, w, h);
                gl.uniform2f(at.size, w, h);
                gl.uniform4f(at.place, ...place.map(value => value * scale));
                gl.uniform1f(at.now, now);
                gl.uniform1f(at.clock, clock);
                gl.uniform1f(at.drop, drop);
                gl.uniform1f(at.melt, melt);
                gl.uniform1f(at.smoke, smoke);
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

    function drawCast(time, width, height, scale) {
        const context = castCanvas.getContext("2d");
        const w = Math.round(width * scale), h = Math.round(height * scale);
        if (castCanvas.width !== w || castCanvas.height !== h) { castCanvas.width = w; castCanvas.height = h; }
        context.setTransform(scale, 0, 0, scale, 0, 0);
        context.clearRect(0, 0, width, height);
        if (time >= GATHER) return;
        const reach = Math.hypot(width, height) * .62;
        const base = clamp(Math.min(width, height) * .1, 40, 84);
        const squash = width > height ? .72 : 1.22;
        for (const member of cast) {
            const begin = member.along * .86;
            const t = clamp((time - begin) / (GATHER - .5 + member.along * .46 - begin));
            if (t <= 0 || t >= 1) continue;
            const pull = t * t * (1.9 - .9 * t);
            const radius = reach * (1 - pull) * (1 + member.lane * .34);
            const angle = (member.side ? 0 : Math.PI) + member.lane * .5 * (1 - t * .5) - .35 + pull * 3.5;
            const x = width / 2 + Math.cos(angle) * radius;
            const y = height / 2 + Math.sin(angle) * radius * squash;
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

    function render(time) {
        const width = innerWidth, height = innerHeight;
        const scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(3.2e6 / (width * height)));
        const write = time - GATHER;
        let place = camera(write, width, height);

        // The brush landing is felt, briefly, at the first stroke of each character
        for (const hit of [0, 1.2, 2.97, 3.79]) {
            const since = write - hit - .05;
            if (since > 0 && since < .4) place[1] += Math.sin(since * 46) * Math.exp(-since * 13) * place[3] * .011;
        }
        const leave = clamp((time - LEAVE) / RELEASE);
        if (leave > 0) {
            opening.classList.add("leaving");
            const box = heroTitle.getBoundingClientRect();
            const t = ease(leave / .62);
            const target = [box.left + box.width / 2, box.top + box.height / 2, box.width, box.height];
            place = place.map((value, index) => mix(value, target[index], t));
        }
        const bead = time < GATHER ? .085 * settle((time - GATHER + .62) / .55)
            : .085 * (1 - clamp((time - GATHER) / .09));
        drawCast(time, width, height, scale);
        painter.draw({
            width, height, scale, place, now: write, clock: time, drop: time > GATHER - .62 ? bead : 0,
            melt: settle((leave - .2) / .8), smoke: clamp(time / .8),
        });
        const shown = clamp(time / .35) * (1 - clamp((time - .95) / .35));
        names.forEach((name, index) => {
            name.style.opacity = shown;
            name.style.transform = `translateX(${(index ? 1 : -1) * mix(26, 0, settle(time / .8)) + (index ? -1 : 1) * 60 * ease((time - .8) / .6)}px)`;
        });
    }

    function stop() {
        run++;
        cancelAnimationFrame(frame);
        opening.classList.remove("playing", "leaving");
        if (opening.open) opening.close();
        root.classList.remove("opening-boot", "opening-active");
        castCanvas.width = castCanvas.width;
        dispatchEvent(new Event("opening:done"));
    }

    async function play() {
        if (opening.open || motion.matches || typeof opening.showModal !== "function") return stop();
        const id = ++run;
        try { sessionStorage.setItem(visitKey, "seen"); } catch {}
        scrollTo({top: 0, behavior: "instant"});
        opening.showModal();
        root.classList.add("opening-active");
        root.classList.remove("opening-boot");
        try {
            const ready = await Promise.race([load(),
                new Promise((_, reject) => setTimeout(reject, 9000, new Error("slow")))]);
            if (id !== run) return;
            if (!painter || painter.lost()) painter = createPainter(ready);
            if (!painter) return stop();
            cast = arrange(ready.groups);
            await heroTitle.decode().catch(() => {});
        } catch {
            if (id === run) stop();
            return;
        }
        if (id !== run) return;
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

    opening.addEventListener("cancel", event => { event.preventDefault(); stop(); });
    skip.addEventListener("click", stop);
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
