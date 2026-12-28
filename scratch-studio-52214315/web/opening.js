"use strict";

(() => {
    const opening = document.getElementById("opening");
    const replay = document.getElementById("replay-intro");
    const canvas = document.getElementById("opening-canvas");
    const context = canvas.getContext("2d");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const visitKey = "akuma-opening-v14";
    const duration = 5000;
    const titleStart = 3000;
    const fadeDuration = 2000;
    const tileSize = 52;
    const perSheet = 36;
    let roster, scene, frame, finishTimer, titleTimer;
    let circularSheets = new WeakMap();
    let finalFrame = false;
    let run = 0;

    function loadCast() {
        roster ??= fetch("/media/weekly-cast.json").then(response => {
            if (!response.ok) throw new Error("Weekly cast unavailable");
            return response.json();
        }).then(({counts}) => ["kaso","ruru"].map(group => ({
            count: counts[group],
            sheets: Array.from({length: Math.ceil(counts[group] / perSheet)}, (_, index) => {
                const image = new Image();
                image.decoding = "async";
                image.fetchPriority = index === 0 ? "high" : "auto";
                image.src = "/media/" + group + "-weekly-" + index + ".webp";
                return image;
            }),
        }))).catch(() => []);
        return roster;
    }

    const clamp = value => Math.min(1, Math.max(0, value));
    const smooth = value => {
        const t = clamp(value);
        return t*t*(3-2*t);
    };
    const lerp = (a,b,t) => a+(b-a)*t;

    function prepare(groups, width, height) {
        const count = groups.reduce((sum, group) => sum + group.count, 0);
        const usableW = width * .93;
        const usableH = height * .74;
        const cols = Math.max(2, 2 * Math.ceil(Math.sqrt(count * usableW / usableH) / 2));
        const rows = Math.max(1, Math.ceil(count / cols));
        const step = Math.min(usableW / cols, usableH / rows);
        const centerX = width / 2;
        const centerY = height * .455;
        const origins = [[],[]];
        const targets = [[],[]];
        for (let i=0; i<count; i++) {
            const row = Math.floor(i/cols);
            const length = Math.min(cols,count-row*cols);
            const col = i%cols;
            const x = centerX+(col-(length-1)/2)*step;
            const y = centerY+(row-(rows-1)/2)*step;
            const point = {x,y,distance:Math.hypot(x-centerX,y-centerY)};
            origins[col < length/2 ? 0:1].push(point);
            targets[(col+row)%2].push(point);
        }
        for (const list of [...origins,...targets]) list.sort((a,b)=>a.distance-b.distance);
        const balance = lists => {
            if (groups.length < 2) return;
            for (let side=0; side<2; side++) {
                while (lists[side].length < groups[side].count) lists[side].push(lists[1-side].pop());
            }
        };
        balance(origins);
        balance(targets);
        return {width,height,groups,centerX,centerY,step,portraits:groups.flatMap((group,side)=>
            Array.from({length:group.count},(_,i)=>({
                sheet:group.sheets[Math.floor(i/perSheet)],tile:i%perSheet, side, index:i,
                from:origins[side][i], to:targets[side][i],
            })))};
    }

    function circularSheet(sheet, side) {
        const cached = circularSheets.get(sheet);
        if (cached) return cached;
        const atlas = document.createElement("canvas");
        atlas.width = atlas.height = tileSize*6;
        const brush = atlas.getContext("2d");
        brush.lineWidth = 2;
        brush.strokeStyle = side===0 ? "#c2ddff" : "#f1d6ff";
        for (let tile=0; tile<perSheet; tile++) {
            const x = tile%6*tileSize;
            const y = Math.floor(tile/6)*tileSize;
            const radius = tileSize/2-1;
            brush.save();
            brush.beginPath();
            brush.arc(x+tileSize/2,y+tileSize/2,radius,0,2*Math.PI);
            brush.clip();
            brush.drawImage(sheet,x,y,tileSize,tileSize,x,y,tileSize,tileSize);
            brush.restore();
            brush.stroke();
        }
        circularSheets.set(sheet,atlas);
        return atlas;
    }

    function render(groups,progress) {
        const width = opening.clientWidth;
        const height = opening.clientHeight;
        const ratio = Math.min(devicePixelRatio,1.5);
        const w = Math.round(width*ratio), h = Math.round(height*ratio);
        if (finalFrame && scene?.groups===groups && scene.width===width && scene.height===height
            && canvas.width===w && canvas.height===h) return;
        if (canvas.width!==w || canvas.height!==h) {
            canvas.width=w;
            canvas.height=h;
        }
        if (!scene || scene.groups!==groups || scene.width!==width || scene.height!==height)
            scene = prepare(groups,width,height);
        context.setTransform(ratio,0,0,ratio,0,0);
        context.clearRect(0,0,width,height);
        const zoomProgress = clamp(progress/.72);
        const zoom = lerp(2.95,1,zoomProgress*(2-zoomProgress));
        const blendProgress = clamp(progress/.92);
        const blend = .22*blendProgress + .78*smooth(blendProgress);
        const {centerX,centerY,step} = scene;
        const radius = step*.435*zoom;
        for (const {sheet,tile,side,index,from,to} of scene.portraits) {
            if (!sheet?.complete || !sheet.naturalWidth || !from || !to) continue;
            const sign = side===0 ? -1 : 1;
            const arc = Math.sin(blend*Math.PI) * Math.min(width,height)*(.045 + (index%9)*.009);
            const x = centerX+(lerp(from.x,to.x,blend)-centerX)*zoom;
            const y = centerY+(lerp(from.y,to.y,blend)-centerY+sign*arc)*zoom;
            if (x+radius<0 || x-radius>width || y+radius<0 || y-radius>height) continue;
            if (radius*2<=tileSize) {
                const size = (radius*2)*tileSize/(tileSize-2);
                context.drawImage(circularSheet(sheet,side),tile%6*tileSize,Math.floor(tile/6)*tileSize,
                                  tileSize,tileSize,x-size/2,y-size/2,size,size);
                continue;
            }
            context.save();
            context.beginPath();
            context.arc(x,y,radius,0,2*Math.PI);
            context.clip();
            context.drawImage(sheet,tile%6*tileSize,Math.floor(tile/6)*tileSize,tileSize,tileSize,
                              x-radius,y-radius,radius*2,radius*2);
            context.restore();
            context.beginPath();
            context.arc(x,y,radius,0,2*Math.PI);
            context.strokeStyle = side===0 ? "#c2ddff" : "#f1d6ff";
            context.lineWidth = Math.min(2,Math.max(.65,radius*.075));
            context.stroke();
        }
        finalFrame = progress>=.92 && groups.length>0 && groups.every(group=>group.sheets.every(sheet=>sheet.complete));
    }

    function stop() {
        run++;
        clearTimeout(finishTimer);
        clearTimeout(titleTimer);
        cancelAnimationFrame(frame);
        opening.classList.remove("playing","show-title","leaving");
        if (opening.open) opening.close();
        document.documentElement.classList.remove("opening-boot","opening-active");
        context?.clearRect(0,0,canvas.width,canvas.height);
        scene = undefined;
        circularSheets = new WeakMap();
        finalFrame = false;
    }

    async function play() {
        if (opening.open || motion.matches || !context || typeof opening.showModal!=="function") {
            document.documentElement.classList.remove("opening-boot");
            return;
        }
        const id = ++run;
        try { sessionStorage.setItem(visitKey,"seen"); } catch {}
        opening.showModal();
        document.documentElement.classList.add("opening-active");
        document.documentElement.classList.remove("opening-boot");

        const covers = Array.from(opening.querySelectorAll("[data-cover]"),panel=>{
            const image = new Image();
            image.src = panel.dataset.cover;
            panel.style.backgroundImage = 'url("' + image.src + '")';
            return image;
        });
        const mainImages = Array.from(document.querySelectorAll(".campaign-artwork img"));
        const logo = opening.querySelector(".opening-titlecard img");
        const mainReady = Promise.allSettled(mainImages.map(image=>image.decode()));
        const backdropReady = Promise.allSettled([...covers,logo].map(image=>image.decode()));
        const groups = await loadCast();
        await Promise.all([
            backdropReady,
            Promise.allSettled(groups.flatMap(group=>group.sheets).map(image=>image.decode())),
        ]);
        if (id!==run) return;
        opening.classList.add("playing");
        if (groups.length) render(groups,0);
        const start = performance.now();
        function tick(now) {
            if (id!==run) return;
            if (groups.length) render(groups,clamp((now-start)/duration));
            frame=requestAnimationFrame(tick);
        }
        frame=requestAnimationFrame(tick);
        titleTimer=setTimeout(()=>opening.classList.add("show-title"),titleStart);
        finishTimer=setTimeout(async () => {
            cancelAnimationFrame(frame);
            await mainReady;
            if (id!==run) return;
            opening.classList.add("leaving");
            finishTimer=setTimeout(stop,fadeDuration);
        },duration);
    }

    opening.addEventListener("cancel",event=>{event.preventDefault();stop();});
    opening.querySelector(".opening-skip").addEventListener("click",stop);
    replay.addEventListener("click",play);
    function motionChanged() {
        replay.hidden=motion.matches;
        if (motion.matches && opening.open) stop();
    }
    motion.addEventListener("change",motionChanged);
    motionChanged();
    let seen=false;
    try { seen=sessionStorage.getItem(visitKey)==="seen"; } catch {}
    if (seen) document.documentElement.classList.remove("opening-boot");
    else play();
})();
