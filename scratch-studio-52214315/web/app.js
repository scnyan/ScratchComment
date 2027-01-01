"use strict";

const $ = id => document.getElementById(id);
const format = new Intl.NumberFormat("ja-JP");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const clockFormat = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
});
const eventFormat = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
const schedules = {
    trial: {studio: 52214315, start: "2026-12-05T18:00:00+09:00", end: "2026-12-06T03:00:00+09:00",
        tentative: false, ranked: true, label: "お試し合併"},
    christmas: {studio: 51999990, start: "2026-12-24T19:00:00+09:00", end: "2026-12-24T22:00:00+09:00",
        tentative: false, ranked: false, label: "クリスマス"},
    main: {studio: 52286070, start: "2026-12-31T18:00:00+09:00", end: "2027-01-01T18:00:00+09:00", openEnd: true,
        tentative: false, ranked: false, label: "年越し本番"},
};
const requested = new URLSearchParams(location.search).get("event");
// Without ?event=: what is on now, else what comes next, else what ended last. server.py does the same.
function defaultEvent(now = Date.now()) {
    const list = Object.entries(schedules).map(([key, item]) => ({key, start: Date.parse(item.start), end: Date.parse(item.end)}))
        .sort((a, b) => a.start - b.start);
    return (list.find(item => now < item.end) ?? list.at(-1)).key;
}
const eventKey = Object.hasOwn(schedules, requested) ? requested : defaultEvent();
const query = "?event=" + eventKey;
let startMinutes = Number(schedules[eventKey].start.slice(11, 13)) * 60 + Number(schedules[eventKey].start.slice(14, 16));
let eventHours = 0;
const number = value => format.format(value);
// Called every second: leave the page alone when the words are the same
const write = (node, words) => { if (node.textContent !== words) node.textContent = words; };
const easing = "cubic-bezier(.18,.72,.21,1)";

let current;
let shown = null;
let selectedHour = null;
let chartSignature = "";
let centredHour = null;
let lastDigits = "";
let fetching = false;
let lastPacket = 0;

function animate(node, frames, options) {
    if (!reduced.matches && node.animate) return node.animate(frames, options);
    return null;
}

function slideNumber(node, next, direction = 1) {
    const current = node.dataset.digits ?? node.textContent;
    if (next === current) return;
    const old = current.padStart(next.length," ");
    const fragment = document.createDocumentFragment();
    for (let i=0; i<next.length; i++) {
        const glyph = next[i];
        const wrap = document.createElement("span");
        wrap.setAttribute("aria-hidden","true");
        if (glyph === ",") {
            wrap.className = "separator";
            wrap.textContent = glyph;
        } else {
            wrap.className = "digit";
            const incoming = document.createElement("b");
            incoming.textContent = glyph;
            wrap.append(incoming);
            const before = old[old.length-next.length+i];
            if (before !== glyph && !reduced.matches) {
                const distance = direction < 0 ? -100 : 100;
                const outgoing = document.createElement("b");
                outgoing.textContent = before === "," ? "" : before;
                wrap.append(outgoing);
                const duration = 310;
                animate(incoming,[{transform:"translateY("+distance+"%)"},{transform:"translateY(0)"}],
                    {duration,easing,fill:"both"});
                const motion = animate(outgoing,[{transform:"translateY(0)"},{transform:"translateY("+(-distance)+"%)"}],
                    {duration,easing,fill:"both"});
                if (motion) motion.onfinish = ()=>outgoing.remove();
                else outgoing.remove();
            }
        }
        fragment.append(wrap);
    }
    node.dataset.digits = next;
    node.setAttribute("role","img");
    node.replaceChildren(fragment);
}

function counter(value, direction = 1) {
    const node = $("counter");
    const next = number(value);
    slideNumber(node,next,direction);
    node.setAttribute("aria-label",next+"件");
    lastDigits = next;
}

function paintSummary(day, waiting, start, end) {
    const share = day && day.total ? Math.round(100 * day.roots / day.total) : 50;
    $("ratio").firstElementChild.style.width = share + "%";
    $("roots-share").textContent = day?.total ? share + "%" : "";
    $("replies-share").textContent = day?.total ? 100 - share + "%" : "";
    const max = Math.max(0, ...(day?.hours ?? []));
    $("fact-peak").textContent = max ? rangeLabel(day.hours.indexOf(max)) : "—";
    const minutes = (Math.min(Date.now(), end) - start) / 60000;
    $("fact-pace").textContent = day?.total && minutes >= 1 ? new Intl.NumberFormat("ja-JP", {maximumFractionDigits: 1})
        .format(day.total / minutes) + "件" : "—";
    const people = ranked ? day?.posts.length : day?.people?.total;   // the count taken that evening comes first
    $("fact-people-box").hidden = !ranked && !day?.people;
    $("fact-people").textContent = people ? number(people) + "人" : "—";
}

const timeLabel = minutes => {
    const local = (minutes + startMinutes) % 1440;
    return String(Math.floor(local / 60)).padStart(2, "0") + ":" + String(local % 60).padStart(2, "0");
};
const hourLabel = hour => timeLabel(hour * 60);
const chart = $("hours");
const hourBars = [];
const hourRows = [];

function chooseHour(hour) {
    if (hour < 0 || hour >= eventHours || hour === selectedHour) return;
    selectedHour = hour;
    render();
}

function niceStep(max) {
    const rough = Math.max(1, max) / 4;
    const power = 10 ** Math.floor(Math.log10(rough));
    return Math.max(1, [1, 2, 2.5, 5, 10].find(step => step * power >= rough) * power);
}

function paintScale(max, limit) {
    const step = niceStep(max);
    chart.style.setProperty("--grid", 100 * step / limit + "%");
    const marks = [];
    for (let value = 0; value <= limit; value += step) {
        const mark = document.createElement("span");
        mark.textContent = number(value);
        mark.style.bottom = 100 * value / limit + "%";
        marks.push(mark);
    }
    $("scale").replaceChildren(...marks);
}

