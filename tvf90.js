/**
 * Nitro Driver para tvf90.com (v74.2.2)
 *
 * Flujo actual:
 *   1.php?stream={canal}  ->  5.php?stream={canal}
 *   5.php usa Clappr + CDNPEER:
 *     cdnpeer.clappr(Clappr, {"src":"https://N.ftlly.com:443/<canal>/mono.m3u8?token=...", ...})
 *
 * Antes se buscaba `playbackURL`; el sitio ya no lo usa. Ahora se busca el
 * campo "src" del config de Clappr (y se mantienen fallbacks viejos).
 * El token del m3u8 va incluido en la URL y atiende a IP, asi que hay que
 * pedir el HTML en cada extraccion (sin cachear).
 */
async function extract(url) {
    nitro.log("🔍 [tvf90] Iniciando extracción para: " + url);

    const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    // 1) Si entra por el wrapper 1.php, ir directo al reproductor 5.php
    let playerUrl = url;
    if (url.includes("/1.php")) {
        playerUrl = url.replace("/1.php", "/5.php");
        nitro.log("🔗 [tvf90] Wrapper detectado, redirigiendo a: " + playerUrl);
    }

    // Host del sitio para Referer/Origin
    let siteHost = "tvf90.com";
    const h = url.match(/https?:\/\/([^\/]+)/);
    if (h) siteHost = h[1];

    // 5.php exige Referer del wrapper (anti-hotlink)
    let refererUrl = "https://" + siteHost + "/";
    if (url.includes("/1.php")) refererUrl = url;

    // 2) HTML del reproductor
    const pageJson = nitro.fetchFull(playerUrl, "GET", null, JSON.stringify({
        "User-Agent": UA,
        "Referer": refererUrl,
        "Origin": "https://" + siteHost,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    }));

    let html = "";
    try { html = JSON.parse(pageJson || "{}").body || ""; } catch (e) {}
    if (!html) {
        nitro.log("❌ [tvf90] No se obtuvo el HTML");
        return null;
    }

    // 3) Buscar la m3u8. Orden: Clappr "src" -> playbackURL viejo -> generico
    let m3u8Url = "";

    const clappr = html.match(/"src"\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i)
                || html.match(/src\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
    if (clappr && clappr[1]) m3u8Url = clappr[1];

    if (!m3u8Url) {
        const old = html.match(/(?:var|const|let)\s+playbackURL\s*=\s*["']([^"']+)["']/i);
        if (old && old[1]) m3u8Url = old[1];
    }

    if (!m3u8Url) {
        const generic = html.match(/["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/i);
        if (generic && generic[1]) m3u8Url = generic[1];
    }

    if (!m3u8Url) {
        nitro.log("⚠️ [tvf90] No se encontró m3u8 en el HTML");
        return null;
    }

    // 4) Normalizar escapes
    m3u8Url = m3u8Url
        .replace(/\\\\u0026/gi, "&")
        .replace(/\\u0026/gi, "&")
        .replace(/\\\//g, "/")
        .replace(/&amp;/g, "&");

    if (!m3u8Url.startsWith("http")) {
        nitro.log("⚠️ [tvf90] URL inválida: " + m3u8Url);
        return null;
    }

    const result = {
        url: m3u8Url,
        headers: {
            "User-Agent": UA,
            "Referer": "https://" + siteHost + "/",
            "Origin": "https://" + siteHost
        }
    };

    nitro.log("✅ [tvf90] Extracción exitosa: " + m3u8Url);
    return result;
}
