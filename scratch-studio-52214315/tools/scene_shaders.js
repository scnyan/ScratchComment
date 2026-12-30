/* Source of the painted backdrops. Not shipped: bake_scenes.ts renders these to web/media/*.webp. */
globalThis.sceneShaders = (() => {
    const common = `#version 300 es
precision highp float;
uniform vec2 size; uniform float base, unit, day, travel, px, moonx, part, back; uniform vec3 foot; uniform sampler2D grain;
out vec4 result;
float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return texture(grain, (i+f+.5)/256.).r; }
float hash(vec2 p) { return texelFetch(grain, ivec2(mod(p, 256.)), 0).g; }
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a*n(p); p = mat2(1.6,1.2,-1.2,1.6)*p + 17.3; a *= .5; } return s; }
float fbm3(vec2 p) { float s = 0., a = .57; for (int i = 0; i < 3; i++) { s += a*n(p); p = mat2(1.6,1.2,-1.2,1.6)*p + 9.1; a *= .5; } return s; }
float stars(vec2 f, float cell) { vec2 c = floor(f/cell); vec2 o = vec2(hash(c), hash(c+71.)); float b = hash(c+133.); vec2 d = f - (c+.2+.6*o)*cell; return smoothstep(.62,1.,b)*exp(-dot(d,d)/(.5+b*b*.9)); }
vec3 scene(vec2 q, vec2 f);
void main() {
    vec2 f = vec2(gl_FragCoord.x, gl_FragCoord.y)/px;            // css pixels, origin bottom left
    vec2 q = vec2(f.x - size.x*.5, f.y - base)/unit;             // scene units, origin at the footer's top edge
    vec3 c = scene(q, f);
    // Behind text the picture stays under a fixed luminance, so the lettering keeps its contrast
    float light = dot(c, vec3(.2126,.7152,.0722)), roof = .034, high = smoothstep(.66, 1.02, q.y);
    if (part < 1.5) c *= mix(1., roof/(roof+light), high);
    c = mix(foot, c, smoothstep(0., .16, q.y));
    c = mix(c*12.92, 1.055*pow(max(c, 1e-5), vec3(1./2.4))-.055, step(.0031308, c));
    if (part < 1.5) c += (hash(floor(gl_FragCoord.xy)) - .5)/220.;
    result = vec4(c, 1.);
}`;
    const dawn = `
vec2 sunAt() { return vec2(.27, mix(-.12, .485, day)); }
float cone(float x) { float d = max(abs(x) - .036, 0.); return .56*exp(-d*1.95) + .055*exp(-d*8.); }
vec3 sky(vec2 q, float glow) {
    float h = clamp(q.y, 0., 2.);
    vec3 night = mix(vec3(.020,.026,.075), vec3(.0035,.0045,.014), smoothstep(0., 1.5, h));
    vec3 warm = mix(vec3(1.05,.42,.13), vec3(.52,.115,.105), smoothstep(.12,.52,h));
    warm = mix(warm, vec3(.105,.045,.13), smoothstep(.42,.86,h));
    warm = mix(warm, vec3(.014,.014,.05), smoothstep(.78,1.6,h));
    vec3 c = mix(night, warm, glow*glow*(3.-2.*glow));
    vec2 s = q - sunAt(); float d = length(s*vec2(.8,1.));
    return c + glow*(vec3(1.3,.52,.17)*exp(-d*7.) + vec3(.4,.1,.05)*exp(-d*2.6));
}
float torii(vec2 p) {
    float lean = .07*p.y, a = abs(p.x);
    float post = max(abs(a - (.60 - lean)) - .062, max(p.y - 1.0, -p.y));
    float tie = max(abs(p.y - .73) - .045, a - .74);
    float curve = .09*a*a, top = max(abs(p.y - 1.05 - curve) - .068, a - .98 - .1*(p.y-1.));
    float strut = max(a - .04, abs(p.y - .87) - .13);
    return min(min(post, tie), min(top, strut));
}
vec3 scene(vec2 q, vec2 f) {
    vec3 c = sky(q, day);
    vec2 sun = sunAt(); float d = length(q - sun), e = 1.4/unit;
    c += (stars(f + vec2(0., -travel*.06), 34.)*.75 + stars(f*1.7 + vec2(40., -travel*.1), 41.)*.35) * vec3(.75,.84,1.) * (1.-smoothstep(.25,.85,day)) * smoothstep(.1,.5,q.y);
    // High cloud, lit from beneath
    float streak = fbm(vec2(q.x*1.5 + travel*.00016, q.y*7.5 - q.x*.6) + 3.);
    float veil = smoothstep(.5,.78,streak)*smoothstep(.25,.6,q.y)*(1.-smoothstep(1.,1.7,q.y));
    float under = smoothstep(.5,.78, fbm(vec2(q.x*1.5 + travel*.00016, (q.y-.022)*7.5 - q.x*.6) + 3.));
    c = mix(c, mix(vec3(.010,.013,.034), vec3(.17,.05,.095), day) + day*vec3(1.1,.33,.12)*max(veil-under*.75,0.)*exp(-d*1.3), veil*.72);
    // The sun itself; when baking it is a separate layer
    float disc = 1.-smoothstep(.066-e, .066+e, d);
    c = mix(c, vec3(1.7,.80,.36)*(1.04-.30*d/.066), disc*smoothstep(.02,.3,day)*step(part,.5));
    if (part > .5 && part < 1.5) return c;
    if (part > 1.5) c = vec3(back);
    // The mountain
    float mx = q.x + .13, top = cone(mx) + (fbm3(vec2(mx*34., 2.))-.5)*.017*smoothstep(.3,.6,cone(mx)) ;
    float m = 1.-smoothstep(-e, e, q.y - top);
    if (m > 0.) {
        float down = max(.69 - q.y, .02), fan = mx/(down*1.25 + .05) + (fbm(q*vec2(5.,7.)+8.)-.5)*.16;
        vec2 g = vec2(fan*7., q.y*4.2);
        float gully = fbm(g + (fbm3(q*9.)-.5)*.9), next = fbm(g + vec2(.32, .05) + (fbm3(q*9.)-.5)*.9);
        float slope = clamp((gully-next)*5.5 + .42 + sign(mx)*.0 + mx*.9, 0., 1.);
        float snow = smoothstep(-.035,.035, q.y - (.405 + (gully-.5)*.40 + abs(mx)*.12));
        vec3 rock = mix(vec3(.010,.013,.036), vec3(.055,.028,.062), day), ice = mix(vec3(.055,.068,.15), vec3(.27,.17,.29), day);
        vec3 body = mix(rock*(.55+.9*slope), ice*(.38+.85*slope), snow);
        body += day*mix(vec3(.16,.04,.03), vec3(.95,.34,.21), snow)*pow(slope,2.2)*smoothstep(-.12,.2,mx)*.75;   // first light on the flank
        body += day*vec3(1.2,.42,.14)*exp(-max(top-q.y,0.)*70.)*smoothstep(.0,.16,mx)*.7;                         // rim
        float air = smoothstep(.52,.06,q.y);
        body = mix(body, mix(vec3(.018,.023,.062), vec3(.36,.115,.13), day), air*.72);
        c = mix(c, body, m);
    }
    c += day*vec3(.95,.34,.10)*exp(-d*9.)*.4*(part > 1.5 ? m : 1.);                                                                   // light wrapping the ridge
    // A sea of cloud in five receding banks
    for (int i = 0; i < 5; i++) {
        float k = float(i), s = mix(5.2, 1.7, k/4.);
        vec2 p = vec2(q.x*s + k*7.7 + travel*(.00010+.00012*k), q.y*s*2.1 + k*3.1);
        vec2 warp = vec2(fbm3(p*.9+4.), fbm3(p*.9+31.))-.5;
        float puff = fbm(p + warp*1.1), line = .275 - .047*k;
        float body = line + (puff-.47)*(.15+.035*k) - q.y;
        float a = smoothstep(-.004, .034+.008*k, body);
        float up = fbm(p + warp*1.1 + normalize(vec2(sun.x-q.x, .45))*.22);
        float lit = clamp((puff-up)*3.4 + .34, 0., 1.)*smoothstep(.17,.0,body);
        float near = exp(-abs(q.x-sun.x)*1.75);
        vec3 shade = mix(vec3(.013,.017,.047), mix(vec3(.20,.075,.135), vec3(.045,.028,.085), k/4.), day);
        vec3 gold = mix(vec3(.030,.038,.088), mix(vec3(.50,.18,.20), vec3(1.55,.62,.24), near), day);
        c = mix(c, mix(shade, gold, lit*(1.-.1*k)), a*.93);
    }
    // Foreground ridge, cedars and a small shrine gate
    float rx = q.x*3.1 + 5.;
    float ridge = .052 + .055*smoothstep(-.1,-.62,q.x) + .035*smoothstep(.25,.9,q.x) + (fbm(vec2(rx,1.))-.5)*.05;
    float cedar = 0.;
    for (int i = -1; i < 2; i++) {
        float id = floor(q.x*21.) + float(i), r = hash(vec2(id+90., 5.)), x0 = (id+.5+(r-.5)*.7)/21.;
        float tall = (.035+.075*hash(vec2(id+90.,9.)))*(1.-smoothstep(.0,.075,.13-abs(x0+.40)))*smoothstep(.12,.42,abs(x0-.08));
        float v = (q.y-ridge+.012)/max(tall,.001), w = tall*.19*(1.-v)*(.6+.55*fract((1.-v)*5.+r));
        cedar = max(cedar, step(0.,v)*step(v,1.)*(1.-smoothstep(w-e*.6,w+e*.6,abs(q.x-x0))));
    }
    float land = max(1.-smoothstep(-e,e,q.y-ridge), cedar);
    float gate = torii(vec2(q.x+.40, q.y-.088)/.088)*.088;
    land = max(land, 1.-smoothstep(-e*.6, e*.6, gate));
    return mix(c, mix(vec3(.0035,.0042,.012), vec3(.013,.007,.018), day), land);
}`;
    const forest = `
float fir(vec2 p, float r, out float snow) {                     // p in tree heights, root at the origin
    float a = abs(p.x), v = p.y + a*.42, tiers = 6.5 + r*3.;
    float s = fract((1.-v)*tiers + r), w = .205*pow(max(1.-v,0.),.86)*(.50+.62*s);
    w += (n(vec2(p.x*70.+r*90., p.y*46.))-.5)*.034*(1.-v*.6);
    float leaf = smoothstep(.006,-.006, a-w)*step(.05,p.y)*step(v,1.02);
    float trunk = step(a,.013)*step(-.04,p.y)*step(p.y,.12);
    snow = leaf*smoothstep(.30,.95, s + (n(p*vec2(34.,20.)+r*40.)-.5)*.75)*smoothstep(.0,.05,w-a+.03);
    return max(leaf, trunk);
}
vec3 scene(vec2 q, vec2 f) {
    float e = 1.4/unit;
    vec3 c = mix(vec3(.026,.052,.118), vec3(.0035,.0055,.017), smoothstep(.1,1.35,q.y));
    vec2 moon = vec2(moonx, .72); float d = length(q-moon);
    c += (stars(f + vec2(0.,-travel*.05), 38.)*.6 + stars(f*1.6 + vec2(9.,-travel*.08), 45.)*.3)*vec3(.8,.88,1.)*smoothstep(.35,.8,q.y);
    // Aurora: folded curtains, brighter toward the foot of the page
    float fold = q.x*1.5 + (fbm3(vec2(q.x*1.3 + travel*.0002, 2.))-.5)*1.7;
    float hem = .43 + .11*sin(fold*2.1+.6) + .05*sin(fold*5.3);
    float rays = .45 + .85*fbm3(vec2(fold*9., q.y*.7)), above = q.y-hem;
    float veil = smoothstep(-.10,.09,above)*exp(-max(above,0.)*3.6)*rays*(.12+.88*day);
    c += veil*mix(vec3(.03,.25,.17), vec3(.12,.06,.30), smoothstep(.02,.42,above))*.75;
    float disc = 1.-smoothstep(.044-e,.044+e,d);
    c += vec3(.16,.21,.34)*exp(-d*6.5) + vec3(.30,.36,.5)*exp(-d*26.);
    c = mix(c, vec3(.86,.90,1.)*(.68+.34*fbm3((q-moon)*34.+5.)), disc);
    vec3 mist = vec3(.040,.078,.155);
    // Far mountains
    float far = .43 + (fbm(vec2(q.x*2.1+9.,3.))-.5)*.34;
    float face = fbm(vec2(q.x*9., q.y*8.)+q.x*4.) - fbm(vec2(q.x*9.+.35, q.y*8.+.2)+q.x*4.);
    c = mix(c, mix(vec3(.026,.045,.095)+vec3(.12,.16,.25)*clamp(face*3.+.18,0.,1.), mist, smoothstep(.46,.2,q.y)), 1.-smoothstep(-e,e,q.y-far));
    // Four belts of forest, each with mist lying at its feet
    for (int i = 0; i < 4; i++) {
        float k = float(i), z = k/3., many = mix(27., 6.2, pow(z,.8)), sway = travel*.00002*(k+1.);
        float x = q.x + k*.37 + sway;
        float ground = mix(.285,.075,z) + (fbm3(vec2(x*2.3+k*5.,k))-.5)*.10 ;
        vec3 dark = mix(vec3(.022,.043,.088), vec3(.0045,.009,.021), z), white = mix(vec3(.060,.098,.18), vec3(.115,.165,.29), z);
        for (int j = -1; j < 2; j++) {
            float id = floor(x*many)+float(j), r = hash(vec2(id+60.,k*7.+3.)), r2 = hash(vec2(id+60.,k*7.+4.));
            float x0 = (id+.5+(r-.5)*.8)/many, home = x0-k*.37-sway;
            if (r2 < .16 || (i == 3 && abs(home) < .27)) continue;
            float g = mix(.285,.075,z) + (fbm3(vec2(x0*2.3+k*5.,k))-.5)*.10 ;
            float tall = mix(.10,.42,z)*(.62+.6*r2), snow, t = fir(vec2(x-x0,q.y-g+.01)/tall, r, snow);
            float side = smoothstep(-.12,.14,(x-x0)/tall);
            c = mix(c, mix(dark, white*(.45+.8*side), snow*.85), t);
        }
        float bank = 1.-smoothstep(-e*2.,e*2.,q.y-ground);
        float drift = fbm(vec2(x*5.,(q.y-ground)*16.+k*4.));
        c = mix(c, mix(vec3(.040,.066,.135), vec3(.105,.145,.255), drift)*(.65+.35*z), bank);
        float low = exp(-abs(q.y-ground)*mix(26.,13.,z))*(.42+.5*fbm3(vec2(x*3.+travel*.0002*k,q.y*7.)));
        c = mix(c, mist*1.25, low*mix(.75,.34,z));
    }
    // The lit tree in the clearing
    vec2 p = (q-vec2(0.,.085))/.50; float snow, t = fir(p,.37,snow), glow = smoothstep(.35,1.,day);
    c += vec3(.62,.27,.07)*glow*(exp(-length((p-vec2(0.,.36))*vec2(1.5,1.))*4.2)*.42 + exp(-length((p-vec2(0.,-.02))*vec2(1.,3.6))*4.5)*.50);
    c = mix(c, mix(vec3(.005,.013,.018)+vec3(.05,.024,.006)*glow, vec3(.13,.17,.27)+vec3(.20,.09,.02)*glow, snow*.85), t);
    vec3 lamps = vec3(0.);
    for (int a = -1; a < 2; a++) for (int b = -1; b < 2; b++) {
        float row = floor(p.y*15.+p.x*3.)+float(a), col = floor(p.x*19.)+float(b), r = hash(vec2(col+40.,row+20.));
        vec2 at = vec2((col+.5+(r-.5)*.6)/19., 0.); at.y = (row+.5+(hash(vec2(col+80.,row))-.5)*.5-at.x*3.)/15.;
        float room = .17*(1.-at.y)-abs(at.x);
        if (r < .22 || at.y < .09 || at.y > .93 || room < 0.) continue;
        float on = smoothstep(at.y*.75, at.y*.75+.12, glow*1.05-.05), l = length(p-at)*.50*unit;
        vec3 tint = r < .45 ? vec3(1.,.20,.10) : r < .62 ? vec3(.35,.62,1.) : vec3(1.,.66,.26);
        lamps += tint*on*(1.7*exp(-l*l/(2.2+unit*.004)) + .20*exp(-l/(unit*.011)));
    }
    vec2 s = p-vec2(0.,1.015); float ang = atan(s.x,s.y), rad = length(s);
    float star = 1.-smoothstep(-.003,.003, rad-.017-.015*pow(abs(cos(ang*2.5)),3.));
    c += lamps + glow*vec3(1.4,.82,.30)*(star*1.3 + .34*exp(-rad*24.));
    // Snow at five depths; the nearest flakes fall out of focus
    if (part < 0.) for (int i = 0; i < 5; i++) {       // live preview only: the site moves its own snow
        float k = float(i), cell = 34.+k*k*15.+k*18.;
        vec2 w = f + vec2(k*31. + sin(travel*.0016+k*2.)*(5.+7.*k), -travel*(.05+.095*k)), id = floor(w/cell);
        float r = hash(id+k*17.); vec2 at = (id+.25+.5*vec2(r,hash(id+k*17.+50.)))*cell;
        float wide = .75+k*k*.42+r, l = length(w-at), soft = .5+k*k*.32;
        float a = (1.-smoothstep(wide-soft,wide+soft,l))*step(.42,hash(id+k*17.+99.));
        c += vec3(.62,.74,1.)*a*mix(.42,.040,k/4.);
    }
    return c;
}`;
    const scenes = {dawn: {code: dawn, foot: "#0a0714"}, forest: {code: forest, foot: "#0c1a35"}};
    return {common, scenes};
})();
