"use strict";

(() => {
    const opening = document.getElementById("opening");
    const skip = document.getElementById("skip-intro");
    const replay = document.getElementById("replay-intro");
    const canvas = document.getElementById("opening-canvas");
    const context = canvas.getContext("2d");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const visitKey = "akuma-opening-v2";
    const duration = 4850;
    let load;
    let frame = 0;
    let finishTimer = 0;
    let run = 0;

    function image(url) {
        const tile = new Image();
        tile.src = url;
        return tile;
    }

    function loadCast() {
        load ??= fetch("/media/cast-counts.json").then(response => {
            if (!response.ok) throw new Error("Cast roster unavailable");
            return response.json();
        }).then(counts => Object.entries(counts).map(([group, count], side) => ({
            side,
            count,
            sheets: Array.from({length: Math.ceil(count / 30)}, (_, i) => image("/media/" + group + "-cast-" + i + ".webp"))
        }))).catch(() => []);
        return load;
    }

    function stop() {
        run++;
        clearTimeout(finishTimer);
        cancelAnimationFrame(frame);
        opening.classList.remove("playing");
        if (opening.open) opening.close();
        document.documentElement.classList.remove("opening-boot", "opening-active");
        context?.clearRect(0, 0, canvas.width, canvas.height);
    }

    const clamp = value => Math.min(1, Math.max(0, value));
    const ease = value => clamp(value) ** 2 * (3 - 2 * clamp(value));
    const wave = index => {
        const n = Math.sin(index * 43.413 + 72.17) * 6229.37;
        return n - Math.floor(n);
    };

    function render(groups, progress) {
        if (!context) return;
        const width = opening.clientWidth;
        const height = opening.clientHeight;
        const ratio = Math.min(devicePixelRatio, 1.5);
        if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
            canvas.width = Math.round(width * ratio);
            canvas.height = Math.round(height * ratio);
        }
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.clearRect(0, 0, width, height);
        const mobile = width < 600;
        const unit = Math.min(width, height);
        for (const {side, count, sheets} of groups) {
            const sign = side === 0 ? -1 : 1;
            for (let i = 0; i < count; i++) {
                const sheet = sheets[Math.floor(i / 30)];
                if (!sheet.complete || !sheet.naturalWidth) continue;
                const random = wave(i + side * 153);
                const jitter = wave(i * 17 + side * 215);
                const delay = jitter * .15;
                const enter = ease((progress - delay) / .29);
                const blend = ease((progress - .30 - delay / 2) / .35);
                const dissolve = ease((progress - .74 - delay / 2) / .17);
                if (enter === 0 || dissolve === 1) continue;
                const gridX = (.025 + (i % 10 + .5) / 10 * .455) * width;
                const fromX = side === 0 ? gridX : width - gridX;
                const fromY = (.14 + (Math.floor(i / 10) + .5) / Math.ceil(count / 10) * .73) * height;
                const angle = i * 2.399963 + side * 1.8 + blend * sign * 1.25;
                const radius = unit * ((mobile ? .25 : .22) + random * .34);
                const targetX = width / 2 + Math.cos(angle) * radius * (mobile ? .88 : 1.23);
                const targetY = height / 2 + Math.sin(angle) * radius * .76;
                const curve = Math.sin(blend * Math.PI) * (random - .5) * unit * .36;
                const x = fromX * (1 - blend) + targetX * blend + sign * (1 - enter) * unit * .13;
                const y = fromY * (1 - blend) + targetY * blend + curve;
                const size = Math.max(9, Math.min(mobile ? 23 : 37, unit * (.035 + random * .018))) * (.59 + .41 * enter);
                const tile = i % 30;
                context.save();
                context.globalAlpha = enter * (1 - dissolve) * (.69 + .28 * random);
                context.beginPath();
                context.arc(x, y, size / 2, 0, 2 * Math.PI);
                context.clip();
                context.drawImage(sheet, (tile % 6) * 44, Math.floor(tile / 6) * 44, 44, 44,
                                  x - size / 2, y - size / 2, size, size);
                context.restore();
            }
        }
    }

    async function play() {
        if (opening.open || motion.matches || !context || typeof opening.showModal !== "function") {
            document.documentElement.classList.remove("opening-boot");
            return;
        }
        const id = ++run;
        try { sessionStorage.setItem(visitKey, "seen"); } catch {}
        opening.showModal();
        document.documentElement.classList.add("opening-active");
        document.documentElement.classList.remove("opening-boot");
        const roster = loadCast();
        const groups = await Promise.race([roster, new Promise(resolve => setTimeout(() => resolve([]), 850))]);
        if (run !== id) return;
        let cast = groups;
        roster.then(value => { cast = value; });
        opening.classList.add("playing");
        const start = performance.now();
        function draw(now) {
            if (run !== id) return;
            render(cast, clamp((now - start) / duration));
            frame = requestAnimationFrame(draw);
        }
        frame = requestAnimationFrame(draw);
        finishTimer = setTimeout(stop, duration);
    }

    skip.addEventListener("click", stop);
    opening.addEventListener("cancel", event => { event.preventDefault(); stop(); });
    replay.addEventListener("click", play);
    function motionChanged() {
        replay.hidden = motion.matches;
        if (motion.matches && opening.open) stop();
    }
    motion.addEventListener("change", motionChanged);
    motionChanged();
    let seen = false;
    try { seen = sessionStorage.getItem(visitKey) === "seen"; } catch {}
    if (seen) document.documentElement.classList.remove("opening-boot");
    else play();
})();
