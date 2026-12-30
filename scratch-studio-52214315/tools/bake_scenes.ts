// deno run -A bake_scenes.ts <empty output folder> : renders the scenes with desktop Chrome, as PNG
const out = Deno.args[0], port = 9477;
const chrome = new Deno.Command("C:/Program Files/Google/Chrome/Application/chrome.exe", {args: ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${out}/profile`, "--no-first-run", "about:blank"], stdout: "null", stderr: "null"}).spawn();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
let tabs: any[] = [];
for (let i = 0; i < 40 && !tabs.length; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { /* starting */ } await wait(250); }
const ws = new WebSocket(tabs.find(t => t.type === "page").webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const jobs = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); jobs.get(m.id)?.(m.result); };
const js = (expression: string) => new Promise<any>(r => { jobs.set(++id, r); ws.send(JSON.stringify({id, method: "Runtime.evaluate", params: {expression, awaitPromise: true, returnByValue: true}})); });
await js(await Deno.readTextFile(new URL("./scene_shaders.js", import.meta.url)));
await js(`window.draw = async (name, w, h, unit, u) => {
    const c = new OffscreenCanvas(w, h), gl = c.getContext("webgl2", {alpha: false}), p = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER, "#version 300 es\\nvoid main(){vec2 p=vec2(gl_VertexID%2,gl_VertexID/2)*4.-1.;gl_Position=vec4(p,0,1);}"], [gl.FRAGMENT_SHADER, sceneShaders.common + sceneShaders.scenes[name].code]]) {
        const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return "ERR " + gl.getShaderInfoLog(s);
        gl.attachShader(p, s);
    }
    gl.linkProgram(p); gl.useProgram(p);
    let seed = 20261231;
    const px = new Uint8Array(262144).map(() => (seed = Math.imul(seed ^ seed >>> 15, 2246822519) + 0x9e3779b9 | 0) >>> 24);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    const set = (k, ...v) => gl["uniform" + v.length + "f"](gl.getUniformLocation(p, k), ...v);
    set("size", w, h); set("unit", unit); set("px", 1); set("base", 0); set("travel", 0);
    set("foot", ...[1, 3, 5].map(i => { const v = parseInt(sceneShaders.scenes[name].foot.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }));
    for (const k in u) set(k, u[k]);
    gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3);
    const b = new Uint8Array(await (await c.convertToBlob({type: "image/png"})).arrayBuffer());
    let s = ""; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
    return btoa(s);
}`);
for (const [kind, w, unit, moonx] of [["wide", 2240, 560, .42], ["tall", 1140, 760, .27]] as const) {
    const h = Math.round(unit * 1.3);
    for (const [name, file, u] of [["dawn", "night", {day: 0, part: 0}], ["dawn", "sky", {day: 1, part: 1}], ["dawn", "black", {day: 1, part: 2, back: 0}], ["dawn", "white", {day: 1, part: 2, back: 1}], ["forest", "night", {day: 0, part: 0}], ["forest", "lit", {day: 1, part: 0}]] as const) {
        const data = (await js(`draw("${name}",${w},${h},${unit},${JSON.stringify({moonx, ...u})})`)).result.value;
        if (data.startsWith("ERR")) console.log(data);
        else await Deno.writeFile(`${out}/${name}-${file}-${kind}.png`, Uint8Array.from(atob(data), c => c.charCodeAt(0)));
    }
}
ws.send(JSON.stringify({id: 0, method: "Browser.close"}));
await Promise.race([chrome.status, wait(3000)]);
