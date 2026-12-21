/**
 * [Nitro Cloud] Driver VidHigh (ex-Morencius/HgLink) v2
 *
 * El embed viejo (packer JW + links.hls4) ya no existe: morencius.com/embed/<code>
 * redirige a vidhigh-play.com/<slug> (SPA). Flujo nuevo del player:
 *   1) GET  /api/stream?s=<slug>                         -> metadata/settings
 *   2) GET  /api/stream/tracking?c=<slug AES-CBC hex>&transport=body
 *      -> 204 con el payload cifrado en el header x-tracking
 *   3) Descifrar x-tracking (AES-CBC, clave/IV deterministas del player)
 *      -> JSON {stream:{tiktok|tiktok_alt|hls|direct, ads:[...]}}
 * Los popups/botón Play son de la UI: por API no se simulan.
 * Si la URL todavía es morencius.com/embed/<code> (slug final desconocido),
 * se cae al modo WebView del motor Nitro, que sigue la redirección, clickea
 * el Play y captura el .m3u8 por red.
 *
 * Clave/IV (replicado del player):
 *  - key: hex de los codepoints de SECRETKEY123 estilizado, recortado a 32 chars hex.
 *  - iv : hex de los codepoints de la sal emoji + primeros 3 hex del host, a 32 chars.
 */
