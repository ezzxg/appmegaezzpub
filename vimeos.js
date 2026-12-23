/**
 * Nitro Driver: vimeos.net (xvsPlaybackGuard)
 *
 * Flujo verificado:
 *  1) GET al embed -> HTML con <form id="playback" method="post"> e inputs
 *     ocultos (op, file_code, pg_challenge, pg_credential, pg_context,
 *     pg_retry_ticket). El reto es de un solo uso / tiempo limitado.
 *  2) POST application/x-www-form-urlencoded al action del form con los
 *     campos ocultos EN ORDEN DE DOCUMENTO -> HTML con
 *     window.xvsPlayback = XVSPlaybackGuard.create({url, credential}).
 *  3) Devolver { url: master.m3u8, headers: { User-Agent, Referer, Origin,
 *     X-XVS-Playback: credential } }. El master, sublistas y segmentos
 *     exigen X-XVS-Playback.
 *
 * Regla del motor: solo `function` / `async function` en nivel superior
 * (nada de const/let/var fuera de funciones), porque el script se inyecta
 * dentro de un IIFE.
 */

async function extract(url) {
    return await _vimeos_extract(url);
}

function _vimeos_log(msg) {
    try {
        nitro.log("[vimeos] " + msg);
    } catch (e) {}
}

function _vimeos_decodeEntities(str) {
    return String(str === null || str === undefined ? "" : str)
        .replace(/&amp;/gi, "&")
        .replace(/&quot;/gi, '"')
        .replace(/&#0*34;/g, '"')
        .replace(/&#0*38;/g, "&")
        .replace(/&#0*39;|&apos;/gi, "'")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">");
}

function _vimeos_getAttr(tag, name) {
    var re = new RegExp("\\b" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s\"'=<>`]+))", "i");
    var m = tag.match(re);
    if (!m) return null;
    if (m[1] !== undefined) return _vimeos_decodeEntities(m[1]);
    if (m[2] !== undefined) return _vimeos_decodeEntities(m[2]);
    return _vimeos_decodeEntities(m[3]);
}

function _vimeos_encodeForm(value) {
    return encodeURIComponent(String(value === null || value === undefined ? "" : value))
        .replace(/%20/g, "+")
        .replace(/[!'()*~]/g, function (c) {
            return "%" + c.charCodeAt(0).toString(16).toUpperCase();
        });
}

function _vimeos_resolve(base, action) {
    var a = _vimeos_decodeEntities(action || "").replace(/\\\//g, "/");
    if (!a) return base;
    if (/^https?:\/\//i.test(a)) return a;
    if (a.indexOf("//") === 0) return "https:" + a;
    var originM = base.match(/^(https?:\/\/[^\/]+)/i);
    var origin = originM ? originM[1] : "https://vimeos.net";
    if (a.charAt(0) === "/") return origin + a;
    var basePath = base.replace(/[?#].*$/, "");
    basePath = basePath.replace(/\/[^\/]*$/, "/");
    return basePath + a.replace(/^\.\//, "");
}

/**
 * Extrae el formulario de reto. Devuelve { action, method, fields:[{name,value}] }.
 * Solo se toman <input> ocultos (type="hidden" o sin type) en orden de documento;
 * los <button> / <noscript> se ignoran.
 */
function _vimeos_parseForm(html) {
    var best = null;
    var formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
    var fm;
    while ((fm = formRe.exec(html))) {
        var attrs = fm[1] || "";
        var inner = fm[2] || "";
        var id = _vimeos_getAttr("<form " + attrs + ">", "id") || "";
        var action = _vimeos_getAttr("<form " + attrs + ">", "action") || "";
        var method = (_vimeos_getAttr("<form " + attrs + ">", "method") || "post").toLowerCase();
        var fields = [];
        var inputRe = /<input\b[^>]*>/gi;
        var im;
        while ((im = inputRe.exec(inner))) {
            var tag = im[0];
            var type = (_vimeos_getAttr(tag, "type") || "text").toLowerCase();
            if (type !== "hidden") continue;
            var name = _vimeos_getAttr(tag, "name");
            if (!name) continue;
            var value = _vimeos_getAttr(tag, "value");
            fields.push({ name: name, value: value === null ? "" : value });
        }
        if (!fields.length) continue;
        var candidate = { action: action, method: method, fields: fields };
        var hasChallenge = false;
        for (var i = 0; i < fields.length; i++) {
            if (fields[i].name === "pg_challenge" || fields[i].name === "file_code") {
                hasChallenge = true;
                break;
            }
        }
        if (id.toLowerCase() === "playback") return candidate;
        if (hasChallenge) best = candidate;
    }
    return best;
}

function _vimeos_readObject(text, start) {
    var depth = 0;
    var inStr = false;
    var esc = false;
    for (var i = start; i < text.length; i++) {
        var ch = text.charAt(i);
        if (inStr) {
            if (esc) esc = false;
            else if (ch === "\\") esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === "{") depth++;
        else if (ch === "}") {
            depth--;
            if (depth === 0) return text.substring(start, i + 1);
        }
    }
    return "";
}

function _vimeos_parseGrant(html) {
    var grant = { url: "", credential: "" };
    if (!html) return grant;

    var re = /XVSPlaybackGuard\s*\.\s*create\s*\(/;
    var m = re.exec(html);
    if (m) {
        var start = html.indexOf("{", m.index + m[0].length);
        if (start >= 0) {
            var jsonStr = _vimeos_readObject(html, start);
            if (jsonStr) {
                try {
                    var obj = JSON.parse(jsonStr);
                    if (obj) {
                        if (obj.url) grant.url = String(obj.url);
                        if (obj.credential) grant.credential = String(obj.credential);
                    }
                } catch (e) {
                    _vimeos_log("No se pudo parsear xvsPlayback: " + e.message);
                }
            }
        }
    }

    _vimeos_log("parseGrant: regexMatch=" + (m ? "yes" : "no") + " url=" + (grant.url ? grant.url.substring(0,40) : "EMPTY") + " cred=" + (grant.credential ? grant.credential.substring(0,8) : "EMPTY"));

    if (!grant.url) {
        var um = html.match(/"url"\s*:\s*"((?:\\.|[^"\\])*)"/);
        if (um) {
            var candidateUrl = um[1];
            try { candidateUrl = JSON.parse('"' + candidateUrl + '"'); } catch (e2) {}
            if (/^https?:\/\//i.test(candidateUrl)) grant.url = candidateUrl;
        }
    }
    if (!grant.credential) {
        var cm = html.match(/"credential"\s*:\s*"([^"]+)"/);
        if (cm) grant.credential = cm[1];
    }

    // Ultimo recurso: buscar m3u8 suelto y credential suelto
    if (!grant.url) {
        var mm = html.match(/https?:\/\/[^"'\\s<>]+\.m3u8[^"'\\s<>]*/i);
        if (mm) grant.url = mm[0];
    }
    if (!grant.credential) {
        var cm2 = html.match(/"credential"\s*:\s*"([^"]+)"/);
        if (cm2) grant.credential = cm2[1];
    }

    _vimeos_log("parseGrant final: url=" + (grant.url ? grant.url.substring(0,40) : "EMPTY") + " cred=" + (grant.credential ? grant.credential.substring(0,8) : "EMPTY"));

    grant.url = _vimeos_decodeEntities(grant.url).replace(/\\\//g, "/");
    grant.credential = _vimeos_decodeEntities(grant.credential);
    return grant;
}

function _vimeos_baseN(num, base) {
    var digits = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    var s = "";
    var n = num;
    do {
        s = digits.charAt(n % base) + s;
        n = Math.floor(n / base);
    } while (n > 0);
    return s;
}

function _vimeos_unescapeJsString(str) {
    return String(str || "")
        .replace(/\\'/g, "'")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
}

function _vimeos_unpackPacker(text) {
    var packedRe = /eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*d\s*\)\s*\{[\s\S]*?\}\s*\(\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)")\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)")\s*\.split\s*\(\s*['"]\|['"]\s*\)\s*\)\s*\)/;
    var out = "";
    var m;
    var re = new RegExp(packedRe.source, "g");
    while ((m = re.exec(text))) {
        var payload = m[1] !== undefined ? m[1] : m[2];
        var base = parseInt(m[3], 10);
        var count = parseInt(m[4], 10);
        var keysRaw = m[5] !== undefined ? m[5] : m[6];
        if (!payload || !base || !count) continue;
        payload = _vimeos_unescapeJsString(payload);
        var keys = _vimeos_unescapeJsString(keysRaw).split("|");
        var decoded = payload;
        var i = count;
        while (i--) {
            if (keys[i]) {
                var token = _vimeos_baseN(i, base);
                var tokenRe = new RegExp("\\b" + token + "\\b", "g");
                decoded = decoded.replace(tokenRe, keys[i]);
            }
        }
        out += decoded + "\n";
    }
    return out;
}

function _vimeos_findM3u8(text) {
    if (!text) return "";
    var cleaned = _vimeos_decodeEntities(String(text)).replace(/\\\//g, "/");
    var m = cleaned.match(/https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*/i);
    if (m) return m[0];
    var m2 = cleaned.match(/["']file["']\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
    if (m2) {
        var u = m2[1].replace(/\\\//g, "/");
        if (u.indexOf("//") === 0) u = "https:" + u;
        return u;
    }
    return "";
}

function _vimeos_webviewFallback(embedUrl, origin, UA, credential) {
    // Cabeceras que usara el interceptor del WebView al capturar el .m3u8 real.
    var headers = {
        "User-Agent": UA,
        "Referer": origin + "/",
        "Origin": origin
    };
    if (credential) headers["X-XVS-Playback"] = credential;
    try {
        nitro.onResult(JSON.stringify({ url: null, headers: headers }));
    } catch (e) {}
    try {
        // webViewExtract es void en el puente: carga la URL y el interceptor
        // universal de .m3u8 completa la extraccion cuando el player la pide.
        nitro.webViewExtract(embedUrl);
    } catch (e2) {
        _vimeos_log("Error webViewExtract: " + (e2 && e2.message ? e2.message : String(e2)));
    }
    return { type: "webview_mode" };
}

async function _vimeos_extract(url) {
    var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
    var embedUrl = String(url || "").trim();
    if (!/^https?:\/\//i.test(embedUrl)) {
        embedUrl = "https://" + embedUrl.replace(/^\/+/, "");
    }
    var originM = embedUrl.match(/^(https?:\/\/[^\/]+)/i);
    var origin = originM ? originM[1] : "https://vimeos.net";
    var host = origin.replace(/^https?:\/\//i, "");
    if (!/vimeos\.net$/i.test(host)) origin = "https://vimeos.net";

    _vimeos_log("Iniciando: " + embedUrl);

    var lastHtml = "";
    var grant = { url: "", credential: "" };
    var pageOrigin = origin;

    try {
        for (var attempt = 1; attempt <= 2; attempt++) {
            // 1) GET fresco del embed (el reto es de un solo uso / tiempo limitado)
            var getHeaders = {
                "User-Agent": UA,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
                "Referer": origin + "/",
                "Origin": origin
            };
            var getRaw = nitro.fetchFull(embedUrl, "GET", null, JSON.stringify(getHeaders));
            var getRes = {};
            try { getRes = JSON.parse(getRaw || "{}"); } catch (e) { getRes = {}; }
            var getStatus = getRes.status || 0;
            var getHtml = getRes.body || "";
            _vimeos_log("GET intento " + attempt + " status=" + getStatus + " len=" + getHtml.length);

            if (!getHtml) continue;
            lastHtml = getHtml;

            // Algunos flujos ya entregan el grant en el GET
            var direct = _vimeos_parseGrant(getHtml);
            if (direct.url && direct.credential) {
                grant = direct;
                break;
            }

            // 2) Parsear el formulario de reto (solo inputs hidden, en orden)
            var form = _vimeos_parseForm(getHtml);
            if (!form || !form.fields.length) {
                _vimeos_log("Sin formulario de reto en intento " + attempt + " (posible formato antiguo)");
                break;
            }
            var parts = [];
            var names = [];
            for (var i = 0; i < form.fields.length; i++) {
                parts.push(_vimeos_encodeForm(form.fields[i].name) + "=" + _vimeos_encodeForm(form.fields[i].value));
                names.push(form.fields[i].name);
            }
            var body = parts.join("&");
            var postUrl = form.action ? _vimeos_resolve(embedUrl, form.action) : embedUrl;
            _vimeos_log("Reto: " + names.join(",") + " -> POST " + postUrl + " (" + body.length + " bytes)");

            // 3) POST form-urlencoded. El Content-Type DEBE ser
            //    application/x-www-form-urlencoded (con JSON no entrega xvsPlayback).
            var postHeaders = {
                "User-Agent": UA,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
                "Content-Type": "application/x-www-form-urlencoded",
                "Origin": origin,
                "Referer": embedUrl
            };
            var postRaw = nitro.fetchFull(postUrl, "POST", body, JSON.stringify(postHeaders));
            var postRes = {};
            try { postRes = JSON.parse(postRaw || "{}"); } catch (e3) { postRes = {}; }
            var postStatus = postRes.status || 0;
            var postHtml = postRes.body || "";
            _vimeos_log("POST intento " + attempt + " status=" + postStatus + " len=" + postHtml.length);
            _vimeos_log("POST has XVS=" + (postHtml.indexOf("XVSPlayback") >= 0) + " has m3u8=" + (postHtml.indexOf(".m3u8") >= 0) + " has create=" + (postHtml.indexOf("create") >= 0));
            _vimeos_log("POST snippet=" + postHtml.substring(0, 400).replace(/\\s+/g, " "));
            _vimeos_log("POST title=" + (postHtml.match(/<title[^>]*>([^<]*)<\/title>/i) || ["","?"])[1]);
            if (!postHtml) continue;

            lastHtml = postHtml;
            var parsed = _vimeos_parseGrant(postHtml);
            if (parsed.url && parsed.credential) {
                grant = parsed;
                if (postRes.headers && postRes.headers["content-type"]) {
                    _vimeos_log("Content-Type respuesta: " + postRes.headers["content-type"]);
                }
                break;
            }
            _vimeos_log("POST sin grant valido (intento " + attempt + ")");
        }

        if (grant.url && grant.credential) {
            _vimeos_log("Grant OK url=" + grant.url + " cred=" + grant.credential.substring(0, 8) + "...");
            var playHeaders = {
                "User-Agent": UA,
                "Referer": pageOrigin + "/",
                "Origin": pageOrigin,
                "X-XVS-Playback": grant.credential
            };
            var result = { url: grant.url, headers: playHeaders };
            try { nitro.onResult(JSON.stringify(result)); } catch (e4) {}
            return result;
        }

        // 4) Fallbacks para formatos antiguos / paginas sin reto:
        //    m3u8 directo en HTML, player JWPlayer o script empaquetado.
        _vimeos_log("Sin grant; probando fallbacks (m3u8 directo / packer)");
        var unpacked = "";
        try { unpacked = _vimeos_unpackPacker(lastHtml); } catch (e5) { unpacked = ""; }
        var fbUrl = _vimeos_findM3u8(lastHtml);
        if (!fbUrl) fbUrl = _vimeos_findM3u8(unpacked);

        if (fbUrl) {
            _vimeos_log("Fallback m3u8: " + fbUrl);
            var fbHeaders = {
                "User-Agent": UA,
                "Referer": pageOrigin + "/",
                "Origin": pageOrigin
            };
            if (grant.credential) fbHeaders["X-XVS-Playback"] = grant.credential;
            var fbResult = { url: fbUrl, headers: fbHeaders };
            try { nitro.onResult(JSON.stringify(fbResult)); } catch (e6) {}
            return fbResult;
        }

        // 5) Ultimo recurso: WebView (trafico real)
        _vimeos_log("Sin URL reproducible; cayendo a WebView");
        return _vimeos_webviewFallback(embedUrl, origin, UA, grant.credential);
    } catch (err) {
        _vimeos_log("Error: " + (err && err.message ? err.message : String(err)));
        return _vimeos_webviewFallback(embedUrl, origin, UA, grant.credential);
    }
}
