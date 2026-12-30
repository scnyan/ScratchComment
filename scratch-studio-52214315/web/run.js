"use strict";
/* Three badly drawn friends run past the first sunrise. Two pictures each: media/run-<name>-1.png and -2.png (square, transparent).
   Draw your own, save over the same names, raise `version` below, restart the server. */
window.friends = (() => {
    const version = 1;
    const hours = [                                    // Japan time, from this hour until the next row. lap: seconds to cross; step: seconds per two pictures
        {from: 0, time: "newyear", label: "0時台 全力", lap: 4.5, step: .2},
        {from: 1, time: "asleep", label: "深夜 へろへろ", lap: 22, step: 1},
        {from: 5, time: "morning", label: "夜明け〜昼", lap: 10, step: .4},
        {from: 16, time: "evening", label: "夕方〜夜", lap: 10, step: .4},
        {from: 21, time: "yearend", label: "年越し前 早足", lap: 7, step: .28},
    ];
    const timeAt = date => { const hour = (date.getUTCHours() + 9) % 24; return hours.findLast(row => row.from <= hour).time; };
    const runners = [["neko", 0, 1], ["tera", .085, 1], ["rin", .235, .8]];        // name, how far behind (share of a lap), size
    const css = `
        .run {position:absolute;inset:0;overflow:hidden;pointer-events:none}
        .run .lane {position:absolute;inset:0;transform:translateX(calc(50% + var(--rest)))}
        .run .lane i {position:absolute;left:0;bottom:calc(var(--room)*.012);width:calc(var(--room)*.25*var(--size));aspect-ratio:1;margin-left:calc(var(--room)*-.125*var(--size))}
        .panorama .run img {position:absolute;inset:0;width:100%;height:100%;max-width:none;transform:none}
        .run img + img {opacity:0}
        @media (prefers-reduced-motion:no-preference) {
            .run .lane {animation:run-lap var(--lap) calc(var(--lap)*(var(--behind) - .3)) linear infinite}
            .run img {animation:run-step var(--step) calc(var(--step)*var(--behind)*-7) steps(1) infinite} .run img + img {animation-name:run-step-2}
            .run.away * {animation-play-state:paused!important}
        }
        @keyframes run-lap {from {transform:translateX(calc(var(--room)*-.2))} to {transform:translateX(calc(100% + var(--room)*.2))}}
        @keyframes run-step {0% {opacity:1} 50%,100% {opacity:0}}
        @keyframes run-step-2 {0% {opacity:0} 50%,100% {opacity:1}}`;
    const mount = (panorama, fixed) => {
        document.head.append(Object.assign(document.createElement("style"), {textContent: css}));
        const node = document.createElement("div");
        node.className = "run away";
        node.innerHTML = runners.map(([name, behind, size], k) => `<div class="lane" style="--behind:${behind};--size:${size};--rest:calc(var(--room)*${[.2, 0, -.2][k]})"><i>${[1, 2].map(n => `<img src="/media/run-${name}-${n}.png?v=${version}" alt="" loading="lazy" decoding="async">`).join("")}</i></div>`).join("");
        const tick = () => {
            const row = hours.find(row => row.time === fixed) ?? hours.find(row => row.time === timeAt(new Date()));
            if (node.dataset.time === row.time) return;
            node.dataset.time = row.time;
            node.style.setProperty("--lap", `${row.lap}s`);
            node.style.setProperty("--step", `${row.step}s`);
        };
        tick();
        setInterval(tick, 20000);
        panorama.append(node);
        new IntersectionObserver(([entry]) => node.classList.toggle("away", !entry.isIntersecting)).observe(node);
        const people = names => names.map(name => `<a href="https://scratch.mit.edu/users/${name}/" target="_blank" rel="noopener">@${name}</a>`).join(" ");
        document.querySelector(".credits")?.insertAdjacentHTML("beforeend", `<div><dt>猫・テラ（キャラクター）</dt><dd>${people(["graaaaa342"])}</dd></div>`);
        document.querySelector(".credits + p")?.append("初日の出の背景と走る3人は、AI（Claude）が書いたプログラムで描画。");
        return null;                                   // nothing to update while scrolling
    };
    return {hours, timeAt, mount};
})();