function paintQuarters(day, hour, waiting) {
    const buckets = day.quarters?.slice(hour * 4, hour * 4 + 4) ?? [];
    $("quarters").hidden = waiting || buckets.length < 4;
    if ($("quarters").hidden) return;
    const top = Math.max(1, ...day.quarters.map(([root, reply]) => root + reply));
    if (!$("quarters").children.length) {
        for (let i = 0; i < 4; i++) {
            const item = document.createElement("li");
            const bar = document.createElement("i");
            bar.setAttribute("aria-hidden", "true");
            bar.append(document.createElement("b"), document.createElement("b"));
            item.append(document.createElement("span"), document.createElement("strong"), bar);
            $("quarters").append(item);
        }
    }
    Array.from($("quarters").children).forEach((item, index) => {
        const [root, reply] = buckets[index];
        item.children[0].textContent = timeLabel(hour * 60 + index * 15) + "〜";
        item.children[1].textContent = number(root + reply);
        item.style.setProperty("--r", 100 * root / top + "%");
        item.style.setProperty("--p", 100 * reply / top + "%");
    });
}

function buildChart(hours, start) {
    if (eventHours === hours && startMinutes === start) return;
    eventHours = hours;
    startMinutes = start;
    chart.parentElement.style.setProperty("--event-hours", eventHours);
    chart.replaceChildren();
    $("hours-body").replaceChildren();
    $("chart-labels").replaceChildren();
    hourBars.length = 0;
    hourRows.length = 0;
    for (let hour = 0; hour < eventHours; hour++) {
        const bar = document.createElement("button");
        bar.type = "button";
        bar.className = "hour-bar";
        const segments = [document.createElement("i"), document.createElement("i")];
        for (const segment of segments) segment.setAttribute("aria-hidden", "true");
        const amount = document.createElement("span");
        amount.className = "hour-value";
        amount.setAttribute("aria-hidden", "true");
        bar.append(...segments, amount);
        bar.style.setProperty("--n", hour);
        bar.addEventListener("pointerenter", event => { if (event.pointerType === "mouse") chooseHour(hour); });
        const tick = document.createElement("span");
        tick.className = "hour-tick";
        const minute = document.createElement("small");
        [tick.textContent, minute.textContent] = [hourLabel(hour).slice(0, 2), hourLabel(hour).slice(2)];
        tick.append(minute);
        $("chart-labels").append(tick);
        bar.addEventListener("click", () => chooseHour(hour));
        bar.addEventListener("keydown", event => {
            const offset = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
            if (offset && hourBars[hour + offset]) {
                event.preventDefault();
                hourBars[hour + offset].bar.focus();
                chooseHour(hour + offset);
            }
        });
        chart.append(bar);
        hourBars.push({bar, segments, amount});

        const row = document.createElement("tr");
        const heading = document.createElement("th");
        heading.scope = "row";
        const label = document.createElement("button");
        label.type = "button";
        label.textContent = rangeLabel(hour);
        label.addEventListener("click", () => {
            chooseHour(hour);
            hourBars[hour].bar.focus();
        });
        heading.append(label);
        const cells = Array.from({length: 3}, () => document.createElement("td"));
        row.append(heading, ...cells);
        $("hours-body").append(row);
        hourRows.push(cells);
    }
}

function rangeLabel(hour) {
    return hourLabel(hour) + "–" + hourLabel(hour+1);
}

function chartFor(day, partial, waiting = false) {
    const hours = day.hours;
    const max = Math.max(...hours);
    const peak = hours.indexOf(max);
    const hour = selectedHour !== null && selectedHour < hours.length ? selectedHour : peak;
    const hasDetail = Array.isArray(day.quarters) && day.quarters.length >= hours.length * 4;
    const rootCounts = hasDetail ? hours.map((_, index) => day.quarters.slice(index*4,index*4+4)
        .reduce((total,bucket)=>total+bucket[0],0)) : hours;
    const signature = JSON.stringify([day.date, hours, rootCounts, hasDetail, hour, partial, waiting, startMinutes]);
    if (chartSignature === signature) return;
    chartSignature = signature;

    chart.dataset.empty = String(max === 0);
    chart.dataset.waiting = String(waiting || partial);
    $("peak").textContent = max > 0 ? rangeLabel(peak) + "がいちばん多く、" + number(max) + "件でした"
        : waiting ? "開始前 · 60分ごとの集計枠" : partial ? "時間帯を集計中" : "投稿はまだありません";
    $("chart-legend").hidden = !hasDetail;
    const limit = Math.max(1,max)/.86;
    paintScale(max, limit);
    paintQuarters(day, hour, waiting);
    for (const [index, {bar, segments, amount}] of hourBars.entries()) {
        const count = hours[index];
        const roots = rootCounts[index];
        const replies = hasDetail ? count-roots : 0;
        bar.classList.toggle("no-breakdown", !hasDetail);
        bar.setAttribute("aria-pressed",String(index===hour));
        bar.setAttribute("aria-label",rangeLabel(index) + "、" + number(count) + "件");
        bar.dataset.peak = String(max > 0 && index === peak);
        $("chart-labels").children[index].classList.toggle("on", index === hour);
        bar.style.setProperty("--total-height",100*count/limit+"%");
        amount.textContent = (waiting || partial) && count === 0 ? "–" : number(count);
        [roots,replies].forEach((part,segment)=>segments[segment].style.setProperty("--height",100*part/limit+"%"));
        const cells = [number(count),hasDetail ? number(roots) : "—",hasDetail ? number(replies) : "—"];
        hourRows[index].forEach((cell,col)=>cell.textContent=cells[col]);
    }

    if (hour !== centredHour) {                       // a full day is wider than a phone: keep the chosen hour in view
        centredHour = hour;
        const scroller = chart.closest(".chart-scroll"), {bar} = hourBars[hour];
        const left = bar.offsetLeft + bar.offsetWidth / 2 - scroller.clientWidth / 2;
        if (scroller.scrollWidth > scroller.clientWidth) scroller.scrollTo({left, behavior: reduced.matches ? "auto" : "smooth"});
    }
    $("hour-title").textContent = rangeLabel(hour);
    $("hour-summary").textContent = waiting ? "この時間の集計はまだ始まっていません。"
        : "合計\u00a0" + number(hours[hour]) + "件" + (hasDetail
            ? "　親コメント\u00a0" + number(rootCounts[hour]) + "件　返信\u00a0" + number(hours[hour]-rootCounts[hour]) + "件" : "");
    $("hour-prev").disabled = hour === 0;
    $("hour-next").disabled = hour === eventHours - 1;
}

/* ---------- Head counts: how the total grew, and who was around each hour ---------- */
const peopleBars = [];
let peopleSignature = "", peopleCentred = null;

