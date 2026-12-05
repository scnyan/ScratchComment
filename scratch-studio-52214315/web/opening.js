"use strict";

(() => {
    const opening = document.getElementById("opening");
    const skip = document.getElementById("skip-intro");
    const replay = document.getElementById("replay-intro");
    const canvas = document.getElementById("opening-canvas");
    const context = canvas.getContext("2d");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const visitKey = "akuma-opening-v3";
    const duration = 7800;
    const tileSize = 52;
    const perSheet = 36;
    let loading;
    let frame = 0;
    let finishTimer = 0;
    let run = 0;

    function image(url) {
        const tile = new Image();
        tile.decoding = "async";
        tile.src = url;
        return tile;
    }

    function loadCast() {
        loading ??= fetch("/media/weekly-cast.json").then(response => {
            if (!response.ok) throw new Error("Weekly cast unavailable");
            return response.json();
        }).then(({counts}) => ["kaso", "ruru"].map((group, side) => ({
            side, count: counts[group],
            sheets: Array.from({length: Math.ceil(counts[group] / perSheet)}, (_, index) =>
                image("/media/" + group + "-weekly-" + index + ".webp")),
        }))).catch(() => []);
        return loading;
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
    const ease = value => {
        const unit = clamp(value);
        return unit * unit * (3 - 2 * unit);
    };
    const interpolate = (from, to, part) => from + (to - from) * part;
    const hash = index => {
        const n = Math.sin(index * 43.413 + 72.17) * 6229.37;
        return n - Math.floor(n);
    };

    function geometry() {
        const width = opening.clientWidth;
        const height = opening.clientHeight;
        const ratio = Math.min(devicePixelRatio, 1.5);
        const mobile = width < 620;
        const step = mobile ? 30 : 45;
        const margin = mobile ? 12 : 28;
        const verticalSpace = height * (mobile ? .53 : .59);
        const columns = Math.max(3, Math.floor((width / 2 - margin * 2) / step));
        const rows = Math.max(4, Math.floor(verticalSpace / step));
        return {width,height,ratio,mobile,columns,rows,pageSize:columns * rows,
                cellX: (width / 2 - 2 * margin) / columns, cellY: verticalSpace / rows, margin};
    }

    function paintAvatar(sheet, tile, x, y, radius, opacity, color, accent) {
        if (!sheet?.complete || !sheet.naturalWidth || opacity <= .02) return;
        context.save();
        context.globalAlpha = opacity;
        context.beginPath();
        context.arc(x, y, radius, 0, 2 * Math.PI);
        context.clip();
        context.drawImage(sheet, tile % 6 * tileSize, Math.floor(tile / 6) * tileSize, tileSize, tileSize,
                          x - radius, y - radius, radius * 2, radius * 2);
        context.restore();
        context.beginPath();
        context.globalAlpha = opacity * (accent ? .96 : .72);
        context.arc(x, y, radius + (accent ? 1.4 : .7), 0, 2 * Math.PI);
        context.strokeStyle = color;
        context.lineWidth = accent ? 2 : 1;
        context.stroke();
    }

    function paintGroup(group, layout, progress, waves) {
        const {side, count, sheets} = group;
        const {width,height,mobile,columns,pageSize,cellX,cellY,margin} = layout;
        const sign = side === 0 ? -1 : 1;
        const color = side === 0 ? "#bbddff" : "#f0d2ff";
        const phase = (progress - .10) / .63;
        const wave = Math.floor(phase * waves);
        const firstWave = Math.max(0, wave - 1);
        const lastWave = Math.min(waves - 1, wave);
        for (let page = firstWave; page <= lastWave; page++) {
            const now = phase * waves - page;
            if (now < 0 || now > 1.27) continue;
            const first = page * pageSize;
            const end = Math.min(first + pageSize, count);
            for (let cursor = first; cursor < end; cursor++) {
                const position = cursor - first;
                const jitter = hash(cursor + side * 417);
                const col = position % columns;
                const row = Math.floor(position / columns);
                const orderedDelay = .13 * position / pageSize;
                const appear = ease((now - orderedDelay) / .27);
                const merge = ease((now - .37 - orderedDelay) / .56);
                const leave = ease((now - .92 - orderedDelay * .36) / .28);
                const homeX = margin + (col + .5) * cellX;
                const startX = side === 0 ? homeX : width - homeX;
                const startY = height * .20 + (row + .5) * cellY;
                const angle = (position * 2.39996 + page * 1.7 + side * Math.PI) + merge * sign * .8;
                const orbital = Math.min(width,height) * (.09 + jitter * .27);
                const centerX = width / 2 + Math.cos(angle) * orbital * (mobile ? .83 : 1.18);
                const centerY = height / 2 + Math.sin(angle) * orbital * .70;
                const sweep = Math.sin(merge * Math.PI) * (.45 - jitter) * height * .24;
                const x = interpolate(startX + sign * (1 - appear) * width * .08, centerX, merge);
                const y = interpolate(startY, centerY, merge) + sweep;
                const lead = cursor < Math.min(8, columns);
                const radius = Math.min(cellX,cellY) * (lead ? .43 : .375) * (.66 + .34 * appear);
                const fade = appear * (1 - leave) * (1 - ease((progress - .73) / .12));
                paintAvatar(sheets[Math.floor(cursor / perSheet)], cursor % perSheet, x, y, radius, fade, color, lead);
            }
        }
    }

    function paintFinale(groups, layout, progress) {
        const enter = ease((progress - .67) / .09);
        const exit = ease((progress - .89) / .08);
        if (enter <= 0 || exit >= 1) return;
        const {width,height,mobile} = layout;
        const orbit = Math.min(width,height) * (mobile ? .40 : .43);
        for (const {side,count,sheets} of groups) {
            const countOnRing = Math.min(count,mobile ? 10 : 18);
            for (let i = 0; i < countOnRing; i++) {
                const angle = 2*Math.PI*(i/countOnRing + side*.5) + (side === 0 ? 1 : -1) * progress;
                const x = width / 2 + Math.cos(angle) * orbit * (side === 0 ? 1 : .84);
                const y = height / 2 + Math.sin(angle) * orbit * (side === 0 ? .82 : .96);
                paintAvatar(sheets[Math.floor(i/perSheet)],i%perSheet,x,y,(mobile ? 11 : 15)*(enter*.3+.7),
                            enter*(1-exit)*.83,side===0 ? "#cce6ff" : "#f6dcff",false);
            }
        }
    }

    function render(groups, progress) {
        if (!context) return;
        const layout = geometry();
        const {width,height,ratio,pageSize} = layout;
        const pixelW = Math.round(width * ratio);
        const pixelH = Math.round(height * ratio);
        if (canvas.width !== pixelW || canvas.height !== pixelH) {
            canvas.width = pixelW;
            canvas.height = pixelH;
        }
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.clearRect(0,0,width,height);
        const waves = Math.max(1,...groups.map(group => Math.ceil(group.count / pageSize)));
        for (const group of groups) paintGroup(group,layout,progress,waves);
        paintFinale(groups,layout,progress);
        context.globalAlpha = 1;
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
        const prepared = roster.then(async cast => {
            await Promise.allSettled(cast.map(group => group.sheets[0]?.decode()));
            return cast;
        });
        let cast = await Promise.race([prepared,new Promise(resolve => setTimeout(() => resolve([]),1700))]);
        if (run !== id) return;
        roster.then(groups => { cast = groups; });
        opening.classList.add("playing");
        const start = performance.now();
        function draw(now) {
            if (run !== id) return;
            render(cast, clamp((now-start) / duration));
            frame = requestAnimationFrame(draw);
        }
        frame = requestAnimationFrame(draw);
        finishTimer = setTimeout(stop,duration);
    }

    skip.addEventListener("click", stop);
    opening.addEventListener("cancel", event => { event.preventDefault(); stop(); });
    replay.addEventListener("click", play);
    function motionChanged() {
        replay.hidden = motion.matches;
        if (motion.matches && opening.open) stop();
    }
    motion.addEventListener("change",motionChanged);
    motionChanged();
    let seen = false;
    try { seen = sessionStorage.getItem(visitKey) === "seen"; } catch {}
    if (seen) document.documentElement.classList.remove("opening-boot");
    else play();
})();
