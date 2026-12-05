/**
 * [NITRO DRIVER] 104game.click
 *
 * Flujo del sitio:
 *   104game.click/player/<categoria>/<id>
 *     -> iframe  //gtazero.click/hlsspanich.php?stream=H<id>
 *        -> const streamUrls = ["...index.m3u8?st=<token>&e=<exp>", ...]
 *
 * El token (st) y la expiración (e) se generan frescos en cada carga,
 * por eso hay que pedir las dos páginas en cada extracción (sin cachear).
 */
async function extract(url) {
    nitro.log("🔍 [104game] Iniciando extracción...");

    // 1) HTML del wrapper
    const html = nitro.fetch(url);
    if (!html) {
        nitro.log("❌ [104game] No se obtuvo el HTML del wrapper");
        return null;
    }

    // 2) Extraer el iframe (acepta //protocol-relative, http y https)
    const iframeMatch = html.match(/<iframe[^>]+src=["']([^"']+)["']/i);
    if (!iframeMatch) {
        nitro.log("❌ [104game] No se encontró el iframe del reproductor");
        return null;
    }

    let iframeUrl = iframeMatch[1].trim()
        .replace(/^\/\//, "https://")
        .replace(/&amp;/g, "&");

    nitro.log("🔗 [104game] Iframe: " + iframeUrl);

    // 3) HTML del reproductor con fetchFull (captura cookies si las hay)
    const respJson = nitro.fetchFull(iframeUrl, "GET", null, JSON.stringify({
        "Referer": url,
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }));

    let resp = null;
    try { resp = JSON.parse(respJson); } catch (e) {}
    const body = (resp && resp.body) ? resp.body : "";
    if (!body) {
        nitro.log("❌ [104game] Respuesta vacía del iframe");
        return null;
    }

    // 4) Tomar TODAS las URLs del array streamUrls (fallback: cualquier m3u8)
    let urls = [];

    const arrMatch = body.match(/const\s+streamUrls\s*=\s*\[([\s\S]*?)\]/i);
    if (arrMatch) {
        const re = /["']([^"']+\.m3u8[^"']*)["']/gi;
        let m;
        while ((m = re.exec(arrMatch[1])) !== null) {
            urls.push(m[1]);
        }
    }

    if (urls.length === 0) {
        const generic = body.match(/["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/i);
        if (generic) urls.push(generic[1]);
    }

    if (urls.length === 0) {
        nitro.log("⚠️ [104game] No se encontró ningún m3u8 (¿cambió el reproductor?)");
        return null;
    }

    // 5) Normalizar escapes JS: \u0026 => &, \/ => /
    const clean = function (s) {
        return s
            .replace(/\\u0026/gi, "&")
            .replace(/\\\//g, "/")
            .replace(/&amp;/g, "&");
    };

    const finalUrl = clean(urls[0]);
    nitro.log("🎯 [104game] m3u8 -> " + finalUrl);

    // 6) Cookies del iframe, si el servidor las llegara a pedir
    let cookies = "";
    if (resp.headers) {
        cookies = resp.headers["Set-Cookie"] || resp.headers["set-cookie"] || "";
    }

    const headers = {
        "Referer": "https://gtazero.click/",
        "Origin": "https://gtazero.click",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    };
    if (cookies) headers["Cookie"] = cookies;

    return { url: finalUrl, headers: headers };
}