function peopleScale(node, plot, max) {
    const limit = Math.max(1, max) / .86, step = niceStep(max);
    plot.style.setProperty("--grid", 100 * step / limit + "%");
    const marks = [];
    for (let value = 0; value <= limit; value += step) {
        const mark = document.createElement("span");
        mark.textContent = number(value);
        mark.style.bottom = 100 * value / limit + "%";
        marks.push(mark);
    }
    node.replaceChildren(...marks);
    return limit;
}

function buildPeople(count) {
    if (peopleBars.length === count) return;
    peopleBars.length = 0;
    $("people-hours").closest(".chart-scroll").style.setProperty("--event-hours", count);
    $("people-hours").replaceChildren();
    $("people-labels").replaceChildren();
    $("people-body").replaceChildren();
    for (let hour = 0; hour < count; hour++) {
        const bar = document.createElement("button"), fill = document.createElement("i"), amount = document.createElement("span");
        bar.type = "button";
        bar.className = "hour-bar";
        fill.setAttribute("aria-hidden", "true");
        amount.className = "hour-value";
        amount.setAttribute("aria-hidden", "true");
        bar.append(fill, amount);
        bar.addEventListener("click", () => chooseHour(hour));
        bar.addEventListener("pointerenter", event => { if (event.pointerType === "mouse") chooseHour(hour); });
        bar.addEventListener("keydown", event => {
            const next = peopleBars[hour + (event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : NaN)];
            if (!next) return;
            event.preventDefault();
            next.bar.focus();
            chooseHour(peopleBars.indexOf(next));
        });
        const tick = document.createElement("span");
        tick.className = "hour-tick";
        tick.textContent = hourLabel(hour).slice(0, 2);
        const row = document.createElement("tr"), heading = document.createElement("th");
        heading.scope = "row";
        heading.textContent = rangeLabel(hour);
        const cells = Array.from({length: 6}, () => document.createElement("td"));
        for (const cell of cells.slice(0, 3)) cell.className = "by-home";
        cells[4].className = "plain";
        row.append(heading, ...cells);
        $("people-hours").append(bar);
        $("people-labels").append(tick);
        $("people-body").append(row);
        peopleBars.push({bar, fill, amount, tick, cells});
    }
    growthLabels($("growth-labels"), count);
}

function growthLabels(node, count) {
    const every = count > 12 ? 6 : 3;
    node.replaceChildren(...Array.from({length: Math.floor(count / every) + 1}, (_, index) => {
        const mark = document.createElement("span");
        mark.textContent = hourLabel(index * every);
        mark.style.left = 100 * index * every / count + "%";
        return mark;
    }));
}

// A running total, one point per quarter of an hour, ending at the present moment
function paintGrowth(plot, scale, sums, total, unit, name, passed, hour, count) {
    const top = peopleScale(scale, plot, total);
    const slots = sums.length, points = [[0, 0]];
    for (let index = 0; index < slots && index / slots < passed; index++)
        points.push([100 * Math.min((index + 1) / slots, passed), 100 * sums[index] / top]);
    const trace = points.map(([x, y]) => x.toFixed(3) + " " + (100 - y).toFixed(3)).join("L");
    const last = points.at(-1);
    plot.querySelector(".line").setAttribute("d", "M" + trace);
    plot.querySelector(".area").setAttribute("d", "M" + trace + "L" + last[0].toFixed(3) + " 100L0 100Z");
    const now = plot.querySelector(".growth-now");
    now.style.setProperty("--x", last[0] + "%");
    now.style.setProperty("--y", last[1] + "%");
    now.classList.toggle("early", last[0] < 25);
    now.firstElementChild.textContent = number(total) + unit;
    plot.style.setProperty("--from", 100 * hour / count + "%");
    plot.style.setProperty("--wide", 100 / count + "%");
    plot.setAttribute("aria-label", name + "の推移。現在" + number(total) + unit);
}
const running = values => { let sum = 0; return values.map(value => sum += value); };
const passedShare = (start, end) => current?.finished ? 1 : Math.min(1, Math.max(0, (Math.min(Date.now(), end) - start) / (end - start)));
const pressedHour = () => hourBars.findIndex(({bar}) => bar.getAttribute("aria-pressed") === "true");

let totalSignature = "";
function paintTotals(day, hidden, start, end) {
    $("total-growth").hidden = hidden || !day?.quarters?.length;
    if ($("total-growth").hidden) return;
    const count = day.hours.length, passed = passedShare(start, end), hour = pressedHour();
    const signature = JSON.stringify([day.total, day.quarters, hour, Math.floor(passed * count * 12), startMinutes]);
    if (signature === totalSignature) return;
    totalSignature = signature;
    growthLabels($("total-labels"), count);
    paintGrowth($("total-plot"), $("total-scale"), running(day.quarters.map(([root, reply]) => root + reply)), day.total, "件", "コメント合計", passed, hour, count);
}

const HOMES = [["ruru", "るる雑"], ["kaso", "過疎スタ"], ["unknown", "不明"]];

// People at home in both studios are counted on both sides, as the note under the bar says
const bySide = ([ruru, kaso, both, unknown]) => [ruru + both, kaso + both, unknown];

// One line per home studio
function paintHomeLines(plot, series, top, xs) {
    for (const [index, [name]] of HOMES.entries()) {
        const points = series[index].map((value, at) => xs[at].toFixed(3) + " " + (100 - 100 * value / top).toFixed(3));
        plot.querySelector("path." + name).setAttribute("d", points.length > 1 ? "M" + points.join("L") : "");
    }
}

