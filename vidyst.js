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

            // 2. Buscar URL de video en el HTML (algunos embeds la incluyen directamente)
            let videoUrl = null;

            // Patrones para URLs m3u8 (el patrón más común para streams HLS)
            const m3u8Patterns = [
                /["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/g,
                /["'](https?:\/\/[^"']+\.ts[^"']*)["']/g
            ];

            for (const pattern of m3u8Patterns) {
                const match = html.match(pattern);
                if (match && match.length > 0) {
                    videoUrl = match[0].replace(/["']/g, '');
                    nitro.log("URL m3u8 encontrada en vidy.st HTML");
                    break;
                }
            }

            // Patrones para URLs mp4/mp4 directas
            if (!videoUrl) {
                const mp4Match = html.match(/["'](https?:\/\/[^"']+\.(mp4|webm|avi|mov)[^"']*)["']/i);
                if (mp4Match) {
                    videoUrl = mp4Match[1];
                    nitro.log("URL mp4 directa encontrada en vidy.st HTML");
                }
            }

            // 3. Intentar extraer del JSON embbedado (__NEXT_DATA__ o similar)
            if (!videoUrl) {
                const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
                if (nextDataMatch) {
                    try {
                        const nextData = JSON.parse(nextDataMatch[1]);
                        const pageProps = nextData.props?.pageProps;
                        if (pageProps) {
                            // Buscar en la configuración del player o sources
                            const playerInfo = pageProps?.WatchPage || pageProps?.Player || {};
                            nitro.log("Datos NEXT.js analizados, player config found:", typeof playerInfo);
                        }
                        // También revisar messages o configuraciones adicionales
                        nitro.log("JSON NEXT.Data extraído, buscando fuentes de video...");
                    } catch (e) {
                        nitro.log("Error parsing NEXT_DATA: " + e.message);
                    }
                }
            }

            // 4. Si aún no se encontró, intentar obtener servidores vía API
            if (!videoUrl) {
                try {
                    // Intentar API de vidy.st para obtener fuentes de video
                    const apiUrl = new URL(url);
                    const base = apiUrl.origin;
                    // Probar endpoints comunes de embed API
                    const apiEndpoints = [
                        base + "/api/player/sources",
                        base + "/api/video/sources",
                        base + "/api/get-sources",
                        base + "/get-source",
                        base + "/api/embed/info"
                    ];

                    for (const apiEndpoint of apiEndpoints) {
                        try {
                            const apiResp = await nitro.fetch(apiEndpoint, "GET");
                            nitro.log("API response from " + apiEndpoint + ": " + (apiResp ? "have data" : "empty"));
                            // Si la API responde con datos, intentar extraer URL
                            if (apiResp && apiResp.includes && apiResp.includes('m3u8')) {
                                // Extraer m3u8 de la respuesta de la API
                                const m3u8Match = apiResp.match(/["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/);
                                if (m3u8Match) {
                                    videoUrl = m3u8Match[1];
                                    nitro.log("URL m3u8 encontrada vía API");
                                    break;
                                }
                            }
                        } catch (e) {
                            // Continuar al siguiente endpoint
                        }
                    }
                } catch (e) {
                    nitro.log("Error calling vidy.st API: " + e.message);
                }
            }

            // 5. Si se encontró URL, devolverla con headers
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
                // 6. Si no se encontró URL en HTML/API, fallar graceful a WebView
                nitro.log("No se extrajo URL de video de vidy.st. Usando WebView...");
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