async function extract(url) {
    return new Promise((resolve, reject) => {
        try {
            nitro.log("Iniciando extracción de vidy.st (arquitectura SPA)...");

            // 1. Obtener el HTML de la página de embed
            const html = nitro.fetch(url);
            if (!html) {
                nitro.log("No se pudo obtener el HTML de vidy.st");
                return resolve(null);
            }

            let videoUrl = null;

            // 2. Buscar en el HTML si vidy.st incluye la URL directamente (algunos pages sí)
            // Patrón amplio para cualquier URL de video
            const directVideoMatch = html.match(/["'](https?:\/\/[^"']+(?:\.m3u8|\.ts|\.mp4|\.webm|video\/\w+) [^"']*)["']/gi);
            if (directVideoMatch && directVideoMatch.length > 0) {
                videoUrl = directVideoMatch[0].replace(/["']/g, '').trim();
                nitro.log("URL de video encontrada directamente en HTML");
            }

            // 3. Parsear __NEXT_DATA__ que tiene la configuración de la página
            if (!videoUrl) {
                const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
                if (nextDataMatch) {
                    try {
                        const nextData = JSON.parse(nextDataMatch[1]);
                        const pageProps = nextData.props?.pageProps;
                        if (pageProps) {
                            // La configuración del player viene en Player o WatchPage
                            const playerConfig = pageProps.Player || pageProps.WatchPage || {};
                            nitro.log("Config player NEXT.js obtenida, keys:", Object.keys(playerConfig));

                            // Buscar propiedades relacionadas con video/sources
                            if (playerConfig.sources) {
                                // Si vidy.st incluye sources directamente en el JSON
                                const sources = Array.isArray(playerConfig.sources) ? playerConfig.sources : [playerConfig.sources];
                                for (const source of sources) {
                                    if (source.url && (source.url.includes('.m3u8') || source.url.includes('.mp4'))) {
                                        videoUrl = source.url;
                                        nitro.log("URL encontrada en sources del player JSON");
                                        break;
                                    }
                                }
                            }

                            // Verificar quality/subtitles config que indica API params
                            if (!videoUrl && playerConfig.quality) {
                                nitro.log("Player tiene config de quality:", playerConfig.quality);
                                // Podría necesitar API call con quality param
                            }

                            // Buscar videoUrl directo en el pageProps
                            if (!videoUrl && playerConfig.videoUrl) {
                                videoUrl = playerConfig.videoUrl;
                                nitro.log("URL encontrada en player.videoUrl");
                            }
                        }
                    } catch (e) {
                        nitro.log("Error parsing NEXT_DATA: " + e.message);
                    }
                }
            }

            // 4. Si no hay URL en HTML/__NEXT_DATA__, intentar API endpoints comunes
            // de vidy.st para obtener sources dinámicamente
            if (!videoUrl) {
                try {
                    const apiUrl = new URL(url);
                    const base = apiUrl.origin;
                    // Endpoints probados comúnmente en embeds similares
                    const apiEndpoints = [
                        base + "/api/player/sources",
                        base + "/api/get-sources",
                        base + "/api/video/servers",
                        base + "/api/embed/sources",
                        base + "/api/default/sources"
                    ];

                    for (const apiEndpoint of apiEndpoints) {
                        try {
                            nitro.log("Probando endpoint API: " + apiEndpoint);
                            const apiResp = await nitro.fetch(apiEndpoint, "GET");
                            if (apiResp) {
                                nitro.log("Respuesta API (" + apiEndpoint + "): " + typeof apiResp + " length=" + (apiResp.length || 0));
                                // Intentar extraer m3u8 de la respuesta
                                if (typeof apiResp === 'string') {
                                    // Patrón m3u8
                                    const m3u8InApi = apiResp.match(/["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/g);
                                    if (m3u8InApi && m3u8InApi.length > 0) {
                                        videoUrl = m3u8InApi[0];
                                        nitro.log("URL m3u8 encontrada vía API endpoint " + apiEndpoint);
                                        break;
                                    }
                                    // Patrón mp4
                                    const mp4InApi = apiResp.match(/["'](https?:\/\/[^"']+\.(mp4|webm)["']/g);
                                    if (mp4InApi && mp4InApi.length > 0) {
                                        videoUrl = mp4InApi[0];
                                        nitro.log("URL mp4 encontrada vía API endpoint " + apiEndpoint);
                                        break;
                                    }
                                }
                            }
                        } catch (e) {
                            nitro.log("Error calling " + apiEndpoint + ": " + e.message);
                            // Continuar al siguiente endpoint
                        }
                    }
                } catch (e) {
                    nitro.log("Error constructing API endpoints: " + e.message);
                }
            }

            // 5. Devolver URL si se encontró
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
                // 6. Fallback gracefully a WebView - ES LA OPCIÓN REALISTA
                // vidy.st es una SPA Next.js que carga video vía JS después del render
                // Si no se puede extraer la URL del HTML inicial, la única opción es WebView
                nitro.log("No se extrajo URL de video de vidy.st por arquitectura SPA. Usando WebView...");
                nitro.webViewExtract(url);
                resolve(null);
            }

        } catch(e) {
            nitro.log("Error en extractor vidy.st: " + e.message + ". Cayendo a WebView...");
            try { nitro.webViewExtract(url); } catch(e2) {}
            resolve(null);
        }
    });
}