function paintHomes(people, hour, passed, count) {
    const hours = people.sides.hours.map(bySide), quarters = people.sides.quarters.map(bySide), joined = people.sides.joined.map(bySide), slots = joined.length;
    const apart = [0, 1, 2, 3].map(group => people.sides.joined.reduce((sum, groups) => sum + groups[group], 0));
    const sums = HOMES.map((_, side) => running(joined.map(group => group[side])));
    const totals = sums.map(values => values.at(-1));
    const current = Math.min(count - 1, Math.floor(passed * count));
    for (const side of HOMES.keys()) {
        const amount = document.createElement("small");
        amount.textContent = "人";
        $("home-" + side).replaceChildren(number(totals[side]), amount);
        $("home-recent-" + side).textContent = passed < 1 ? Number(hourLabel(current).slice(0, 2)) + "時台 " + number(hours[current][side]) + "人"
            : "最多の時間 " + number(Math.max(...hours.map(group => group[side]))) + "人";
    }
    for (const [at, group] of [0, 2, 1, 3].entries()) $("home-share").children[at].style.flexGrow = apart[group];
    $("home-both").hidden = !apart[2];
    $("home-both").textContent = "両方によく書いていた" + number(apart[2]) + "人は、るる雑民と過疎スタ民のどちらにも数えています。そのため、足すと全体の" + number(people.total) + "人より多くなります。";
    $("home-share").setAttribute("aria-label", HOMES.map(([, name], side) => name + number(totals[side]) + "人").join("、"));

    const plot = $("growth"), top = peopleScale($("growth-scale"), plot, Math.max(...totals));
    const seen = Math.min(slots, Math.ceil(passed * slots));
    const xs = [0, ...Array.from({length: seen}, (_, index) => 100 * Math.min((index + 1) / slots, passed))];
    paintHomeLines(plot, sums.map(values => [0, ...values.slice(0, seen)]), top, xs);
    plot.style.setProperty("--from", 100 * hour / count + "%");
    plot.style.setProperty("--wide", 100 / count + "%");
    plot.setAttribute("aria-label", "合計参加人数の推移。現在、" + $("home-share").getAttribute("aria-label"));
    // Names sit at the line ends, pushed apart where the lines finish close together
    const tall = plot.clientHeight || 180, gap = 1700 / tall;
    let floor = -Infinity;
    const ends = HOMES.map(([name, label], side) => ({name, label, side, y: 100 * totals[side] / top})).sort((a, b) => a.y - b.y);
    $("growth-ends").replaceChildren(...ends.map(end => {
        const node = document.createElement("span");
        floor = Math.max(end.y, floor + gap);
        node.className = end.name;
        node.textContent = end.label + " " + number(totals[end.side]);
        node.style.bottom = floor + "%";
        return node;
    }));

    const limit = peopleScale($("people-scale"), $("people-hours"), Math.max(...quarters.flat()));
    const begun = passed < 1 ? current + 1 : count, filled = Math.floor(passed * slots);   // whole quarters only
    paintHomeLines($("home-lines"), HOMES.map((_, side) => quarters.slice(0, filled).map(group => group[side])), limit,
        Array.from({length: filled}, (_, index) => 100 * (index + .5) / slots));
    for (const [index, {bar, cells}] of peopleBars.entries()) {
        const future = index >= begun;
        for (const side of HOMES.keys()) cells[side].textContent = future ? "–" : number(hours[index][side]);
        if (!future) bar.setAttribute("aria-label", rangeLabel(index) + "、" + HOMES.map(([, name], side) => name + number(hours[index][side]) + "人").join("、"));
    }
}

function paintPeople(day, hidden, start, end) {
    const people = day?.people;
    $("people").hidden = hidden || !people;
    if ($("people").hidden) return;
    $("people-source").textContent = people.reread ? "終了後（" + eventFormat.format(Date.parse(people.reread)).split(" ")[0]
        + "）にScratchから読み直した人数で、その前に消えたコメントは含みません。" : "";
    const count = people.hours.length;
    buildPeople(count);
    const passed = passedShare(start, end), hour = pressedHour();
    const signature = JSON.stringify([people, hour, Math.floor(passed * count * 12), startMinutes]);
    if (signature === peopleSignature) return;
    peopleSignature = signature;

    const split = Boolean(people.sides);
    $("people").classList.toggle("split", split);
    $("homes").hidden = !split;
    $("people-caption").textContent = split ? "15分ごとの参加人数" : "時間ごとの参加人数";
    const sums = running(people.joined);
    paintGrowth($("growth"), $("growth-scale"), sums, people.total, "人", "合計参加人数", passed, hour, count);

    const max = Math.max(...people.hours), peak = people.hours.indexOf(max);
    const limit = peopleScale($("people-scale"), $("people-hours"), max);
    const fresh = people.hours.map((_, index) => people.joined.slice(index * 4, index * 4 + 4).reduce((a, b) => a + b, 0));
    for (const [index, {bar, fill, amount, tick, cells}] of peopleBars.entries()) {
        const value = people.hours[index], future = index / count >= passed;
        bar.setAttribute("aria-pressed", String(index === hour));
        bar.setAttribute("aria-label", rangeLabel(index) + "、" + (future ? "まだ始まっていません" : number(value) + "人"));
        bar.dataset.peak = String(max > 0 && index === peak);
        bar.classList.toggle("beside", Math.abs(index - hour) === 1);   // two numbers would touch
        bar.style.setProperty("--total-height", 100 * value / limit + "%");
        fill.style.setProperty("--height", 100 * value / limit + "%");
        amount.textContent = future ? "–" : number(value);
        tick.classList.toggle("on", index === hour);
        [value, fresh[index], sums[index * 4 + 3]].forEach((part, col) => { cells[col + 3].textContent = future ? "–" : number(part); });
    }
    if (split) paintHomes(people, hour, passed, count);
    if (hour !== peopleCentred) {
        peopleCentred = hour;
        const {bar} = peopleBars[hour], scroller = bar.closest(".chart-scroll");
        if (scroller.scrollWidth > scroller.clientWidth) scroller.scrollTo({
            left: bar.offsetLeft + bar.offsetWidth / 2 - scroller.clientWidth / 2, behavior: reduced.matches ? "auto" : "smooth"});
    }
    const title = document.createElement("b");
    title.textContent = rangeLabel(hour);
    const began = hour / count < passed;
    if (split && began) {
        const groups = HOMES.map(([name, label], side) => {
            const node = document.createElement("span"), amount = document.createElement("strong");
            node.className = "home-part " + name;
            amount.textContent = number(bySide(people.sides.hours[hour])[side]);
            node.append(label, amount, "人");
            return node;
        });
        const whole = document.createElement("span");
        whole.className = "home-whole";
        whole.textContent = "1時間の全体 " + number(people.hours[hour]) + "人（うち初参加 " + number(fresh[hour]) + "人）";
        $("people-detail").replaceChildren(title, ...groups, whole);
        return;
    }
    $("people-detail").replaceChildren(title, !began ? "この時間はまだ始まっていません。"
        : "参加\u00a0" + number(people.hours[hour]) + "人　うち初参加\u00a0" + number(fresh[hour]) + "人　ここまでの合計\u00a0"
            + number(sums[hour * 4 + 3]) + "人");
}
for (const plot of [$("growth"), $("total-plot")]) for (const type of ["pointermove", "click"]) plot.addEventListener(type, event => {
    if (type === "pointermove" && event.pointerType !== "mouse") return;
    const box = plot.getBoundingClientRect();
    chooseHour(Math.min(eventHours - 1, Math.max(0, Math.floor((event.clientX - box.left) / box.width * eventHours))));
});

