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
const eventKey = new URLSearchParams(location.search).get("event") === "main" ? "main" : "trial";
const query = "?event=" + eventKey;
let startMinutes = 18 * 60;
let eventHours = 0;
const number = value => format.format(value);
const easing = "cubic-bezier(.18,.72,.21,1)";

let current;
let shown = null;
let selectedHour = null;
let chartSignature = "";
let lastDigits = "";
let fetching = false;
let lastPacket = 0;

function animate(node, frames, options) {
    if (!reduced.matches && node.animate) return node.animate(frames, options);
    return null;
}

function counter(value, direction = 1) {
    const node = $("counter");
    const next = number(value);
    if (next === lastDigits) return;
    const old = lastDigits.padStart(next.length, " ");
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < next.length; i++) {
        const digit = next[i];
        const wrap = document.createElement("span");
        if (digit === ",") {
            wrap.className = "separator";
            wrap.textContent = digit;
            fragment.append(wrap);
            continue;
        }
        wrap.className = "digit";
        const top = document.createElement("b");
        top.textContent = digit;
        wrap.append(top);
        const before = old[old.length - next.length + i];
        if (before !== digit) {
            const distance = direction < 0 ? -92 : 92;
            const previous = document.createElement("b");
            previous.textContent = before !== "," ? before : "";
            wrap.append(previous);
            const delay = (next.length - 1 - i) * 39;
            animate(top, [{transform: `translateY(${distance}%)`, opacity:.25}, {transform:"none",opacity:1}],
                {duration:410,delay,easing,fill:"both"});
            const motion = animate(previous, [{transform:"none",opacity:1},
                {transform:`translateY(${-distance}%)`,opacity:.25}], {duration:360,delay,easing,fill:"both"});
            if (motion) motion.onfinish = () => previous.remove();
            else previous.remove();
        }
        fragment.append(wrap);
    }
    node.replaceChildren(fragment);
    node.setAttribute("aria-label", next + "件");
    lastDigits = next;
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
    if (hour < 0 || hour >= eventHours) return;
    selectedHour = hour;
    render();
}

function buildChart(hours, start) {
    if (eventHours === hours && startMinutes === start) return;
    eventHours = hours;
    startMinutes = start;
    chart.style.setProperty("--event-hours", eventHours);
    chart.replaceChildren();
    $("hours-body").replaceChildren();
    $("chart-labels").replaceChildren();
    hourBars.length = 0;
    hourRows.length = 0;
    for (let tick = 0; tick <= eventHours; tick += Math.max(1, Math.ceil(eventHours / 4))) {
        const label = document.createElement("span");
        label.textContent = hourLabel(tick);
        $("chart-labels").append(label);
    }
    if ($("chart-labels").lastElementChild?.textContent !== hourLabel(eventHours)) {
        const label = document.createElement("span");
        label.textContent = hourLabel(eventHours);
        $("chart-labels").append(label);
    }
    for (let hour = 0; hour < eventHours; hour++) {
        const bar = document.createElement("button");
        bar.type = "button";
        bar.className = "hour-bar";
        const segments = [document.createElement("i"), document.createElement("i")];
        for (const segment of segments) segment.setAttribute("aria-hidden", "true");
        bar.append(...segments);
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
        hourBars.push({bar, segments});

        const row = document.createElement("tr");
        const heading = document.createElement("th");
        heading.scope = "row";
        const label = document.createElement("button");
        label.type = "button";
        label.textContent = hourLabel(hour);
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

function rangeLabel(hour, minute = 0, duration = 60) {
    const start = hour * 60 + minute;
    return timeLabel(start) + "–" + timeLabel(start + duration);
}

function chartFor(day, partial) {
    const hours = day.hours;
    const max = Math.max(...hours);
    const peak = hours.indexOf(max);
    const hour = selectedHour ?? peak;
    const signature = JSON.stringify([day.date, hours, day.quarters, hour, partial]);
    if (chartSignature === signature) return;
    const choice = day.date + ":" + hour;
    const changedHour = chart.dataset.choice !== choice;
    chart.dataset.choice = choice;
    chartSignature = signature;
    chart.dataset.empty = String(max === 0);

    const hasDetail = Boolean(day.quarters);
    const peakHours = hours.map((count, index) => count === max ? index : -1).filter(index => index >= 0);
    $("peak").textContent = max > 0
        ? `最多 ${hourLabel(peak)}から · ${number(max)}件${peakHours.length > 1 ? `（同数 ${peakHours.length}時間帯）` : ""}`
        : (partial ? "時間帯を集計中" : "投稿はまだありません");
    chart.previousElementSibling.lastElementChild.hidden = !hasDetail;
    const totals = [];
    for (const [index, {bar, segments}] of hourBars.entries()) {
        const count = hours[index];
        const buckets = day.quarters?.slice(index * 4, index * 4 + 4);
        const roots = buckets?.reduce((total, bucket) => total + bucket[0], 0);
        const parts = [roots ?? count, hasDetail ? count - roots : 0];
        totals.push(roots);
        bar.classList.toggle("no-breakdown", !hasDetail);
        bar.setAttribute("aria-pressed", String(index === hour));
        bar.setAttribute("aria-label", `${rangeLabel(index)}、${number(count)}件`);
        bar.title = `${rangeLabel(index)} · ${number(count)}件`;
        segments.forEach((segment, part) => segment.style.setProperty("--height",
            100 * parts[part] / Math.max(1, max) + "%"));
        const values = [count, roots, hasDetail ? count - roots : undefined];
        hourRows[index].forEach((cell, col) => cell.textContent =
            values[col] === undefined ? "—" : number(values[col]));
    }

    const count = hours[hour];
    $("hour-title").textContent = rangeLabel(hour);
    $("hour-summary").textContent = `合計 ${number(count)}件` + (hasDetail
        ? ` ・ 親コメント ${number(totals[hour])}件 ・ 返信 ${number(count - totals[hour])}件` : "");
    $("hour-prev").disabled = hour === 0;
    $("hour-next").disabled = hour === eventHours - 1;
    const details = $("quarters");
    if (changedHour) animate(details,[{opacity:.5,transform:"translateY(4px)"},{opacity:1,transform:"none"}],
        {duration:240,easing});
    if (!hasDetail) {
        const message = document.createElement("p");
        message.textContent = day.checkpoint ? "再集計が進むと15分ごとの内訳を表示します。" :
            "1時間ごとの件数を表示しています。";
        details.replaceChildren(message);
        return;
    }
    details.replaceChildren(...day.quarters.slice(hour * 4, hour * 4 + 4).map(([roots, replies], index) => {
        const card = document.createElement("article");
        const title = document.createElement("h4");
        title.textContent = rangeLabel(hour, index * 15, 15);
        const total = document.createElement("strong");
        total.textContent = number(roots + replies) + "件";
        const split = document.createElement("p");
        split.textContent = `親 ${number(roots)} ・ 返信 ${number(replies)}`;
        card.append(title, total, split);
        return card;
    }));
}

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
        const image = document.createElement("img");
        image.alt = "";
        image.loading = "lazy";
        image.decoding = "async";
        image.addEventListener("error", () => image.remove(), {once: true});
        image.src = `/media/avatar/${id}`;
        avatar.append(image);
    }
    return avatar;
}

