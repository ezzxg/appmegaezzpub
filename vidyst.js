async function extract(url) {
    return new Promise((resolve, reject) => {
        try {
            nitro.log("Iniciando extracción de vidy.st...");

            // 1. Obtener el HTML de la página de embed
            const html = nitro.fetch(url);
            if (!html) {
                nitro.log("No se pudo obtener el HTML de vidy.st");
                return resolve(null);
            }

            // 2. Intentar extraer la URL del video (m3u8 o mp4) usando Regex
            // Patrones comunes en páginas de embed
            let videoUrl = null;

            // Patrones para URLs m3u8
            const m3u8Match = html.match(/["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/);
            if (m3u8Match) {
                videoUrl = m3u8Match[1];
                nitro.log("URL m3u8 encontrada en vidy.st");
            }

            // Patrones para URLs mp4 directas
            const mp4Match = html.match(/["'](https?:\/\/[^"']+\.(mp4|webm|video)[^"']*)["']/i);
            if (mp4Match && !videoUrl) {
                videoUrl = mp4Match[1];
                nitro.log("URL mp4 directa encontrada en vidy.st");
            }

            // 3. Si no se encontró URL directa, buscar en scripts incrustados
            if (!videoUrl) {
                // Buscar en variables JavaScript incrustadas
                const scriptMatch = html.match(/["'](https?:\/\/[^"']+\.(m3u8|mp4|ts)[^"']*)["']/i);
                if (scriptMatch) {
                    videoUrl = scriptMatch[1];
                    nitro.log("URL encontrada en script incrustado");
                }
            }

            if (videoUrl) {
                resolve({
                    url: videoUrl,
                    headers: {
                        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                        "Referer": url + "/",
                        "Sec-Fetch-Site": "none",
                        "Sec-GPC": "1"
                    }
                });
            } else {
                nitro.log("No se pudo extraer URL de video de vidy.st. Intentando WebView...");
                // fallback a WebView si no se encuentra la URL
                nitro.webViewExtract(url);
                resolve(null);
            }

        } catch(e) {
            nitro.log("Error en extractor vidy.st: " + e.message + ". Cayendo a WebView...");
            nitro.webViewExtract(url);
            resolve(null);
        }
    });
}