const profileAddress = name => "https://scratch.mit.edu/users/" + encodeURIComponent(name) + "/";

function avatarFor(id, name) {
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    avatar.setAttribute("aria-hidden", "true");
    const letter = document.createElement("span");
    letter.textContent = Array.from(name)[0]?.toUpperCase() || "?";
    avatar.style.setProperty("--h", Array.from(name).reduce(
        (value, char) => (value * 31 + char.codePointAt(0)) % 360, 77));
    avatar.append(letter);
    if (Number.isSafeInteger(id) && id > 0) {
        const retryDelays = [135000, 300000];
        function loadAvatar(attempt) {
            if (attempt && !avatar.isConnected) return;
            const image = document.createElement("img");
            image.alt = "";
            image.loading = "lazy";
            image.decoding = "async";
            image.addEventListener("error", () => {
                image.remove();
                if (attempt < retryDelays.length) {
                    setTimeout(() => loadAvatar(attempt + 1), retryDelays[attempt]);
                }
            }, {once: true});
            image.src = `/media/avatar/${id}`;
            avatar.append(image);
        }
        loadAvatar(0);
    }
    return avatar;
}

function rankRow(id, name) {
    const row = document.createElement("div");
    row.className = "rank";
    const place = document.createElement("span");
    const avatar = avatarFor(id, name);
    const label = document.createElement(id > 0 ? "a" : "span");
    const count = document.createElement("strong");
    const change = document.createElement("span");
    place.className = "place";
    label.className = "who";
    if (id > 0) {
        label.target = "_blank";
        label.rel = "noopener";
    }
    count.className = "count";
    change.className = "move";
    row.append(place,avatar,label,count,change);
    const unit = document.createElement("small");
    unit.textContent = "件";
    const countNumber = document.createTextNode("");
    count.append(countNumber, unit);
    return {row,place,label,count,countNumber,change};
}

function paintRanking(parent, entries, partial, separateDay) {
    if (!ranked) return;
    parent.entries ??= new Map();
    const signature = JSON.stringify(entries) + partial;
    if (!separateDay && parent.signature === signature) return;
    parent.signature = signature;
    const old = parent.entries;
    const positions = new Map();
    if (!separateDay) old.forEach((item, id) => positions.set(id, item.row.offsetTop));
    const focused = document.activeElement;
    const top = entries[0]?.count || 1;
    const fragment = document.createDocumentFragment();
    const next = new Map();
    for (const entry of entries) {
        const previous = !separateDay && old.get(entry.id);
        const item = previous || rankRow(entry.id,entry.name);
        const {row,place,label,count,countNumber,change} = item;
        place.textContent = String(entry.rank).padStart(2,"0");
        if (entry.id > 0) label.href = profileAddress(entry.name);
        label.textContent = entry.name;
        label.title = entry.name;
        countNumber.nodeValue = number(entry.count);
        count.title = entry.roots === undefined ? entry.count + "件の返信を獲得" :
            "親コメント " + entry.roots + "・返信 " + (entry.count - entry.roots);
        row.dataset.top = String(entry.rank <= 3);
        row.dataset.name = entry.name.toLowerCase();
        row.style.setProperty("--share", 100 * entry.count / top);
        const move = previous ? previous.rank - entry.rank : 0;
        if (move || !previous || previous.countValue !== entry.count) {
            change.textContent = move ? (move > 0 ? "↑" : "↓") + Math.abs(move) : previous ? "–" : "";
            change.dataset.dir = move > 0 ? "up" : move < 0 ? "down" : "";
            if (previous && previous.countValue !== entry.count) {
                animate(count, [{transform:"translateY(-6px)",opacity:.3,color:"var(--tone)"},
                    {transform:"none",opacity:1}], {duration:440,easing});
            }
        }
        item.rank = entry.rank;
        item.countValue = entry.count;
        next.set(entry.id,item);
        fragment.append(row);
    }
    if (!entries.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = partial ? "集計中です。" :
            parent.id === "reply-rank" ? "返信獲得の記録はまだありません。" : "投稿の記録はまだありません。";
        fragment.append(empty);
    }
    const scroll = parent.scrollTop;
    parent.replaceChildren(fragment);
    parent.scrollTop = separateDay ? 0 : scroll;
    filterRanks();
    if (parent.contains(focused)) focused.focus({preventScroll: true});
    parent.entries = next;
    let index = 0;
    next.forEach(({row}, id) => {
        const previous = positions.get(id);
        if (previous !== undefined && previous !== row.offsetTop) {
            animate(row,[{transform:`translateY(${previous-row.offsetTop}px)`,zIndex:2},
                {transform:"none",zIndex:0}],{duration:490,easing});
        } else if (previous === undefined && index < 14) {
            animate(row,[{transform:"translateY(7px)",opacity:0},{transform:"none",opacity:1}],
                {duration:320,delay:Math.min(95,index*9),easing,fill:"both"});
        }
        index++;
    });
}

const initialSchedule = schedules[eventKey];
const {start: initialStart} = initialSchedule;
let ranked = initialSchedule.ranked;   // turns true when the server starts sending the ranking
const timer = Object.fromEntries(Array.from(document.querySelectorAll("[data-timer]"), node => [node.dataset.timer, node]));
let previousUpcoming;

function updateCountdown(now = Date.now()) {
    const start = Date.parse(current?.start ?? initialStart);
    const total = Math.max(0, Math.ceil((start - now) / 1000));
    const upcoming = total > 0;
    $("countdown").hidden = !upcoming;
    $("hero-total-box").hidden = upcoming;
    if (upcoming) {
        const days = Math.floor(total / 86400);
        $("countdown-days").hidden = days === 0;
        write($("countdown-label"), initialSchedule.label + "の開始まで"
            + ((current ?? initialSchedule).tentative ? "（予定）" : ""));
        const values = [days, Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60];
        for (const [index, key] of ["days","hours","minutes","seconds"].entries()) {
            const label = String(values[index]).padStart(2, "0");
            const digit = timer[key];
            slideNumber(digit,label,-1);
            digit.setAttribute("aria-label",label);
        }
    }
    paintDock(upcoming, total);
    const crossedStart = previousUpcoming === true && !upcoming;
    previousUpcoming = upcoming;
    return crossedStart;
}