const effects = $("comment-effects");
const balloons = $("comment-balloons");
const compactViewport = matchMedia("(max-width:730px)");
const preferenceKey = "studio-comment-effects";
let requestedEffects = true;
try {
    requestedEffects = localStorage.getItem(preferenceKey) !== "off";
} catch {
    // The checkbox still works for this visit in private or restricted storage.
}
let pendingBalloons = [];
const activeBalloons = new Map();
const seenComments = new Map();
let baselineTime = null;
let nextLaunch = 0;
let launchTimer;

function syncEffects() {
    effects.checked = requestedEffects && !reduced.matches;
    effects.disabled = reduced.matches;
    effects.title = reduced.matches ? "端末の「視差効果を減らす」設定に従っています" : "";
}

function clearBalloons() {
    clearTimeout(launchTimer);
    pendingBalloons = [];
    for (const motion of activeBalloons.values()) motion.cancel();
    activeBalloons.clear();
    balloons.replaceChildren();
    nextLaunch = 0;
    baselineTime = null;
}

function launchBalloons() {
    clearTimeout(launchTimer);
    if (!effects.checked || document.hidden || !pendingBalloons.length ||
        activeBalloons.size >= (compactViewport.matches ? 1 : 2)) return;
    const delay = nextLaunch - performance.now();
    if (delay > 0) {
        launchTimer = setTimeout(launchBalloons, delay);
        return;
    }
    const comment = pendingBalloons.shift();
    const lane = activeBalloons.has(0) ? 1 : 0;
    const card = document.createElement("div");
    card.className = "comment-balloon";
    card.dataset.lane = String(lane);
    const author = document.createElement("strong");
    author.className = "balloon-author";
    author.textContent = comment.root ? "↳ " + comment.name : comment.name;
    const text = document.createElement("p");
    text.className = "balloon-text";
    text.textContent = comment.body;
    card.append(author, text);
    balloons.append(card);
    const style = getComputedStyle(card);
    const opacity = Number(style.getPropertyValue("--balloon-opacity"));
    const rise = style.getPropertyValue("--balloon-rise").trim();
    const motion = animate(card, [
        {transform:"translate3d(0, 15px, 0) scale(.96)",opacity:0},
        {offset:.16,transform:"translate3d(-5px, -8vh, 0) scale(1)",opacity},
        {offset:.58,transform:"translate3d(1px, -25vh, 0)",opacity},
        {transform:`translate3d(-14px, ${rise}, 0) scale(.98)`,opacity:0}
    ], {duration:6200,easing:"linear",fill:"both"});
    if (!motion) {
        card.remove();
        return;
    }
    activeBalloons.set(lane, motion);
    nextLaunch = performance.now() + 1850;
    motion.onfinish = () => {
        activeBalloons.delete(lane);
        card.remove();
        launchBalloons();
    };
    launchBalloons();
}

