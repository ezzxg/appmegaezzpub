async function extract(url) {
    return new Promise((resolve, reject) => {
        try {
            nitro.log("=== EXTRACTOR vidy.st INICIADO ===");
            nitro.log("URL recibida: " + url);

            // 1. Obtener el HTML de la página de embed
            nitro.log("Paso 1: Descargando HTML...");
            const html = nitro.fetch(url);
            nitro.log("Paso 1 COMPLETO - HTML length: " + (html ? html.length : 0) + " chars");
            if (!html) {
                nitro.log("ERROR: No se pudo obtener HTML");
                return resolve(null);
            }

            nitro.log("Paso 2: Buscando URLs directas en HTML...");
            let videoUrl = null;

            // Patrón amplio para cualquier URL de video
            const directVideoMatch = html.match(/["'](https?:\/\/[^"']+(?:\.m3u8|\.ts|\.mp4|\.webm|video\/\w+) [^"']*)["']/gi);
            if (directVideoMatch && directVideoMatch.length > 0) {
                videoUrl = directVideoMatch[0].replace(/["']/g, '').trim();
                nitro.log("ENCONTRADA URL directa en HTML: " + videoUrl);
            } else {
                nitro.log("No se encontraron URLsdirectas en HTML");
            }

            // 2. Parsear __NEXT_DATA__ que tiene la configuración de la página
            if (!videoUrl) {
                nitro.log("Paso 3: Parseando __NEXT_DATA__...");
                const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
                if (nextDataMatch) {
                    nitro.log("ENCONTRADO __NEXT_DATA__, length: " + nextDataMatch[1].length + " chars");
                    try {
                        const nextData = JSON.parse(nextDataMatch[1]);
                        const pageProps = nextData.props?.pageProps;
                        if (pageProps) {
                            nitro.log("pageProps encontrado, keys: " + Object.keys(pageProps));
                            // La configuración del player viene en Player o WatchPage
                            const playerConfig = pageProps.Player || pageProps.WatchPage || {};
                            nitro.log("Config player keys: " + Object.keys(playerConfig));

                            // Buscar propiedades relacionadas con video/sources
                            if (playerConfig.sources) {
                                const sources = Array.isArray(playerConfig.sources) ? playerConfig.sources : [playerConfig.sources];
                                nitro.log("Found " + sources.length + " sources in playerConfig");
                                for (const source of sources) {
                                    if (source && source.url) {
                                        nitro.log("Source URL: " + source.url.substring(0, 80) + "...");
                                        if (source.url.includes('.m3u8') || source.url.includes('.mp4')) {
                                            videoUrl = source.url;
                                            nitro.log("URL encontrada en sources del player JSON");
                                            break;
                                        }
                                    }
                                }
                            } else {
                                nitro.log("No hay 'sources' en playerConfig");
                            }

                            // Verificar quality/subtitles config que indica API params
                            if (!videoUrl && playerConfig.quality) {
                                nitro.log("Player tiene config de quality: " + playerConfig.quality);
                            }

                            // Buscar videoUrl directo en el pageProps
                            if (!videoUrl && playerConfig.videoUrl) {
                                videoUrl = playerConfig.videoUrl;
                                nitro.log("URL encontrada en player.videoUrl");
                            }

                            // Buscar en otras ubicaciones comunes en NEXT_DATA
                            if (!videoUrl) {
                                nitro.log("Revisando pageProps.WatchPage...");
                                const watchPage = pageProps.WatchPage || {};
                                nitro.log("WatchPage keys: " + Object.keys(watchPage));
                                if (watchPage.sources) {
                                    const sources = Array.isArray(watchPage.sources) ? watchPage.sources : [watchPage.sources];
                                    for (const source of sources) {
                                        if (source && source.url && (source.url.includes('.m3u8') || source.url.includes('.mp4'))) {
                                            videoUrl = source.url;
                                            nitro.log("URL encontrada en WatchPage.sources");
                                            break;
                                        }
                                    }
                                }
                            }
                        } else {
                            nitro.log "No pageProps en __NEXT_DATA__";
                        }
                    } catch (e) {
                        nitro.log("ERROR parsing NEXT_DATA: " + e.message);
                    }
                } else {
                    nitro.log("No se encontró __NEXT_DATA__ en HTML");
                }
            }

            // 3. Si no hay URL en HTML/__NEXT_DATA__, intentar API endpoints comunes
            if (!videoUrl) {
                nitro.log("Paso 4: Probando endpoints API...");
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

                    let apiTried = 0;
                    for (const apiEndpoint of apiEndpoints) {
                        apiTried++;
                        nitro.log("Probando endpoint API " + apiTried + ": " + apiEndpoint);
                        try {
                            const apiResp = await nitro.fetch(apiEndpoint, "GET");
                            nitro.log("Respuesta API (" + apiEndpoint + "): recibido, tipo: " + typeof apiResp + ", length: " + (apiResp ? apiResp.length : 0) + " chars");
                            if (apiResp) {
                                // Intentar extraer m3u8 de la respuesta
                                if (typeof apiResp === 'string') {
                                    // Patrón m3u8
                                    const m3u8InApi = apiResp.match(/["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/g);
                                    nitro.log("Buscando m3u8 en respuesta API... encontrados: " + (m3u8InApi ? m3u8InApi.length : 0));
                                    if (m3u8InApi && m3u8InApi.length > 0) {
                                        videoUrl = m3u8InApi[0];
                                        nitro.log("URL m3u8 encontrada vía API endpoint " + apiEndpoint + ": " + videoUrl.substring(0, 80));
                                        break;
                                    }
                                    // Patrón mp4
                                    const mp4InApi = apiResp.match(/["'](https?:\/\/[^"']+\.(mp4|webm)")/g);
                                    nitro.log("Buscando mp4 en respuesta API... encontrados: " + (mp4InApi ? mp4InApi.length : 0));
                                    if (mp4InApi && mp4InApi.length > 0) {
                                        videoUrl = mp4InApi[0];
                                        nitro.log("URL mp4 encontrada vía API endpoint " + apiEndpoint + ": " + videoUrl.substring(0, 80));
                                        break;
                                    }
                                }
                            }
                        } catch (e) {
                            nitro.log("Error calling " + apiEndpoint + " (intento " + apiTried + "): " + e.message);
                            // Continuar al siguiente endpoint
                        }
                    }
                    nitro.log("Total endpoints API probados: " + apiTried);
                } catch (e) {
                    nitro.log("Error constructing API endpoints: " + e.message);
                }
            }

            // 5. Devolver URL si se encontró
            if (videoUrl) {
                nitro.log("=== URL DE VIDEO ENCONTRADA: " + videoUrl + " ===");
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
                // 6. Fallback gracefully a Webview - ES LA OPCIÓN REALISTA PARA vidy.st
                nitro.log("=== SIN URL ENCONTRADA - CAYENDO A WEBVIEW ===");
                nitro.log("vidy.st es SPA Next.js - video carga dinámicamente después del render");
                nitro.log("Invocando nitro.webViewExtract()...");
                try {
                    nitro.webViewExtract(url);
                    nitro.log("webViewExtract invocado exitosamente");
                } catch(e) {
                    nitro.log("Error invocando webViewExtract: " + e.message);
                }
                nitro.log("=== extract() RESOLVIENDO NULL (WebView activada) ===");
                resolve(null);
            }

        } catch(e) {
            nitro.log("ERROR CRITICO en extractor vidy.st: " + e.message);
            nitro.log("Pila: " + e.stack);
            try { nitro.webViewExtract(url); } catch(e2) {}
            resolve(null);
        }
    });
}