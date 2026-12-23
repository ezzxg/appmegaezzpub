/**
 * Nitro Driver: lamovie.org (player dinámico, embeds vimeos/voe/goodstream)
 *
 * La página es una SPA React que carga los embeds vía API interna.
 * No hay URL de embed en el HTML estático, así que se usa WebView fallback:
 * se carga la página y el interceptor universal de .m3u8 captura el stream
 * real cuando el player lo solicita.
 */

function _lamovie_log(msg) {
    try { nitro.log("[lamovie] " + msg); } catch (e) {}
}

async function extract(url) {
    _lamovie_log("Iniciando: " + url);
    var embedUrl = String(url || "").trim();
    if (!/^https?:\/\//i.test(embedUrl)) {
        embedUrl = "https://" + embedUrl.replace(/^\/+/, "");
    }
    var originM = embedUrl.match(/^(https?:\/\/[^\/]+)/i);
    var origin = originM ? originM[1] : "https://lamovie.org";
    var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    var headers = {
        "User-Agent": UA,
        "Referer": origin + "/",
        "Origin": origin
    };

    try {
        nitro.onResult(JSON.stringify({ url: null, headers: headers }));
    } catch (e) {}
    try {
        nitro.webViewExtract(embedUrl);
    } catch (e2) {
        _lamovie_log("Error webViewExtract: " + (e2 && e2.message ? e2.message : String(e2)));
    }
    return { type: "webview_mode" };
}