function observeComments(value) {
    const at = Date.parse(value.served_at || value.updated);
    if (!value.comments_ready || !Number.isFinite(at) || !effects.checked || document.hidden) return;
    const entries = value.recent_comments ?? [];
    const fresh = [];
    for (const [id, when] of seenComments) {
        if (when < at - 90000) seenComments.delete(id);
    }
    for (const entry of entries) {
        const posted = Date.parse(entry.posted);
        if (!Number.isFinite(posted) || posted < at - 45000 || seenComments.has(entry.id)) continue;
        seenComments.set(entry.id, posted);
        if (baselineTime !== null && posted > baselineTime && entry.body.trim()) fresh.push(entry);
    }
    baselineTime ??= at;
    if (fresh.length) {
        pendingBalloons = [...pendingBalloons, ...fresh.slice(0, 2).reverse()].slice(-2);
        launchBalloons();
    }
}

syncEffects();
effects.addEventListener("change", () => {
    requestedEffects = effects.checked;
    try {
        localStorage.setItem(preferenceKey, requestedEffects ? "on" : "off");
    } catch {
        // Keep the choice in memory for this visit.
    }
    clearBalloons();
});
reduced.addEventListener("change", () => {
    clearBalloons();
    syncEffects();
});
document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearBalloons();
});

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
        row.style.setProperty("--share", 100 * entry.count / top + "%");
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

const initialStart = eventKey === "main" ? "2026-12-31T18:00:00+09:00" : "2026-12-05T18:00:00+09:00";
const initialSchedule = {
    studio: eventKey === "main" ? null : 52214315,
    start: initialStart,
    end: eventKey === "main" ? "2027-01-01T03:00:00+09:00" : "2026-12-06T03:00:00+09:00",
    tentative: eventKey === "main",
};
const timer = Object.fromEntries(Array.from(document.querySelectorAll("[data-timer]"), node => [node.dataset.timer, node]));
let previousUpcoming;

