"use strict";
/* Seasonal panorama above the footer. The pictures are pre-rendered (tools/scene_shaders.js);
   here they are only cross-faded and shifted with the scroll, so nothing is computed while the page is still.
   Where the browser has scroll timelines it does that by itself; the script then only measures the page. */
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
        .panorama {position:absolute;z-index:-2;right:0;bottom:calc(100% - 1px);left:0;height:calc(var(--room)*1.3);overflow:hidden;contain:strict;pointer-events:none}
        .panorama picture {display:contents}
        .panorama img {position:absolute;inset:0;width:100%;height:100%;max-width:none;object-fit:cover;object-position:calc(50% + var(--shift)) 50%}
        .panorama .sun {position:absolute;bottom:calc(var(--room)*.419);left:calc(50% + var(--shift) + var(--room)*.204);width:calc(var(--room)*.132);height:calc(var(--room)*.132);border-radius:50%;background:radial-gradient(#fff3cf 30%,#ffe3a0 66%,#ffc97a);will-change:transform}
        .drift {position:fixed;z-index:-1;top:0;right:0;left:0;height:calc(100vh + 600px);height:calc(100lvh + 600px);pointer-events:none;background-position:50% 0;will-change:transform}
        .rank:hover {background:#171a30}
        .hour-bar i {opacity:1!important}
        .hour-bar:not([aria-pressed="true"],:hover) i {background:color-mix(in srgb,var(--root) 82%,var(--ground))}
        .hour-bar:not([aria-pressed="true"],:hover) i:nth-of-type(2) {background:color-mix(in srgb,var(--reply) 82%,var(--ground))}
        @supports (animation-timeline:scroll()) and (animation-range:0px 1px) {
            @media (prefers-reduced-motion:no-preference) {
                .night,.panorama .sun {animation:night-fade 1s cubic-bezier(.33333,0,.66667,1) both;animation-timeline:scroll(root);animation-range:var(--from,0px) var(--to,1px)}
                .panorama .sun {animation-name:sun-rise}
                .drift {animation:drift 1s linear 40 both;animation-timeline:scroll(root);animation-range:0px var(--far)}
            }
        }
        @keyframes night-fade {from {opacity:1} to {opacity:0}}
        @keyframes sun-rise {from {transform:translate3d(0,calc(var(--room)*.34),0)} to {transform:none}}
        @keyframes drift {to {transform:translate3d(0,-600px,0)}}`;
    document.head.append(css);

    const panorama = document.createElement("div");
    panorama.className = `panorama ${name}`;
    panorama.setAttribute("aria-hidden", "true");
    panorama.innerHTML = layers.map(layer => layer === "sun" ? '<i class="sun"></i>' : `<picture><source media="(max-width:600px)" srcset="/media/${layer}-tall.webp?v=1"><img src="/media/${layer}-wide.webp?v=1" alt="" loading="lazy" decoding="async"></picture>`).join("");
    footer.prepend(panorama);
    const night = panorama.lastElementChild.querySelector("img"), sun = panorama.querySelector(".sun");
    night.classList.add("night");
    night.style.willChange = "opacity";
    const native = CSS.supports("(animation-timeline:scroll()) and (animation-range:0px 1px)");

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
        node.style.setProperty("--far", `${40 * 600 / speed}px`);       // 40 tiles, one after another
        node.setAttribute("aria-hidden", "true");
        document.body.prepend(node);
        return {node, speed};
    });

    if (name === "dawn" && window.friends) friends.mount(panorama, new URLSearchParams(location.search).get("time"));

    // Unpack the pictures before they come into view, not in the middle of a scroll
    const early = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        early.disconnect();
        for (const image of panorama.querySelectorAll("img")) { image.loading = "eager"; image.decode().catch(() => {}); }
    }, {rootMargin: "1500px 0px"});
    early.observe(footer);

    // The tallest the window gets: phone toolbars sliding in and out must not move the scenery
    const ruler = document.createElement("div");
    ruler.style.cssText = "position:fixed;top:0;width:0;height:100vh;height:100lvh;visibility:hidden;pointer-events:none";
    document.body.append(ruler);

    let queued = false, start = 0, range = 1, room = 400, shown = -1, known = "";
    const measure = () => {
        room = panorama.offsetHeight / 1.3;
        const view = ruler.offsetHeight, end = document.documentElement.scrollHeight - view, top = footer.getBoundingClientRect().top + scrollY;
        start = top - room * .75 - view;
        range = Math.max(1, (end - start) * .86);
        const now = `${start}/${range}/${room}`;
        if (now === known) return;
        known = now;
        panorama.style.setProperty("--from", `${start}px`);
        panorama.style.setProperty("--to", `${start + range}px`);
        shown = -1;
        queue();
    };
    const paint = () => {
        queued = false;
        if (native && !still.matches) { night.style.opacity = ""; if (sun) sun.style.transform = ""; return; }
        const y = Math.max(0, scrollY), p = still.matches ? 1 : Math.min(1, Math.max(0, (y - start) / range)), t = p * p * (3 - 2 * p);
        if (!still.matches) for (const {node, speed} of drifts) node.style.transform = `translate3d(0,${-(y * speed % 600)}px,0)`;
        if (t === shown) return;
        shown = t;
        night.style.opacity = 1 - t;
        if (sun) sun.style.transform = `translate3d(0,${(1 - t) * room * .34}px,0)`;
    };
    const queue = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
    if (!native) addEventListener("scroll", queue, {passive: true});
    addEventListener("resize", measure);
    still.addEventListener("change", () => { shown = -1; queue(); });
    new ResizeObserver(measure).observe(document.querySelector("main"));
    measure();
    return true;
};

// Christmas gets the snowy forest, New Year's Eve the first sunrise; the trial stays plain
{
    const scene = {"christmas-tab": "forest", "main-tab": "dawn"}[document.querySelector(".tabs [aria-current]")?.id];
    if (scene) startScene(scene);
}