function hlUa() {
    return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
}
function hlOrigin(u) {
    var m = (u || "").match(/^(https?:\/\/[^\/]+)/);
    return m ? m[1] : "";
}
function hlHost(u) {
    var m = (u || "").match(/^https?:\/\/([^\/]+)/);
    return m ? m[1] : "";
}
function hlResolve(base, ref) {
    ref = (ref || "").trim();
    if (/^https?:\/\//i.test(ref)) return ref;
    if (ref.charAt(0) === "/") {
        var o = hlOrigin(base);
        return o ? (o + ref) : ref;
    }
    var cut = base.lastIndexOf("/");
    return (cut === -1 ? base : base.slice(0, cut + 1)) + ref;
}
function vhHeader(headers, name) {
    if (!headers) return "";
    var wanted = name.toLowerCase();
    for (var k in headers) {
        if (String(k).toLowerCase() === wanted) return String(headers[k] || "");
    }
    return "";
}
function vhGet(url, headers) {
    headers = headers || {};
    if (typeof nitro !== "undefined" && nitro && nitro.fetchFull) {
        try {
            var raw = nitro.fetchFull(url, "GET", null, JSON.stringify(headers));
            var j = JSON.parse(raw || "{}");
            return { status: parseInt(j.status || "0", 10), body: j.body || "", headers: j.headers || {} };
        } catch (e) {
            nitro.log("❓ [vh] fetchFull error: " + e);
            return { status: 0, body: "", headers: {} };
        }
    }
    return fetch(url, { headers: headers, credentials: "same-origin" }).then(function (r) {
        var h = {};
        try { r.headers.forEach(function (v, k) { h[k] = v; }); } catch (e) {}
        return r.text().then(function (b) { return { status: r.status, body: b || "", headers: h }; });
    });
}
function vhGetText(url, headers, tag) {
    return Promise.resolve(vhGet(url, headers)).then(function (res) {
        nitro.log("📡 [vh] " + (tag || "GET") + " status=" + res.status + " len=" + (res.body || "").length);
        return res.status === 200 ? res.body : null;
    });
}

// ---------- AES-128 CBC (puro JS, PKCS7) ----------
var vhSbox = null;
var vhInvSbox = null;
function vhGfMul(a, b) {
    var r = 0;
    while (b) {
        if (b & 1) r ^= a;
        a = (a << 1) ^ (a & 0x80 ? 0x11b : 0);
        b >>= 1;
    }
    return r & 255;
}
function vhGfPow(a, e) {
    var r = 1;
    while (e) {
        if (e & 1) r = vhGfMul(r, a);
        a = vhGfMul(a, a);
        e >>= 1;
    }
    return r;
}
function vhRotl8(x, n) { return ((x << n) | (x >> (8 - n))) & 255; }
function vhInitSbox() {
    if (vhSbox) return;
    vhSbox = new Array(256); vhInvSbox = new Array(256);
    for (var i = 0; i < 256; i++) {
        var inv = i ? vhGfPow(i, 254) : 0;
        var s = (inv ^ vhRotl8(inv, 1) ^ vhRotl8(inv, 2) ^ vhRotl8(inv, 3) ^ vhRotl8(inv, 4) ^ 0x63) & 255;
        vhSbox[i] = s; vhInvSbox[s] = i;
    }
}
function vhKeyExpansion(key) {
    vhInitSbox();
    var words = [], i, temp;
    for (i = 0; i < 4; i++) words.push([key[i * 4], key[i * 4 + 1], key[i * 4 + 2], key[i * 4 + 3]]);
    var rcon = 1;
    for (i = 4; i < 44; i++) {
        temp = words[i - 1].slice();
        if (i % 4 === 0) {
            temp = [vhSbox[temp[1]] ^ rcon, vhSbox[temp[2]], vhSbox[temp[3]], vhSbox[temp[0]]];
            rcon = vhGfMul(rcon, 2);
        }
        words.push([words[i - 4][0] ^ temp[0], words[i - 4][1] ^ temp[1], words[i - 4][2] ^ temp[2], words[i - 4][3] ^ temp[3]]);
    }
    var roundKeys = [];
    for (i = 0; i < 11; i++) {
        var rk = [];
        for (var w = 0; w < 4; w++) rk = rk.concat(words[i * 4 + w]);
        roundKeys.push(rk);
    }
    return roundKeys;
}
function vhAddRoundKey(state, rk) { for (var i = 0; i < 16; i++) state[i] ^= rk[i]; }
function vhSubBytes(state, box) { for (var i = 0; i < 16; i++) state[i] = box[state[i]]; }
function vhShiftRows(state, inverse) {
    var out = state.slice(), r, c, src;
    for (r = 0; r < 4; r++) {
        for (c = 0; c < 4; c++) {
            src = inverse ? ((c - r + 4) % 4) : ((c + r) % 4);
            out[c * 4 + r] = state[src * 4 + r];
        }
    }
    return out;
}
function vhMixColumns(state, inverse) {
    var out = state.slice(), c, i, a;
    var m = inverse ? [[14,11,13,9],[9,14,11,13],[13,9,14,11],[11,13,9,14]] : [[2,3,1,1],[1,2,3,1],[1,1,2,3],[3,1,1,2]];
    for (c = 0; c < 4; c++) {
        a = [state[c * 4], state[c * 4 + 1], state[c * 4 + 2], state[c * 4 + 3]];
        for (i = 0; i < 4; i++) {
            out[c * 4 + i] = vhGfMul(a[0], m[i][0]) ^ vhGfMul(a[1], m[i][1]) ^ vhGfMul(a[2], m[i][2]) ^ vhGfMul(a[3], m[i][3]);
        }
    }
    return out;
}
function vhEncryptBlock(input, roundKeys) {
    var state = input.slice(), round;
    vhAddRoundKey(state, roundKeys[0]);
    for (round = 1; round < 10; round++) {
        vhSubBytes(state, vhSbox);
        state = vhShiftRows(state, false);
        state = vhMixColumns(state, false);
        vhAddRoundKey(state, roundKeys[round]);
    }
    vhSubBytes(state, vhSbox);
    state = vhShiftRows(state, false);
    vhAddRoundKey(state, roundKeys[10]);
    return state;
}
function vhDecryptBlock(input, roundKeys) {
    var state = input.slice(), round;
    vhAddRoundKey(state, roundKeys[10]);
    for (round = 9; round >= 1; round--) {
        state = vhShiftRows(state, true);
        vhSubBytes(state, vhInvSbox);
        vhAddRoundKey(state, roundKeys[round]);
        state = vhMixColumns(state, true);
    }
    state = vhShiftRows(state, true);
    vhSubBytes(state, vhInvSbox);
    vhAddRoundKey(state, roundKeys[0]);
    return state;
}
function vhHexToBytes(hex) {
    var out = [];
    for (var i = 0; i < hex.length; i += 2) out.push(parseInt(hex.substr(i, 2), 16));
    return out;
}
function vhBytesToHex(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += ("0" + bytes[i].toString(16)).slice(-2);
    return s;
}
function vhGenKeyHex() {
    var chars = ["\uD835\uDD4A", "\uD835\uDD3C", "\uD835\uDD6E", "\uD835\uDE81", "\uD835\uDD3C", "\uD835\uDE83", "\uD835\uDDDA", "\uD835\uDDD4", "\uD835\uDDE8", "\uD835\uDFD9", "\uD835\uDFDA", "\uD835\uDFDB"];
    var e = "";
    for (var i = 0; i < chars.length; i++) e += chars[i].codePointAt(0).toString(16);
    e += Math.floor(Date.now() / 86400000).toString(16);
    return e.slice(0, 32).padEnd(32, "0");
}
function vhGenIvHex(seed) {
    var salt = ["\uD83D\uDD10", "\uD83D\uDDDD\uFE0F", "\uD83D\uDD11", "\uD83D\uDEAA", "\uD83D\uDEE1\uFE0F", "\u26A1"];
    var n = "";
    for (var i = 0; i < salt.length; i++) n += salt[i].codePointAt(0).toString(16);
    seed = seed || "";
    for (var j = 0; j < seed.length; j++) {
        var h = seed.charCodeAt(j).toString(16);
        n += (h.length < 2 ? "0" + h : h);
    }
    if (n.length > 32) n = n.slice(0, 32);
    else if (n.length < 32) n = n.padEnd(32, "0");
    return n;
}
function vhAesCbcEncrypt(text, seed) {
    vhInitSbox();
    var key = vhHexToBytes(vhGenKeyHex());
    var iv = vhHexToBytes(vhGenIvHex(seed));
    var roundKeys = vhKeyExpansion(key);
    var data = [];
    for (var i = 0; i < text.length; i++) data.push(text.charCodeAt(i) & 255);
    var padLen = 16 - (data.length % 16);
    for (i = 0; i < padLen; i++) data.push(padLen);
    var out = [], prev = iv.slice(), block, j;
    for (i = 0; i < data.length; i += 16) {
        block = data.slice(i, i + 16);
        for (j = 0; j < 16; j++) block[j] ^= prev[j];
        block = vhEncryptBlock(block, roundKeys);
        out = out.concat(block);
        prev = block;
    }
    return vhBytesToHex(out);
}
function vhAesCbcDecrypt(hex, seed) {
    vhInitSbox();
    var key = vhHexToBytes(vhGenKeyHex());
    var iv = vhHexToBytes(vhGenIvHex(seed));
    var roundKeys = vhKeyExpansion(key);
    var data = vhHexToBytes(hex);
    if (!data.length || data.length % 16 !== 0) throw new Error("bad ciphertext length");
    var out = [], prev = iv.slice(), block, dec, j;
    for (var i = 0; i < data.length; i += 16) {
        block = data.slice(i, i + 16);
        dec = vhDecryptBlock(block, roundKeys);
        for (j = 0; j < 16; j++) dec[j] ^= prev[j];
        out = out.concat(dec);
        prev = block;
    }
    var padLen = out[out.length - 1];
    if (padLen >= 1 && padLen <= 16) out = out.slice(0, out.length - padLen);
    var s = "";
    for (i = 0; i < out.length; i++) s += String.fromCharCode(out[i]);
    return decodeURIComponent(escape(s));
}

// ---------- Validación de candidatos (heredada del driver viejo) ----------
function hlLastRef(body) {
    var lines = body.split(/\r?\n/);
    for (var i = lines.length - 1; i >= 0; i--) {
        var L = lines[i].trim();
        if (L && L.charAt(0) !== "#") return L;
    }
    return "";
}
function vhGetRange(url, headers, bytesWanted, start) {
    var h = {};
    for (var k in (headers || {})) h[k] = headers[k];
    h["Range"] = "bytes=" + (start || 0) + "-" + bytesWanted;
    return Promise.resolve(vhGet(url, h)).then(function (res) {
        return (res.status === 200 || res.status === 206) ? res.body : null;
    });
}
function hlValidate(candidate) {
    var url = candidate.url, headers = candidate.headers;
    var cap = (url.indexOf("/stream/") !== -1 || url.indexOf("master.txt") !== -1) ? 3000000 : 1000000;
    return vhGetText(url, headers, "MASTER").then(function (master) {
        if (!master || master.indexOf("#EXTM3U") === -1) { nitro.log("⛔ [vh] master fail"); return { ok: false }; }
        var chosenUrl = url, segBase = url;
        if (master.indexOf("#EXT-X-STREAM-INF") !== -1) {
            var vBands = [], re = /#EXT-X-STREAM-INF:([^\r\n]+)\r?\n([^\s#\r\n]+)/g, vm;
            while ((vm = re.exec(master)) !== null) {
                var bm = vm[1].match(/BANDWIDTH=(\d+)/);
                vBands.push({ band: bm ? parseInt(bm[1], 10) : 0, ref: vm[2] });
            }
            var best = null;
            for (var vi = 0; vi < vBands.length; vi++) {
                if (vBands[vi].band > 0 && vBands[vi].band <= cap && (!best || vBands[vi].band > best.band)) best = vBands[vi];
            }
            if (!best) {
                best = vBands[0];
                for (vi = 1; vi < vBands.length; vi++) if (vBands[vi].band < best.band) best = vBands[vi];
            }
            if (!best) return { ok: false };
            chosenUrl = hlResolve(url, best.ref);
            return vhGetText(chosenUrl, headers, "VARIANT").then(function (variantBody) {
                if (!variantBody || variantBody.indexOf("#EXTINF") === -1) return { ok: false };
                return vhProbeSegment(chosenUrl, variantBody, headers).then(function (ok) {
                    return ok ? { ok: true, url: chosenUrl } : { ok: false };
                });
            });
        }
        if (master.indexOf("#EXTINF") === -1) return { ok: false };
        return vhProbeSegment(segBase, master, headers).then(function (ok) {
            return ok ? { ok: true, url: chosenUrl } : { ok: false };
        });
    });
}
function vhProbeSegment(base, playlistBody, headers) {
    var segRef = hlLastRef(playlistBody);
    if (!segRef) return Promise.resolve(false);
    var segUrl = hlResolve(base, segRef);
    return vhGetRange(segUrl, headers, 255, 0).then(function (probe) {
        if (!probe || !probe.length) return false;
        if (probe.charAt(0) === "G") return true;
        if (probe.indexOf("ftyp") !== -1) return true;
        var looksPng = probe.charCodeAt(0) === 0x89 || probe.charCodeAt(0) === 0xFFFD;
        if (looksPng && probe.indexOf("PNG") === 1) {
            return vhGetRange(segUrl, headers, 1000, 70).then(function (tail) {
                return !!(tail && tail.charAt(0) === "G");
            });
        }
        return probe.length >= 100;
    });
}
function hlBuild(streamUrl, refererUrl) {
    return {
        url: streamUrl.replace(/\\/g, ""),
        headers: { "Referer": refererUrl, "Origin": hlOrigin(refererUrl), "User-Agent": hlUa() }
    };
}
function vhWebviewFallback(url) {
    try {
        nitro.log("🌐 [vh] fallback check typeof nitro=" + typeof nitro + " webViewExtract=" + (typeof nitro !== "undefined" && nitro ? typeof nitro.webViewExtract : "n/a"));
        if (typeof nitro !== "undefined" && nitro && nitro.webViewExtract) {
            nitro.log("🌐 [vh] fallback WebView para: " + url);
            nitro.webViewExtract(url);
            return { type: "webview_mode" };
        }
    } catch (e) { nitro.log("❓ [vh] webview fallback error: " + e); }
    return null;
}

async function extract(url) {
    nitro.log("🔍 Nitro Driver Cloud: VidHigh/Morencius v2 (API + AES + WebView fallback)");

    var host = hlHost(url);
    var origin = hlOrigin(url);
    var path = (url.match(/^https?:\/\/[^\/]+(\/.*)?$/) || [])[1] || "/";
    var segments = path.split("/").filter(function (s) { return s.length > 0; });
    var isEmbed = segments.indexOf("embed") !== -1;
    var slug = segments.length ? segments[segments.length - 1].split("?")[0] : "";

    // URL vieja morencius.com/embed/<code> (o /e/<code>): el slug final vive
    // tras la redirección 302. Se resuelve con el mapa code->URL final
    // (vidhigh_map.json en este repo); si no está, se intenta redirect manual
    // y como último recurso el fallback WebView del motor Nitro.
    if (isEmbed || !slug || segments[0] === "e") {
        var discovered = null;
        try {
            var mapBody = await vhGetText("https://raw.githubusercontent.com/ezzxg/appmegaezzpub/main/vidhigh_map.json", {}, "MAP");
            if (mapBody) {
                var mapObj = JSON.parse(mapBody);
                discovered = mapObj[slug] || null;
                nitro.log("🗺️ [vh] map lookup " + slug + " -> " + discovered);
            }
        } catch (e) {
            nitro.log("❓ [vh] map lookup falló: " + e);
        }
        if (!discovered) {
            try {
                var manualResp = await fetch(url, { redirect: "manual", credentials: "include" });
                var loc = manualResp.headers && manualResp.headers.get ? manualResp.headers.get("location") : null;
                nitro.log("↪️ [vh] manual redirect status=" + manualResp.status + " type=" + manualResp.type + " location=" + loc);
                if (loc && loc.indexOf("/embed/") === -1) discovered = loc;
            } catch (e) {
                nitro.log("❓ [vh] manual redirect falló: " + e);
            }
        }
        if (!discovered) return vhWebviewFallback(url);
        url = discovered;
        host = hlHost(url);
        origin = hlOrigin(url);
        path = (url.match(/^https?:\/\/[^\/]+(\/.*)?$/) || [])[1] || "/";
        segments = path.split("/").filter(function (s) { return s.length > 0; });
        slug = segments.length ? segments[segments.length - 1].split("?")[0] : "";
        if (!slug || segments.indexOf("embed") !== -1) return vhWebviewFallback(url);
    }

    try {
        var pageUrl = origin + "/" + slug;
        var hdrs = { "Referer": pageUrl, "Origin": origin, "User-Agent": hlUa(), "Accept": "application/json, text/plain, */*" };

        var meta = await vhGet(origin + "/api/stream?s=" + encodeURIComponent(slug), hdrs);
        nitro.log("📡 [vh] /api/stream status=" + meta.status);
        if (meta.status !== 200) return vhWebviewFallback(url);

        var enc = vhAesCbcEncrypt(slug, host);
        var trackUrl = origin + "/api/stream/tracking?c=" + enc + "&transport=body";
        var track = await vhGet(trackUrl, hdrs);
        var xt = vhHeader(track.headers, "x-tracking");
        if (!xt && track.body && /^[0-9a-fA-F\s]+$/.test(track.body.trim())) xt = track.body.trim();
        if (!xt) {
            nitro.log("⚠️ [vh] tracking sin x-tracking (status=" + track.status + ")");
            return vhWebviewFallback(url);
        }
        var plain = vhAesCbcDecrypt(xt.replace(/\s+/g, ""), host);
        var obj = JSON.parse(plain);
        var stream = obj.stream || obj;
        nitro.log("🧩 [vh] stream descifrado, campos: " + Object.keys(stream).join(","));

        var order = stream.prefer === "hls" ? ["hls", "tiktok", "tiktok_alt", "direct"] : ["tiktok", "tiktok_alt", "hls", "direct"];
        var cands = [];
        for (var i = 0; i < order.length; i++) {
            var f = stream[order[i]];
            if (typeof f === "string" && f) cands.push(hlBuild(f, pageUrl));
        }
        if (!cands.length) {
            nitro.log("⚠️ [vh] sin fuentes en el payload");
            return vhWebviewFallback(url);
        }
        for (var ci = 0; ci < cands.length; ci++) {
            nitro.log("🧪 [vh] validando " + (ci + 1) + "/" + cands.length + ": " + cands[ci].url.substring(0, 90));
            var verdict = await hlValidate(cands[ci]);
            if (verdict && verdict.ok) {
                // Devolver el MASTER (master.txt), no la variante elegida:
                // la app clasifica HLS por "master.txt"; una variante
                // index-*.txt cae en Progressive y ExoPlayer no la reconoce.
                nitro.log("✅ [vh] criterio OK -> master: " + cands[ci].url.substring(0, 120));
                return cands[ci];
            }
            nitro.log("⛔ [vh] inválido: " + cands[ci].url.substring(0, 90));
        }
        nitro.log("⚠️ [vh] ninguna fuente validó; devolviendo la primera");
        return cands[0];
    } catch (e) {
        nitro.log("❌ [vh] extract error: " + e);
        return vhWebviewFallback(url);
    }
}