function updateCountdown(now = Date.now()) {
    const start = Date.parse(current?.start ?? initialStart);
    const total = Math.max(0, Math.ceil((start - now) / 1000));
    const upcoming = total > 0;
    $("countdown").hidden = !upcoming;
    if (upcoming) {
        const days = Math.floor(total / 86400);
        $("countdown-days").hidden = days === 0;
        $("countdown-label").textContent = eventKey === "main"
            ? (current?.tentative === false ? "年越し本番の開始まで" : "年越し本番の開始まで（予定）")
            : "お試し交流会の開始まで";
        const values = [days, Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60];
        for (const [index, key] of ["days","hours","minutes","seconds"].entries()) {
            const label = String(values[index]).padStart(2, "0");
            const digit = timer[key];
            if (digit.textContent !== label) {
                digit.textContent = label;
                for (const prior of digit.getAnimations?.() ?? []) prior.cancel();
                animate(digit, [{opacity:.45,transform:"translateY(4px)"},{opacity:1,transform:"none"}],
                    {duration:230,easing});
            }
        }
    }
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
    if (next !== total.textContent) {
        total.textContent = next;
        total.setAttribute("aria-label", data ? "コメント合計 " + next + "件" : "コメント合計、集計前");
        animate(total,[{opacity:.5,transform:"translateY(5px)"},{opacity:1,transform:"none"}],{duration:250,easing});
    }

    for (const [index,row] of podiumRows.entries()) {
        const entry = data?.posts[index];
        const id = entry?.id ?? null;
        if (id !== row.previousId) {
            row.avatar.replaceChildren(entry ? avatarFor(entry.id,entry.name) : document.createTextNode("–"));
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
        row.count.textContent = entry ? number(entry.count) : "–";
        row.rank.textContent = entry?.rank ?? index+1;
    }
}

function render() {
    const report = current ?? initialSchedule;
    const start = Date.parse(report.start);
    const end = Date.parse(report.end);
    const range = eventFormat.format(start) + " 〜 " + eventFormat.format(end) + " JST";
    const now = Date.now();
    const upcoming = now < start;
    const waiting = !report.studio || upcoming;
    const slots = Math.max(1, Math.round((end - start) / 3600000));
    const active = report.today ?? (waiting ? emptySummary(slots) : null);
    const marker = report.start + (waiting ? "/waiting" : "/live");
    const partial = !waiting && !report.ready;
    updateCountdown(now);
    paintShowcase(!waiting && (report.ready || report.finished) ? active : null);
    $("window-range").textContent = (report.tentative ? "予定 · " : "") + range;
    $("event-data").hidden = false;
    $("prelive").hidden = !waiting;
    $("prelive-state").textContent = report.studio ? "開始前" : "発表待ち";
    $("prelive-copy").textContent = report.studio
        ? "開始時刻から集計。投稿が入るとランキングに表示されます。"
        : "特設スタジオの発表後に、このページで集計します。";
    $("pending").hidden = Boolean(report.studio);
    const eventLink = $("event-link");
    eventLink.hidden = !report.studio;
    if (report.studio) eventLink.href = "https://scratch.mit.edu/studios/" + report.studio + "/comments/";
    const state = $("status");
    const stale = report.updated && now - Date.parse(report.updated) > 45000;
    let label = "ライブ集計中";
    if (waiting) label = report.studio ? "集計開始前" : "開催案内待ち";
    else if (!current) label = "集計サーバーに接続中";
    else if (report.finished) label = "計測終了";
    else if (report.error) label = "Scratchから再取得中";
    else if (now >= end) label = "最終集計中";
    else if (partial || stale) label = "集計を更新中";
    state.dataset.mode = waiting ? "waiting" : label === "ライブ集計中" || report.finished ? "live" : "loading";
    state.lastElementChild.textContent = label;
    $("rank-date").textContent = waiting ? "まだ順位はありません" : range;
    $("shown-date").textContent = "日本時間";
    if (!active) {
        $("counter").replaceChildren(document.createTextNode("—"));
        lastDigits = "";
        $("counter").setAttribute("aria-label", "集計サーバーに接続中");
        $("roots").textContent = "—";
        $("replies").textContent = "—";
        const empty = emptySummary(slots);
        buildChart(slots, Number(report.start.slice(11,13))*60+Number(report.start.slice(14,16)));
        chartFor(empty,true);
        paintRanking($("post-rank"),[],true,true);
        paintRanking($("reply-rank"),[],true,true);
        return;
    }
    buildChart(active.hours.length, Number(report.start.slice(11,13)) * 60 + Number(report.start.slice(14,16)));
    if (waiting) {
        $("counter").textContent = "–";
        $("counter").setAttribute("aria-label","集計前");
        lastDigits = "";
    } else {
        counter(active.total, active.total >= Number(lastDigits.replaceAll(",","")) ? 1 : -1);
    }
    $("roots").textContent = waiting ? "–" : number(active.roots);
    $("replies").textContent = waiting ? "–" : number(active.replies);
    chartFor(active, partial);
    paintRanking($("post-rank"), active.posts, partial, shown !== marker);
    paintRanking($("reply-rank"), active.received, partial, shown !== marker);
    $("coverage").textContent = "公開コメントを集計。返信は開始前8日間から終了までに作られたスレッドが対象です。"
          + (active.unresolved ? " 宛先不明 " + active.unresolved + "件。" : "");
    $("last-update").textContent = !waiting && report.updated ? "最終取得 " + eventFormat.format(new Date(report.updated)) + " JST" : "";
    $("comment-effects").disabled = waiting;
    shown = marker;
}

function receive(value) {
    if (current && value.today.date === current.today.date && value.revision < current.revision
        && value.updated && current.updated && value.updated <= current.updated) return;
    observeComments(value);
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
            $("status").dataset.mode = "loading";
            $("status").lastElementChild.textContent = "サーバー起動待ち";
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
    $("clock").textContent = clockFormat.format(now) + " JST";
    if ((!current || (current.studio && !current.finished)) && Date.now() - lastPacket > 12000) refresh();
    if (updateCountdown(now.getTime())) {
        render();
        refresh();
    } else if (current?.studio && Math.abs(now - Date.parse(current.end)) < 1100) render();
},1000);
$("clock").textContent = clockFormat.format(new Date()) + " JST";
refresh();


if (eventKey === "main") {
    $("trial-tab").removeAttribute("aria-current");
    $("main-tab").setAttribute("aria-current", "page");
    $("event-label").textContent = "年越し本番";
    $("window-range").textContent = "予定 · 12/31 18:00 〜 1/1 03:00 JST";
    $("event-link").hidden = true;
    $("pending").hidden = false;
}


render();
