"use strict";
/* Seasonal panorama above the footer. The pictures are pre-rendered (tools/scene_shaders.js);
   here they are only cross-faded and shifted with the scroll, so nothing is computed while the page is still. */
window.startScene = name => {
    const layers = {dawn: ["dawn-sky", "sun", "dawn-land", "dawn-night"], forest: ["forest-lit", "forest-night"]}[name];
    const footer = document.querySelector(".site-footer"), still = matchMedia("(prefers-reduced-motion: reduce)");
    const css = document.createElement("style");
    css.textContent = `
        :root {--room:max(25vw,clamp(320px,56svh,520px));--shift:0px}
        @media (max-width:600px) {:root {--room:max(72vw,min(100vw,56svh))} .panorama.dawn {--shift:calc(var(--room)*.05)}}
        html {background:var(--ground)} body,.shell {background:none}
        .studios {padding-bottom:var(--room)!important}
        .site-footer {position:relative;margin-top:0;background:${name === "dawn" ? "#0a0714" : "#0c1a35"}}
        .panorama {position:absolute;z-index:-2;right:0;bottom:calc(100% - 1px);left:0;height:calc(var(--room)*1.3);overflow:hidden;pointer-events:none}
        .panorama picture {display:contents}
        .panorama :is(img,.sun) {position:absolute;bottom:0;left:calc(50% + var(--shift));max-width:none}
        .panorama img {width:auto;height:100%;transform:translateX(-50%)}
        .panorama .sun {bottom:calc(var(--room)*.419);left:calc(50% + var(--shift) + var(--room)*.204);width:calc(var(--room)*.132);height:calc(var(--room)*.132);border-radius:50%;background:radial-gradient(#fff3cf 30%,#ffe3a0 66%,#ffc97a);will-change:transform}
        .drift {position:fixed;z-index:-1;inset:0 0 -600px;pointer-events:none;background-position:50% 0;will-change:transform}
        .rank:hover {background:#171a30}
        .hour-bar i {opacity:1!important}
        .hour-bar:not([aria-pressed="true"],:hover) i {background:color-mix(in srgb,var(--root) 82%,var(--ground))}
        .hour-bar:not([aria-pressed="true"],:hover) i:nth-of-type(2) {background:color-mix(in srgb,var(--reply) 82%,var(--ground))}`;
    document.head.append(css);

    const panorama = document.createElement("div");
    panorama.className = `panorama ${name}`;
    panorama.setAttribute("aria-hidden", "true");
    panorama.innerHTML = layers.map(layer => layer === "sun" ? '<i class="sun"></i>' : `<picture><source media="(max-width:600px)" srcset="/media/${layer}-tall.webp?v=1"><img src="/media/${layer}-wide.webp?v=1" alt="" loading="lazy" decoding="async"></picture>`).join("");
    footer.prepend(panorama);
    const night = panorama.lastElementChild.querySelector("img"), sun = panorama.querySelector(".sun");
    night.style.willChange = "opacity";

    // Small repeating tiles: stars for the new year, two depths of snow for Christmas
    let seed = 7;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const tile = (count, low, high, alpha, soft) => {
        let dots = "";
        for (let i = 0; i < count; i++) dots += `<circle cx="${20 + random() * 760}" cy="${20 + random() * 560}" r="${low + random() ** 2 * (high - low)}" fill="${soft ? "url(#s)" : "#d6e0ff"}" opacity="${alpha * (.35 + .65 * random())}"/>`;
        return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><radialGradient id="s"><stop offset=".25" stop-color="#d6e0ff"/><stop offset="1" stop-color="#d6e0ff" stop-opacity="0"/></radialGradient>${dots}</svg>`)}")`;
    };
    const drifts = (name === "dawn" ? [[48, .4, 1.1, .6, false, .08]] : [[46, .6, 1.6, .55, false, .14], [15, 2.5, 7, .34, true, .42]]).map(([count, low, high, alpha, soft, speed]) => {
        const node = document.createElement("div");
        node.className = "drift";
        node.style.backgroundImage = tile(count, low, high, alpha, soft);
        if (name === "dawn") node.style.zIndex = -3;
        node.setAttribute("aria-hidden", "true");
        document.body.prepend(node);
        return {node, speed};
    });

    const wake = name === "dawn" && window.friends ? friends.mount(panorama, new URLSearchParams(location.search).get("time")) : null;
    let queued = false, start = 0, range = 1, room = 400;
    const measure = () => {
        room = panorama.offsetHeight / 1.3;
        const end = document.documentElement.scrollHeight - innerHeight, top = footer.getBoundingClientRect().top + scrollY;
        start = top - room * .75 - innerHeight;
        range = Math.max(1, (end - start) * .86);
        queue();
    };
    const paint = () => {
        queued = false;
        const y = Math.max(0, scrollY), p = still.matches ? 1 : Math.min(1, Math.max(0, (y - start) / range)), t = p * p * (3 - 2 * p);
        if (!still.matches) for (const {node, speed} of drifts) node.style.transform = `translate3d(0,${-(y * speed % 600)}px,0)`;
        night.style.opacity = 1 - t;
        wake?.(t);
        if (sun) sun.style.transform = `translate3d(0,${(1 - t) * room * .34}px,0)`;
    };
    const queue = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
    addEventListener("scroll", queue, {passive: true});
    addEventListener("resize", measure);
    still.addEventListener("change", queue);
    new ResizeObserver(measure).observe(document.querySelector("main"));
    measure();
    return true;
};

// Christmas gets the snowy forest, New Year's Eve the first sunrise; the trial stays plain
{
    const scene = {"christmas-tab": "forest", "main-tab": "dawn"}[document.querySelector(".tabs [aria-current]")?.id];
    if (scene) startScene(scene);
}