function emptySummary(length) {
    return {date:"waiting",total:0,roots:0,replies:0,hours:Array(length).fill(0),
        quarters:Array.from({length:length*4},()=>[0,0]),unresolved:0,posts:[],received:[]};
}

const podiumPlaces = Array.from($("hero-podium").children);
const podiumRows = podiumPlaces.map(place => ({
    place,
    avatar:place.querySelector(".podium-avatar"),
    name:place.querySelector(".podium-name"),
    count:place.querySelector(".podium-count strong"),
    rank:place.querySelector(".podium-rank"),
    person:place.querySelector(".podium-person"),
    previousId:null,
}));

function paintShowcase(data) {
    const total = $("hero-total");
    const next = data ? number(data.total) : "–";
    const previous = Number((total.dataset.digits ?? "").replaceAll(",",""));
    slideNumber(total,next,data && data.total<previous ? -1 : 1);
    total.setAttribute("aria-label",data ? "コメント合計 " + next + "件" : "コメント合計、集計前");
    const people = data?.people?.total ?? (ranked ? data?.posts?.length : 0);
    $("hero-people").hidden = !people;
    if (people) $("hero-people").querySelector("b").textContent = number(people);

    if (!ranked) return;
    for (const [index,row] of podiumRows.entries()) {
        const entry = data?.posts[index];
        const id = entry?.id ?? null;
        if (id !== row.previousId) {
            row.avatar.replaceChildren(...(entry ? [avatarFor(entry.id,entry.name)] : []));
            const name = document.createElement(entry ? "a" : "span");
            name.className = "podium-name";
            if (entry) {
                name.href = profileAddress(entry.name);
                name.target = "_blank";
                name.rel = "noopener";
            }
            row.name.replaceWith(name);
            row.name = name;
            row.previousId = id;
            row.place.dataset.empty = String(!entry);
            if (entry) animate(row.person,[{opacity:.35,transform:"translateY(5px)"},{opacity:1,transform:"none"}],
                {duration:240,easing});
        }
        row.name.textContent = entry?.name ?? "–";
        row.name.title = entry?.name ?? "";
        const count = entry ? number(entry.count) : "–";
        const previousCount = Number((row.count.dataset.digits ?? "").replaceAll(",",""));
        slideNumber(row.count,count,entry && entry.count<previousCount ? -1 : 1);
        row.count.setAttribute("aria-label",entry ? count : "集計前");
        row.rank.textContent = entry?.rank ?? index+1;
    }
}

// The running clock belongs to a running count; a finished event shows when it ended
function paintClock(now) {
    write($("clock"), current?.finished ? eventFormat.format(Date.parse(current.closed ?? current.end)) + " JST"
        : clockFormat.format(now) + " JST");
}

function render() {
    const report = current ?? initialSchedule;
    const start = Date.parse(report.start);
    const end = Date.parse(report.end);
    const ended = report.closed ? Math.max(Date.parse(report.closed), Date.parse(schedules[eventKey].end)) : end;
    const from = eventFormat.format(start), until = eventFormat.format(ended);
    // An open-ended event runs until the studio closes its comments
    const range = report.openEnd && !report.finished ? from + " 〜 コメント欄が閉じるまで" : from + " 〜 " + (from.split(" ")[0] === until.split(" ")[0] ? until.split(" ")[1] : until) + " JST";
    const now = Date.now();
    const upcoming = now < start;
    const waiting = !report.studio || upcoming;
    const slots = Math.max(1, Math.round((end - start) / 3600000));
    const active = report.today ?? (waiting ? emptySummary(slots) : null);
    const marker = report.start + (waiting ? "/waiting" : "/live");
    const partial = !waiting && !report.ready;
    if (!ranked && active?.posts && !waiting) {
        ranked = true;
        showRankings();
    }
    updateCountdown(now);
    paintClock(now);
    paintShowcase(!waiting && (report.ready || report.finished) ? active : null);
    $("window-range").textContent = range + (report.tentative ? "（予定）" : "");
    $("hero-range").textContent = $("window-range").textContent;
    $("record-note").hidden = !report.finished || eventKey === "main";
    document.body.classList.toggle("loading", !waiting && !current);
    $("event-data").hidden = waiting;
    $("pending").hidden = !waiting;
    if (waiting) {
        $("pending-title").textContent = initialSchedule.label + "は集計準備中です";
        $("pending-message").textContent = "開始時刻になると、このページで集計が始まります。";
        $("pending-link").hidden = Boolean(report.studio);
        loadPast();
    }
    paintSummary(waiting ? null : active, waiting, start, ended);
    const eventLink = $("event-link");
    eventLink.hidden = !report.studio;
    if (report.studio) eventLink.href = "https://scratch.mit.edu/studios/" + report.studio + "/comments/";
    const state = $("status");
    const stale = report.updated && now - Date.parse(report.updated) > 45000;
    let label = "ライブ集計中";
    if (waiting) label = "集計準備中";
    else if (!current) label = "集計サーバーに接続中";
    else if (report.finished) label = "計測終了";
    else if (report.error) label = "Scratchから再取得中";
    else if (report.openEnd ? report.closed && now >= Date.parse(schedules[eventKey].end) : now >= end) label = "最終集計中";
    else if (partial || stale) label = "集計を更新中";
    state.dataset.mode = waiting ? "waiting" : report.finished ? "finished" : label === "ライブ集計中" ? "live" : "loading";
    state.lastElementChild.textContent = label;
    $("hero-status").dataset.mode = state.dataset.mode;
    $("hero-status").lastElementChild.textContent = label;
    $("rank-date").textContent = waiting ? "まだ順位はありません" : range;
    if (!active) {
        $("counter").replaceChildren(document.createTextNode("—"));
        lastDigits = "";
        delete $("counter").dataset.digits;
        $("counter").setAttribute("aria-label", "集計サーバーに接続中");
        $("roots").textContent = "—";
        $("replies").textContent = "—";
        const empty = emptySummary(slots);
        buildChart(slots, Number(report.start.slice(11,13))*60+Number(report.start.slice(14,16)));
        chartFor(empty,true);
        paintTotals(null, true);
        paintPeople(null, true);
        paintRanking($("post-rank"),[],true,true);
        paintRanking($("reply-rank"),[],true,true);
        return;
    }
    buildChart(active.hours.length, Number(report.start.slice(11,13)) * 60 + Number(report.start.slice(14,16)));
    if (waiting) {
        $("counter").textContent = "–";
        $("counter").setAttribute("aria-label","集計前");
        lastDigits = "";
        delete $("counter").dataset.digits;
    } else {
        showDelta(active.total - Number(lastDigits.replaceAll(",","")), lastDigits !== "" && shown === marker);
        counter(active.total, active.total >= Number(lastDigits.replaceAll(",","")) ? 1 : -1);
    }
    $("roots").textContent = waiting ? "–" : number(active.roots);
    $("replies").textContent = waiting ? "–" : number(active.replies);
    chartFor(active, partial, waiting);
    paintTotals(active, waiting || partial, start, end);
    paintPeople(active, waiting || partial, start, end);
    paintRanking($("post-rank"), active.posts, partial, shown !== marker);
    paintRanking($("reply-rank"), active.received, partial, shown !== marker);
    $("coverage").textContent = "公開コメントを集計。返信は開始前8日間から終了までに作られたスレッドが対象です。"
          + (active.unresolved ? " 宛先不明 " + active.unresolved + "件。" : "");
    $("last-update").textContent = !waiting && report.updated ? "最終取得 " + eventFormat.format(new Date(report.updated)) + " JST" : "";
    shown = marker;
}

function receive(value) {
    if (current && value.today.date === current.today.date && value.revision < current.revision
        && value.updated && current.updated && value.updated <= current.updated) return;
    current = value;
    lastPacket = Date.now();
    render();
    if (current.finished || !current.studio) stream?.close();
}

async function refresh() {
    if (fetching) return;
    fetching = true;
    try {
        const response = await fetch("/api/live" + query,{cache:"no-store",signal:AbortSignal.timeout(22000)});
        if (response.ok) receive(await response.json());
    } catch {
        if (!current) {
            for (const id of ["status", "hero-status"]) {
                $(id).dataset.mode = "loading";
                $(id).lastElementChild.textContent = "サーバー起動待ち";
            }
        }
    } finally {
        fetching = false;
    }
}

for (const button of document.querySelectorAll(".rank-select button")) {
    button.addEventListener("click", () => {
        $("rank-panels").dataset.view = button.dataset.rank;
        for (const option of button.parentElement.children)
            option.setAttribute("aria-pressed", String(option === button));
        const rows = Array.from($(button.dataset.rank === "posts" ? "post-rank" : "reply-rank").children).slice(0, 10);
        rows.forEach((row, index) => animate(row, [{transform: "translateX(14px)", opacity: 0}, {transform: "none", opacity: 1}],
            {duration: 340, delay: index * 22, easing, fill: "backwards"}));
    });
}

const displayedHour = () => hourBars.findIndex(({bar}) => bar.getAttribute("aria-pressed") === "true");
$("hour-prev").addEventListener("click", () => chooseHour(displayedHour() - 1));
$("hour-next").addEventListener("click", () => chooseHour(displayedHour() + 1));
const stream = new EventSource("/api/stream" + query);
stream.addEventListener("metrics", event => {
    try { receive(JSON.parse(event.data)); } catch { refresh(); }
});
stream.onerror = () => refresh();
setInterval(() => {
    const now = new Date();
    paintClock(now);
    if ((!current || (current.studio && !current.finished)) && Date.now() - lastPacket > 12000) refresh();
    if (updateCountdown(now.getTime())) {
        render();
        refresh();
    } else if (current?.studio && Math.abs(now - Date.parse(current.end)) < 1100) render();
},1000);
paintClock(Date.now());
refresh();


for (const key of Object.keys(schedules)) {
    if (key === eventKey) $(key + "-tab").setAttribute("aria-current", "page");
    else $(key + "-tab").removeAttribute("aria-current");
}
$("event-label").textContent = initialSchedule.label;
function showRankings() {
    $("rankings").hidden = !ranked;
    $("dock-rank").hidden = !ranked;
}
showRankings();

/* ---------- Ranking: show everyone, find one person ---------- */
function filterRanks() {
    const term = $("find").value.trim().toLowerCase();
    for (const grid of [$("post-rank"), $("reply-rank")]) {
        let found = 0;
        for (const row of grid.querySelectorAll(".rank")) {
            row.hidden = term !== "" && !row.dataset.name.includes(term);
            found += !row.hidden;
        }
        grid.nextElementSibling.hidden = term === "" || found > 0;
    }
    const open = $("rank-more").getAttribute("aria-expanded") === "true";
    $("rank-panels").classList.toggle("open", open || term !== "");
    $("rank-more").hidden = term !== "" || Math.max($("post-rank").children.length, $("reply-rank").children.length) <= 10;
}
$("find").addEventListener("input", filterRanks);
$("rank-more").addEventListener("click", () => {
    const open = $("rank-more").getAttribute("aria-expanded") !== "true";
    $("rank-more").setAttribute("aria-expanded", String(open));
    $("rank-more").firstElementChild.textContent = open ? "10位までに戻す" : "全員の順位を見る";
    filterRanks();
    if (open) {
        for (const grid of [$("post-rank"), $("reply-rank")])
            Array.from(grid.children).slice(10, 24).forEach((row, index) => animate(row,
                [{transform: "translateY(-10px)", opacity: 0}, {transform: "none", opacity: 1}],
                {duration: 320, delay: index * 24, easing, fill: "backwards"}));
    } else $("rankings").scrollIntoView();
});

/* ---------- Live arrivals ---------- */
function showDelta(amount, known) {
    if (!known || amount <= 0) return;
    $("delta").textContent = "+" + number(amount);
    animate($("delta"), [{opacity: 0, transform: "translateY(12px)"}, {opacity: 1, transform: "none", offset: .16},
        {opacity: 1, transform: "none", offset: .7}, {opacity: 0, transform: "translateY(-10px)"}], {duration: 2400, easing});
}

/* ---------- Results of the earlier evenings, offered while the next one is awaited ---------- */
let pastLoaded = false;
function loadPast() {
    if (pastLoaded) return;
    pastLoaded = true;
    for (const node of document.querySelectorAll("[data-past]")) {
        const key = node.dataset.past;
        node.parentElement.hidden = key === eventKey || Date.parse(schedules[key].end) > Date.now();
        if (node.parentElement.hidden) continue;
        fetch("/api/live?event=" + key).then(response => response.ok ? response.json() : null).then(packet => {
            if (packet?.today) {
                slideNumber(node, number(packet.today.total) + "件");
                node.setAttribute("aria-label", number(packet.today.total) + "件");
            }
        }).catch(() => {});
    }
}

/* ---------- Dock: appears once the hero has left ---------- */
function paintDock(upcoming, seconds) {
    const pad = value => String(value).padStart(2, "0");
    write($("dock-label"), initialSchedule.label + (upcoming ? "まで" : ""));
    write($("dock-value"), upcoming
        ? (seconds >= 86400 ? Math.floor(seconds / 86400) + "日 " : "") + pad(Math.floor(seconds / 3600) % 24) + ":" + pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60)
        : current?.today ? number(current.today.total) + "件" : "");
}
const hero = document.querySelector(".hero");
new IntersectionObserver(([entry]) => {
    hero.classList.toggle("away", !entry.isIntersecting);
}).observe(hero);
const dockLinks = Array.from(document.querySelectorAll(".dock nav a"), link => ({link, target: document.querySelector(link.hash)}));
let scrollQueued = false;
function onScroll() {
    scrollQueued = false;
    const past = hero.getBoundingClientRect().bottom < 60;
    // Measure everything first, then change only what differs
    let here = null, shown = [];
    if (past) {
        shown = dockLinks.map(({target}) => Boolean(target.offsetParent));
        dockLinks.forEach(({link, target}, index) => {
            if (shown[index] && target.getBoundingClientRect().top < innerHeight * .4) here = link;
        });
    }
    if ($("dock").inert === past) {
        $("dock").classList.toggle("on", past);
        $("dock").inert = !past;
    }
    if (!past) return;
    dockLinks.forEach(({link}, index) => {
        if (link.classList.contains("here") !== (link === here)) link.classList.toggle("here", link === here);
        if (link.hidden === shown[index]) link.hidden = !shown[index];
    });
}
addEventListener("scroll", () => {
    if (!scrollQueued) { scrollQueued = true; requestAnimationFrame(onScroll); }
}, {passive: true});
addEventListener("resize", onScroll);

/* ---------- Buttons take ink from the pressed moment until the action lands ---------- */
document.addEventListener("click", event => {
    const button = event.target.closest(".button");
    if (button) {
        button.classList.add("inked");
        setTimeout(() => button.classList.remove("inked"), 420);
    }
    const tab = event.target.closest(".tabs a");
    if (tab && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        for (const other of tab.parentElement.children) other.removeAttribute("aria-current");
        tab.classList.add("going");
    }
    // Moving to another count: darken first, so that the next page starts where this one ended
    const turn = event.target.closest('a[href^="/?event="]');
    if (turn && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        document.documentElement.classList.add("veiled");
        setTimeout(() => location.assign(turn.href), reduced.matches ? 0 : 230);
        setTimeout(() => document.documentElement.classList.remove("veiled"), 15000);
    }
});

/* ---------- The veil lifts once: when the count and the picture under it are both ready ---------- */
const picturesReady = Promise.all(Array.from(document.querySelectorAll(".hero-art img, .hero-title img"), image => image.decode().catch(() => {})));
const countReady = new Promise(resolve => {
    const look = () => document.body.classList.contains("loading") ? setTimeout(look, 40) : resolve();
    look();
});
Promise.all([picturesReady, countReady]).then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!document.documentElement.classList.contains("opening-boot")) document.documentElement.classList.remove("veiled");
})));
addEventListener("pageshow", event => { if (event.persisted) location.reload(); });

/* ---------- The bulbs drawn in the illustration, lit one after another ---------- */
const bulbs = [[6, 17, 6], [20.8, 15.5, 5.5], [23.5, 20.2, 4], [27, 22.9, 5.5], [31.3, 18.7, 5], [18.5, 18.4, 4], [14.3, 24.2, 3.6], [11.4, 22.3, 3.6],
    [41.3, 21.4, 4], [45.1, 14.6, 3.6], [47.7, 15.2, 3.6], [50.3, 20.7, 4], [50.4, 25.5, 3.6], [43.8, 28.8, 4], [47.9, 29.8, 3.8], [56.2, 16.6, 5]];
bulbs.forEach(([x, y, size], index) => {
    const bulb = document.createElement("i");
    bulb.style.cssText = `left:${x}%;top:${y}%;--s:${size * .9}cqw;--t:${4.2 + index * 7 % 5 * .7}s;--d:${-(index * 1.37 % 5)}s`;
    $("lights").append(bulb);
});

/* ---------- The chart plays the night once when first seen, and again when nobody touches it ---------- */
const chartBox = $("chart");
let chartVisible = false, idleTimer, idleWalk, beforeIdle = null;
if (!reduced.matches) chartBox.classList.add("unseen");
new IntersectionObserver(([entry]) => {
    chartVisible = entry.isIntersecting;
    if (chartVisible && chartBox.classList.contains("unseen")) {
        chartBox.classList.add("rising");
        requestAnimationFrame(() => chartBox.classList.remove("unseen"));
        setTimeout(() => chartBox.classList.remove("rising"), 1700);
    }
    rest();
}, {threshold: .35}).observe(chartBox);
function rest() {
    clearTimeout(idleTimer);
    if (idleWalk) {
        clearInterval(idleWalk);
        idleWalk = undefined;
        selectedHour = beforeIdle;
        render();
    }
    if (reduced.matches || !chartVisible || !current?.finished) return;
    idleTimer = setTimeout(() => {
        if (document.hidden || chart.contains(document.activeElement) && document.activeElement.matches(":focus-visible")) return;
        beforeIdle = selectedHour;
        let hour = 0;
        chooseHour(hour);
        idleWalk = setInterval(() => {
            if (++hour < eventHours) chooseHour(hour);
            else rest();
        }, 1500);
    }, 14000);
}
for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"])
    addEventListener(type, rest, {passive: true});

/* ---------- Loading says what is happening ---------- */
setTimeout(() => { if (!current) $("loader-text").textContent = "集計サーバーを起こしています。1分ほどかかることがあります"; }, 6000);
setTimeout(() => { if (!current) $("loader-text").textContent = "まだつながりません。このまま自動でつなぎ直します"; }, 75000);

render();
onScroll();
