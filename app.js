// ============================================================
// app.js - Mesures visuelles - VERSION CORRIGÉE
// Créatrice : EL FADILI Amal
// ============================================================


// Variables globales
let viewer = null;
let webGLSupported = true;
let webGLError = null;

// ============================================================
// DÉTECTION WEBGL
// ============================================================

function checkWebGLSupport() {
    try {
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
        
        if (!gl) {
            webGLSupported = false;
            webGLError = 'WebGL non disponible';
            return false;
        }
        
        // Vérifier si WebGL fonctionne vraiment
        const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
        if (debugInfo) {
            const renderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
            console.log('🖥️ GPU détecté:', renderer);
        }
        
        webGLSupported = true;
        return true;
    } catch (e) {
        webGLSupported = false;
        webGLError = e.message;
        return false;
    }
}

function showWebGLError(container) {
    if (!container) return;
    
    container.innerHTML = `
        <div class="webgl-error-container">
            <div class="webgl-error-icon">⚠️</div>
            <h3>WebGL non disponible</h3>
            <p>Votre navigateur ne supporte pas WebGL, nécessaire pour afficher les panoramas 360°.</p>
            
            <div class="webgl-solutions">
                <h4>Solutions possibles :</h4>
                <ol>
                    <li>
                        <strong>Activer l'accélération matérielle :</strong>
                        <ul>
                            <li>Chrome : Paramètres → Système → "Utiliser l'accélération matérielle"</li>
                            <li>Firefox : about:config → layers.acceleration.force-enabled = true</li>
                            <li>Edge : Paramètres → Système → "Utiliser l'accélération matérielle"</li>
                        </ul>
                    </li>
                    <li>
                        <strong>Mettre à jour les pilotes graphiques</strong>
                        <ul>
                            <li>Windows : Gestionnaire de périphériques → Cartes graphiques → Mettre à jour</li>
                        </ul>
                    </li>
                    <li>
                        <strong>Essayer un autre navigateur</strong> (Chrome, Firefox, Edge récent)
                    </li>
                    <li>
                        <strong>Vérifier WebGL :</strong> 
                        <a href="https://get.webgl.org/" target="_blank">get.webgl.org</a>
                    </li>
                </ol>
            </div>
            
            <div class="webgl-fallback-section">
                <button id="btn-show-image-2d" class="webgl-fallback-btn">
                    📷 Voir l'image en 2D (sans rotation)
                </button>
            </div>
        </div>
    `;
    
    // Ajouter le bouton de fallback
    document.getElementById('btn-show-image-2d')?.addEventListener('click', () => {
        showImage2DFallback();
    });
}

function showImage2DFallback() {
    const pano = panoramasData[currentPanoIndex];
    if (!pano) return;

    const filename = pano.filename;
    const imageUrl = resolveImageUrl(filename);

    if (!imageUrl) {
        alert('Image non trouvée: ' + filename);
        return;
    }

    const container = document.getElementById('panorama');
    container.innerHTML = `
        <div class="image-2d-viewer">
            <div class="image-2d-header">
                <span>📷 Mode 2D (WebGL indisponible)</span>
                <span class="image-2d-filename">${filename}</span>
            </div>
            <div class="image-2d-container">
                <img src="${imageUrl}" alt="${filename}" class="image-2d" />
            </div>
            <div class="image-2d-controls">
                <button onclick="previousPanorama()">⬅️ Précédent</button>
                <span>Image ${currentPanoIndex + 1} / ${panoramasData.length}</span>
                <button onclick="nextPanorama()">Suivant ➡️</button>
            </div>
        </div>
    `;
}
let minimap = null;
let fullscreenMap = null;

// ── Format plat : un tableau de panoramas, plus de notion de "station" ──
let panoramasData = [];      // Array<{ filename, lat, lon, x, y, z, heading, hotspots, ... }>
let currentPanoIndex = 0;    // Index du panorama courant dans panoramasData
let imageUrls = {};
let panoramaMarkers = [];

// Compatibilité ascendante — certaines fonctions (cartes 3D, mesures) référencent encore
// ces variables. On les maintient synchronisées à chaque chargement de panorama.
let stationsData = [];       // tableau singleton [{id, lat, lon, panoramas:[filename], ...}]
let allPanoramaData = {};    // {stationId: [panoramaObj, ...]}
let currentStationIndex = 0;
let currentPanoramaIndex = 0;

// Variables pour le système de mesure
let pointCloudData = [];
let spatialIndex = null;
let measureMode = null;
let measurePoints = [];
let distanceType = 'ortho';
let measuredPointsList = [];

// Hotspots et lignes de mesure sur le panorama
let measureHotspots = [];
let measureLines = [];
let hotspotIdCounter = 0;

// Position de la station courante
let currentStationPosition = {
    x: 0,
    y: 0,
    z: 0,
    heading: 0
};

// Variable pour stocker la couche de base actuelle de la minimap
let minimapBaseLayer = null;

// Variables pour le cône de vision (field of view)
let viewCone = null;
let viewConeFullscreen = null;
let currentPanoramaMarker = null;
let currentPanoramaMarkerFullscreen = null;

// ============================================================
// FONCTION POUR CRÉER DES COUCHES DE BASE (NOUVELLE INSTANCE À CHAQUE FOIS)
// ============================================================

function createBaseLayers() {
    return {
        // === SATELLITE ===
        "Satellite (Esri)": L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
            attribution: '© Esri',
            maxZoom: 19
        }),
        "Satellite (Google)": L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
            attribution: '© Google',
            maxZoom: 20
        }),
        "Hybrid (Google)": L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
            attribution: '© Google',
            maxZoom: 20
        }),
        
        // === GÉOPORTAIL IGN (data.geopf.fr) ===
        "🇫🇷 Cadastre": L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=CADASTRALPARCELS.PARCELLAIRE_EXPRESS&STYLE=PCI%20vecteur&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', {
            attribution: '© IGN Géoportail',
            maxNativeZoom: 19,
            maxZoom: 22
        }),
        "🇫🇷 Cadastre + Satellite": L.layerGroup([
            L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', {
                attribution: '© IGN Géoportail',
                maxNativeZoom: 19,
                maxZoom: 22
            }),
            L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=CADASTRALPARCELS.PARCELLAIRE_EXPRESS&STYLE=PCI%20vecteur&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', {
                attribution: '© IGN Géoportail',
                maxNativeZoom: 19,
                maxZoom: 22
            })
        ]),
        "🇫🇷 Ortho IGN": L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', {
            attribution: '© IGN Géoportail',
            maxNativeZoom: 19,
            maxZoom: 22
        }),
        "🇫🇷 Plan IGN": L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', {
            attribution: '© IGN Géoportail',
            maxNativeZoom: 19,
            maxZoom: 22
        }),
        
        // === AUTRES ===
        "OpenStreetMap": L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '© OpenStreetMap',
            maxZoom: 19
        }),
        "Plan (CartoDB)": L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
            attribution: '© CartoDB',
            maxZoom: 19
        }),
        "Terrain": L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
            attribution: '© OpenTopoMap',
            maxZoom: 17
        })
    };
}

// Créer une seule couche de base
function createBaseLayer(type = 'satellite') {
    switch(type) {
        case 'satellite':
            return L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
                attribution: '© Esri',
                maxZoom: 19
            });
        case 'osm':
            return L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '© OpenStreetMap',
                maxZoom: 19
            });
        default:
            return L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
                attribution: '© Esri',
                maxZoom: 19
            });
    }
}

// ============================================================
// INITIALISATION
// ============================================================

function initializeApp(data, urls) {
    // ── Initialisation depuis le format plat { panoramas: [...] } ──
    panoramasData = data.panoramas || [];
    imageUrls     = urls;

    // Construire les structures de compatibilité (pour cartes 3D, mesures, etc.)
    _rebuildCompatStructures();

    console.log('🚀 Initialisation de l\'application');
    console.log(`📊 Panoramas : ${panoramasData.length}`);

    // Vérifier le support WebGL au démarrage
    const webGLOk = checkWebGLSupport();
    if (!webGLOk) {
        console.warn('⚠️ WebGL non supporté sur ce navigateur');
        showWebGLWarningBanner();
    } else {
        console.log('✅ WebGL supporté');
    }

    initMinimap();
    initPanoramasList();
    initSearchSystem();

    // Construire l'index plat (flatPanoList) pour la navigation séquentielle
    buildFlatPanoList();

    // L'index plat EST panoramasData lui-même — initialiser currentPanoIndex
    currentPanoIndex = 0;

    if (panoramasData.length > 0) {
        loadPanoramaByIndex(0);
    }

    initMeasureSystem();
    initEvents();
}

/**
 * Reconstruit les variables de compatibilité ascendante
 * (stationsData, allPanoramaData, currentStationIndex, currentPanoramaIndex)
 * à partir de panoramasData plat.
 *
 * Chaque panorama devient une "station" virtuelle d'un seul élément.
 * Cela évite de modifier les fonctions de mesure et cartes 3D qui
 * lisent encore ces variables.
 */
function _rebuildCompatStructures() {
    // Une seule station fictive regroupant tous les panoramas
    // (les fonctions 3D ont juste besoin de lat/lon/x/y/z du pano courant)
    stationsData = panoramasData.length > 0 ? [{
        id:        '__all__',
        name:      'Panoramas',
        lat:       panoramasData[0].lat,
        lon:       panoramasData[0].lon,
        x:         panoramasData[0].x,
        y:         panoramasData[0].y,
        z:         panoramasData[0].z,
        heading:   panoramasData[0].heading,
        panoramas: panoramasData.map(p => p.filename),
        count:     panoramasData.length
    }] : [];

    allPanoramaData = panoramasData.length > 0
        ? { '__all__': panoramasData }
        : {};

    currentStationIndex  = 0;
    currentPanoramaIndex = currentPanoIndex;
}

// Afficher une bannière d'avertissement WebGL
function showWebGLWarningBanner() {
    const banner = document.createElement('div');
    banner.id = 'webgl-warning-banner';
    banner.className = 'webgl-warning-banner';
    banner.innerHTML = `
        <span class="webgl-warning-icon">⚠️</span>
        <span class="webgl-warning-text">
            <strong>WebGL non détecté</strong> - Les panoramas 360° ne fonctionneront pas correctement. 
            <a href="https://get.webgl.org/" target="_blank">Vérifier WebGL</a>
        </span>
        <button class="webgl-warning-close" onclick="this.parentElement.remove()">✕</button>
    `;
    
    const mainApp = document.getElementById('main-app');
    if (mainApp) {
        mainApp.insertBefore(banner, mainApp.firstChild);
    }
}

// ============================================================
// CARTE MINIMAP - CORRIGÉE
// ============================================================

// ============================================================
// RAYON DES MARQUEURS ADAPTATIF AU ZOOM
// ============================================================

/**
 * Calcule le rayon (px) d'un marqueur de panorama en fonction du zoom Leaflet.
 * Plus le zoom est faible (vue éloignée), plus les points sont petits,
 * évitant ainsi la surcharge visuelle lors du dézoom.
 *
 *   Zoom ≥ 19 → rayon 5 px   (vue très proche, tous les points visibles)
 *   Zoom 17   → rayon 3 px
 *   Zoom ≤ 14 → rayon 1 px   (vue éloignée, points discrets)
 *
 * @param {number} zoom — niveau de zoom Leaflet courant
 * @returns {number}
 */
function panoMarkerRadius(zoom) {
    if (zoom >= 19) return 5;
    if (zoom >= 18) return 4;
    if (zoom >= 17) return 3;
    if (zoom >= 15) return 2;
    return 1;
}

/**
 * Calcule le rayon (px) d'un marqueur de station en fonction du zoom.
 *
 * @param {number} zoom
 * @returns {number}
 */
function stationMarkerRadius(zoom) {
    if (zoom >= 19) return 10;
    if (zoom >= 18) return 7;
    if (zoom >= 17) return 5;
    if (zoom >= 15) return 3;
    return 2;
}

/**
 * Met à jour le rayon de tous les marqueurs selon le zoom courant d'une carte.
 *
 * @param {L.Map} map
 */
function updateMarkersForZoom(map) {
    const zoom = map.getZoom();
    const pr = panoMarkerRadius(zoom);

    panoramaMarkers.forEach(m => {
        try { m.setRadius(pr); } catch(e) {}
    });
}

// ============================================================
// CARTE MINIMAP
// ============================================================

function initMinimap() {
    if (panoramasData.length === 0) return;

    // Calculer le centre à partir des panoramas valides
    const validPanos = panoramasData.filter(p => !isNaN(p.lat) && !isNaN(p.lon));
    if (validPanos.length === 0) return;

    const avgLat = validPanos.reduce((sum, p) => sum + p.lat, 0) / validPanos.length;
    const avgLon = validPanos.reduce((sum, p) => sum + p.lon, 0) / validPanos.length;

    minimapBaseLayer = createBaseLayer('satellite');

    minimap = L.map('minimap', {
        center: [avgLat, avgLon],
        zoom: 18,
        layers: [minimapBaseLayer],
        zoomControl: true,
        attributionControl: true
    });

    const baseLayers = createBaseLayers();
    L.control.layers(baseLayers, null, { position: 'topright' }).addTo(minimap);

    const panoramasLayer = L.layerGroup();
    const allPoints = [];
    const initZoom = minimap.getZoom();

    // ---- Marqueurs de panoramas (un point vert par panorama) ----
    panoramasData.forEach((pano, panoIndex) => {
        if (isNaN(pano.lat) || isNaN(pano.lon)) return;
        allPoints.push([pano.lat, pano.lon]);

        const marker = L.circleMarker([pano.lat, pano.lon], {
            radius:      panoMarkerRadius(initZoom),
            fillColor:   '#00ff00',
            color:       '#006600',
            weight:      1,
            fillOpacity: 0.7
        });

        marker.bindTooltip(pano.filename, { permanent: false, direction: 'top' });
        marker.panoIndex = panoIndex;
        marker.panoData  = pano;

        marker.on('click', () => {
            loadPanoramaByIndex(panoIndex);
        });

        marker.addTo(panoramasLayer);
        panoramaMarkers.push(marker);
    });

    panoramasLayer.addTo(minimap);

    const overlays = {
        "📷 Points de prise de vue": panoramasLayer
    };
    L.control.layers(null, overlays, { position: 'bottomright', collapsed: false }).addTo(minimap);

    if (allPoints.length > 0) {
        minimap.fitBounds(L.latLngBounds(allPoints), { padding: [20, 20] });
    }

    minimap.on('zoomend', () => updateMarkersForZoom(minimap));

    setTimeout(() => {
        if (minimap) minimap.invalidateSize();
    }, 500);
}

/**
 * Ancienne fonction de trajectoire — désactivée intentionnellement.
 * Les lignes de trajectoire surchargeaient visuellement la carte.
 * Conservée en commentaire pour référence future.
 *
 * function addTrajectoryLine(map) { ... }
 */
function addTrajectoryLine(map) {
    // Trajectoire désactivée — amélioration lisibilité carte (point 5)
}

// ============================================================
// CÔNE DE VISION (FIELD OF VIEW) - Style ReCap
// ============================================================

function createViewCone(map, lat, lon, heading, isFullscreen = false) {
    // Supprimer l'ancien cône
    if (isFullscreen) {
        if (viewConeFullscreen) {
            try { map.removeLayer(viewConeFullscreen); } catch(e) {}
        }
        if (currentPanoramaMarkerFullscreen) {
            try { map.removeLayer(currentPanoramaMarkerFullscreen); } catch(e) {}
        }
    } else {
        if (viewCone) {
            try { map.removeLayer(viewCone); } catch(e) {}
        }
        if (currentPanoramaMarker) {
            try { map.removeLayer(currentPanoramaMarker); } catch(e) {}
        }
    }
    
    // Paramètres du cône
    const coneLength = 0.00015; // Longueur du cône en degrés (~15m)
    const coneAngle = 45; // Angle du champ de vision en degrés (90° total)
    
    // Calculer l'angle total : heading de la caméra + yaw de la vue
    let yaw = 0;
    try {
        if (viewer && typeof viewer.getYaw === 'function') {
            yaw = viewer.getYaw();
        }
    } catch(e) {
        console.warn('Impossible de récupérer le yaw:', e);
    }
    
    // L'angle total de direction de la vue
    // heading = orientation de la caméra (nord = 0)
    // yaw = rotation dans le panorama (0 = direction initiale)
    const totalAngle = (heading || 0) + yaw;
    
    // Convertir en radians (90 - angle car les coordonnées géographiques)
    const centerRad = (90 - totalAngle) * Math.PI / 180;
    const leftRad = (90 - totalAngle + coneAngle) * Math.PI / 180;
    const rightRad = (90 - totalAngle - coneAngle) * Math.PI / 180;
    
    // Points du cône (triangle)
    const centerPoint = [lat, lon];
    const leftPoint = [
        lat + coneLength * Math.sin(leftRad),
        lon + coneLength * Math.cos(leftRad) / Math.cos(lat * Math.PI / 180) // Correction longitude
    ];
    const rightPoint = [
        lat + coneLength * Math.sin(rightRad),
        lon + coneLength * Math.cos(rightRad) / Math.cos(lat * Math.PI / 180) // Correction longitude
    ];
    
    // Créer le polygone du cône
    const conePolygon = L.polygon([centerPoint, leftPoint, rightPoint], {
        color: '#0066ff',
        fillColor: '#0088ff',
        fillOpacity: 0.4,
        weight: 2,
        opacity: 0.8
    }).addTo(map);
    
    // Créer le marqueur central (point de vue actuel)
    const centerMarker = L.circleMarker([lat, lon], {
        radius: 8,
        fillColor: '#0066ff',
        color: '#ffffff',
        weight: 3,
        fillOpacity: 1
    }).addTo(map);
    
    // Stocker les références
    if (isFullscreen) {
        viewConeFullscreen = conePolygon;
        currentPanoramaMarkerFullscreen = centerMarker;
    } else {
        viewCone = conePolygon;
        currentPanoramaMarker = centerMarker;
    }
    
    return { cone: conePolygon, marker: centerMarker };
}

function updateViewCone() {
    if (!viewer) return;

    // Utiliser directement panoramasData (format plat)
    const panoData = panoramasData[currentPanoIndex];
    if (!panoData) return;

    const lat     = panoData.lat;
    const lon     = panoData.lon;
    const heading = panoData.heading || 0;
    
    // Debug - afficher une fois sur 10
    if (Math.random() < 0.1) {
        try {
            const yaw = viewer.getYaw();
            console.log(`🧭 Cône: heading=${heading.toFixed(1)}°, yaw=${yaw.toFixed(1)}°, total=${(heading + yaw).toFixed(1)}°`);
        } catch(e) {}
    }
    
    // Mettre à jour sur la minimap
    if (minimap) {
        createViewCone(minimap, lat, lon, heading, false);
    }
    
    // Mettre à jour sur la carte plein écran si elle existe
    if (fullscreenMap) {
        createViewCone(fullscreenMap, lat, lon, heading, true);
    }
}

function startViewConeUpdate() {
    // Éviter de créer plusieurs intervalles
    if (window.viewConeInterval) {
        clearInterval(window.viewConeInterval);
    }
    
    // Mettre à jour le cône quand la vue change
    if (viewer) {
        // Supprimer les anciens listeners pour éviter les doublons
        try {
            viewer.off('mousedown');
            viewer.off('mouseup');
            viewer.off('touchstart');
            viewer.off('touchend');
            viewer.off('zoomchange');
        } catch(e) {}
        
        // Ajouter les nouveaux listeners
        viewer.on('mousedown', () => {
            // Démarrer une mise à jour rapide pendant le drag
            if (window.viewConeDragInterval) clearInterval(window.viewConeDragInterval);
            window.viewConeDragInterval = setInterval(updateViewCone, 30);
        });
        
        viewer.on('mouseup', () => {
            // Arrêter la mise à jour rapide
            if (window.viewConeDragInterval) {
                clearInterval(window.viewConeDragInterval);
                window.viewConeDragInterval = null;
            }
            updateViewCone();
        });
        
        viewer.on('touchstart', () => {
            if (window.viewConeDragInterval) clearInterval(window.viewConeDragInterval);
            window.viewConeDragInterval = setInterval(updateViewCone, 30);
        });
        
        viewer.on('touchend', () => {
            if (window.viewConeDragInterval) {
                clearInterval(window.viewConeDragInterval);
                window.viewConeDragInterval = null;
            }
            updateViewCone();
        });
        
        viewer.on('zoomchange', updateViewCone);
    }
    
    // Mise à jour périodique de base (moins fréquente)
    window.viewConeInterval = setInterval(() => {
        if (viewer && minimap) {
            updateViewCone();
        }
    }, 200);
}

// ============================================================
// LISTE DES PANORAMAS (remplace l'ancienne liste des stations)
// ============================================================

function initPanoramasList() {
    const container = document.getElementById('stations-container');
    if (!container) return;

    container.innerHTML = '';

    // Afficher jusqu'à 200 panoramas pour ne pas saturer le DOM
    const displayLimit = 200;
    const displayed = panoramasData.slice(0, displayLimit);

    displayed.forEach((pano, index) => {
        const div = document.createElement('div');
        div.className = 'station-item' + (index === 0 ? ' active' : '');
        div.dataset.panoIndex = index;
        div.innerHTML = `
            <span class="station-id" title="${pano.filename}">${_shortFilename(pano.filename)}</span>
        `;
        div.onclick = () => loadPanoramaByIndex(index);
        container.appendChild(div);
    });

    if (panoramasData.length > displayLimit) {
        const more = document.createElement('div');
        more.style.cssText = 'color:#888;font-size:11px;padding:6px;text-align:center;';
        more.textContent = `… et ${panoramasData.length - displayLimit} autres (utilisez la recherche)`;
        container.appendChild(more);
    }
}

/**
 * Retourne un nom de fichier court pour l'affichage dans la liste.
 * Tronque à 22 caractères max en conservant le numéro de séquence.
 */
function _shortFilename(filename) {
    if (!filename) return '—';
    const noExt = filename.replace(/\.(jpg|jpeg|png)$/i, '');
    if (noExt.length <= 22) return noExt;
    // Garder les 8 derniers caractères (numéro de séquence)
    return '…' + noExt.slice(-20);
}

// ============================================================
// RÉSOLUTION D'URL D'IMAGE
// ============================================================

/**
 * Recherche l'URL blob d'une image par son nom de fichier.
 * Cascade de 4 tentatives pour absorber les variations de casse/extension.
 *
 * @param {string} filename
 * @returns {string|null}
 */
function resolveImageUrl(filename) {
    if (!filename) return null;

    // Tentative 1 : nom exact tel quel dans le CSV/JSON
    if (imageUrls[filename]) return imageUrls[filename];

    // Tentative 2 : sans extension
    const noExt = filename.replace(/\.(jpg|jpeg|png|gif|webp)$/i, '');
    if (imageUrls[noExt]) return imageUrls[noExt];

    // Tentative 3 : minuscules exact
    const lower = filename.toLowerCase();
    if (imageUrls[lower]) return imageUrls[lower];

    // Tentative 4 : minuscules sans extension
    const lowerNoExt = noExt.toLowerCase().trim();
    if (imageUrls[lowerNoExt]) return imageUrls[lowerNoExt];

    return null;
}

// ============================================================
// CHARGEMENT DES PANORAMAS
// ============================================================

/**
 * Charge le panorama à l'index donné dans panoramasData.
 * C'est la SEULE fonction d'entrée pour naviguer vers un panorama.
 *
 * @param {number} index — index dans panoramasData
 */
function loadPanoramaByIndex(index) {
    if (index < 0 || index >= panoramasData.length) return;

    currentPanoIndex = index;

    // Maintenir les alias de compatibilité
    currentPanoramaIndex = index;
    currentStationIndex  = 0;
    if (stationsData.length > 0) {
        stationsData[0].lat     = panoramasData[index].lat;
        stationsData[0].lon     = panoramasData[index].lon;
        stationsData[0].x       = panoramasData[index].x;
        stationsData[0].y       = panoramasData[index].y;
        stationsData[0].z       = panoramasData[index].z;
        stationsData[0].heading = panoramasData[index].heading;
    }

    const pano = panoramasData[index];

    clearMeasureVisuals();

    // ---- Mettre en surbrillance le marqueur courant ----
    panoramaMarkers.forEach(m => {
        if (m.panoIndex === index) {
            m.setStyle({ fillColor: '#ff4400', radius: 7 });
        } else {
            m.setStyle({ fillColor: '#00ff00', radius: panoMarkerRadius(minimap ? minimap.getZoom() : 18) });
        }
    });

    // ---- Mettre à jour la liste latérale ----
    document.querySelectorAll('.station-item').forEach(el => {
        const pIdx = parseInt(el.dataset.panoIndex);
        el.classList.toggle('active', pIdx === index);
    });

    // ---- Centrer la minimap sur le panorama courant ----
    if (minimap && !isNaN(pano.lat) && !isNaN(pano.lon)) {
        minimap.setView([pano.lat, pano.lon], minimap.getZoom());
        updateViewCone();
    }

    measurePoints = [];

    // ---- Charger l'image ----
    _loadPanoramaImage(pano);
}

/**
 * Compatibilité : loadStation(index) → charge le panorama correspondant.
 * @deprecated Utiliser loadPanoramaByIndex() à la place.
 */
function loadStation(index) {
    loadPanoramaByIndex(index);
}

/**
 * Compatibilité : loadStationWithPanorama(stationIndex, panoramaIndex).
 * Puisqu'il n'y a plus qu'une station virtuelle, seul panoramaIndex compte.
 * @deprecated Utiliser loadPanoramaByIndex() à la place.
 */
function loadStationWithPanorama(stationIndex, panoramaIndex = 0) {
    loadPanoramaByIndex(panoramaIndex);
}

/**
 * Effectue le rendu du panorama dans Pannellum.
 * @param {Object} pano — entrée de panoramasData
 */
function _loadPanoramaImage(pano) {
    const filename = pano.filename;

    // ---- Vérifier WebGL ----
    if (!checkWebGLSupport()) {
        console.warn('⚠️ WebGL non supporté, affichage en mode 2D');
        showWebGLError(document.getElementById('panorama'));
        updatePanoramaInfo(filename, stationsData[0] || {}, pano);
        return;
    }

    // ---- Résoudre l'URL blob ----
    const imageUrl = resolveImageUrl(filename);

    if (!imageUrl) {
        console.error('❌ Image non trouvée:', filename);
        console.log('📋 Clés disponibles (10 premières):', Object.keys(imageUrls).slice(0, 10));
        const container = document.getElementById('panorama');
        if (container) {
            container.innerHTML = `
                <div style="display:flex;align-items:center;justify-content:center;height:100%;color:#fff;flex-direction:column;gap:12px;background:#1a1a2e;">
                    <div style="font-size:48px;">⚠️</div>
                    <div style="font-size:16px;font-weight:bold;">Image non trouvée</div>
                    <div style="font-size:12px;color:#aaa;">${filename}</div>
                    <div style="font-size:11px;color:#666;">Vérifiez que ce fichier est présent dans le dossier d'images sélectionné</div>
                </div>
            `;
        }
        updatePanoramaInfo(filename, stationsData[0] || {}, pano);
        return;
    }

    console.log('🔄 Chargement panorama:', filename);

    if (viewer) {
        try { viewer.destroy(); } catch (e) {}
        viewer = null;
    }

    updateCurrentStationPosition(pano);

    try {
        viewer = pannellum.viewer('panorama', {
            type:             'equirectangular',
            panorama:         imageUrl,
            autoLoad:         true,
            showControls:     true,
            showFullscreenCtrl: true,
            showZoomCtrl:     true,
            mouseZoom:        true,
            draggable:        true,
            compass:          true,
            northOffset:      pano.heading || 0,
            yaw:              0,
            pitch:            0,
            hfov:             90,
            minHfov:          50,
            maxHfov:          120,
            minPitch:         -85,
            maxPitch:         85,
            friction:         0.15,
            hotSpots:         [],
            hotSpotDebug:     false
        });

        viewer.on('load', () => {
            console.log('✅ Panorama chargé:', filename);
            setTimeout(() => {
                updateViewCone();
                startViewConeUpdate();
                addNavigationHotspots(filename, pano);
            }, 150);
        });

        viewer.on('error', (err) => {
            console.error('❌ Erreur Pannellum:', err);
        });

    } catch (e) {
        console.error('❌ Exception création viewer:', e);
    }

    updatePanoramaInfo(filename, stationsData[0] || {}, pano);
}

/**
 * Compatibilité : loadPanorama(filename, station).
 * @deprecated Utiliser loadPanoramaByIndex() à la place.
 */
function loadPanorama(filename, station) {
    const idx = panoramasData.findIndex(p => p.filename === filename);
    if (idx >= 0) {
        loadPanoramaByIndex(idx);
    } else {
        // Fallback : charger directement sans changer currentPanoIndex
        _loadPanoramaImage({ filename, ...(station || {}) });
    }
}

// ============================================================
// HOTSPOTS DE NAVIGATION (BLEUS) — PANORAMAS VOISINS
// ============================================================

/**
 * Injecte dans le viewer Pannellum tous les hotspots de navigation
 * définis dans le JSON (voisins pré-calculés) ou, à défaut, les
 * voisins précédent/suivant calculés depuis les coordonnées CC43.
 *
 * Stratégie :
 *   1. Si le panorama a des hotspots JSON → afficher TOUS (yaw en rad → degrés)
 *   2. Sinon → calculer prev/next depuis coordonnées CC43
 *
 * @param {string} currentFilename — nom du panorama affiché
 * @param {Object} panoData        — données internes du panorama courant
 */
function addNavigationHotspots(currentFilename, panoData) {
    if (!viewer) return;

    // Supprimer tous les anciens hotspots de navigation
    _clearNavHotspots();

    // Injecter les styles CSS (une seule fois)
    injectNavHotspotStyles();

    // ---- Stratégie 1 : hotspots JSON pré-calculés ----
    if (panoData.hotspots && panoData.hotspots.length > 0) {
        panoData.hotspots.forEach((hs, i) => {
            const yawDeg   = hs.yaw * (180 / Math.PI);   // radians → degrés
            const pitchDeg = (hs.pitch || 0) * (180 / Math.PI);
            const hsId     = 'nav-json-' + i;
            // Nom court du panorama cible (sans extension ni préfixe long)
            const label    = _shortNavLabel(hs.target);
            addNavHotspot(hsId, yawDeg, pitchDeg, hs.target, label);
        });
        return;
    }

    // ---- Stratégie 2 : voisins séquentiels (prev/next) ----
    const heading = panoData.heading || 0;

    if (currentPanoIndex < panoramasData.length - 1) {
        const nextPano = panoramasData[currentPanoIndex + 1];
        if (nextPano && panoData.x && nextPano.x) {
            const yaw = computeNavYaw(panoData, nextPano, heading);
            addNavHotspot('nav-next', yaw, -5, nextPano.filename, '▶ Suivant');
        }
    }

    if (currentPanoIndex > 0) {
        const prevPano = panoramasData[currentPanoIndex - 1];
        if (prevPano && panoData.x && prevPano.x) {
            const yaw = computeNavYaw(panoData, prevPano, heading);
            addNavHotspot('nav-prev', yaw, -5, prevPano.filename, '◀ Précédent');
        }
    }
}

/**
 * Supprime tous les hotspots de navigation précédemment injectés.
 */
function _clearNavHotspots() {
    // Hotspots séquentiels fixes
    ['nav-prev', 'nav-next'].forEach(id => {
        try { viewer.removeHotSpot(id); } catch(e) {}
    });
    // Hotspots JSON numérotés (jusqu'à 20 voisins max)
    for (let i = 0; i < 20; i++) {
        try { viewer.removeHotSpot('nav-json-' + i); } catch(e) {}
    }
}

/**
 * Génère un label court à partir du nom de fichier cible.
 * Extrait les derniers chiffres (numéro de séquence) pour affichage compact.
 *
 * @param {string} target — nom complet du fichier panorama cible
 * @returns {string}
 */
function _shortNavLabel(target) {
    if (!target) return '●';
    // Extraire le numéro de séquence (6 derniers chiffres avant l'extension)
    const m = target.match(/(\d{3,6})(?:\.[^.]+)?$/);
    return m ? '#' + parseInt(m[1], 10) : '●';
}

/**
 * Calcule le yaw Pannellum (degrés) depuis le panorama courant vers un voisin.
 *
 * L'azimut géographique (nord = 0, sens horaire) est calculé depuis les
 * coordonnées projetées (ΔX = Est, ΔY = Nord en RGF93/CC43).
 * On soustrait ensuite le heading de la caméra pour passer dans le repère
 * du panorama (0° = direction initiale de la caméra).
 *
 * @param {Object} from    — panorama courant { x, y, heading }
 * @param {Object} to      — panorama voisin  { x, y }
 * @param {number} heading — cap de la caméra (degrés, sens horaire depuis Nord)
 * @returns {number}       — yaw Pannellum (degrés)
 */
function computeNavYaw(from, to, heading) {
    const dx = to.x - from.x;   // Est
    const dy = to.y - from.y;   // Nord
    // Azimut géographique (nord = 0, sens horaire)
    const azimuth = Math.atan2(dx, dy) * (180 / Math.PI);
    // Convertir en yaw Pannellum
    let yaw = azimuth - heading;
    // Normaliser dans [-180, 180]
    while (yaw >  180) yaw -= 360;
    while (yaw < -180) yaw += 360;
    return yaw;
}

/**
 * Ajoute un hotspot de navigation dans le viewer Pannellum.
 *
 * @param {string} id       — identifiant unique du hotspot
 * @param {number} yaw      — direction horizontale (degrés)
 * @param {number} pitch    — direction verticale (degrés)
 * @param {string} target   — nom du fichier panorama cible
 * @param {string} label    — texte affiché au survol
 */
function addNavHotspot(id, yaw, pitch, target, label) {
    if (!viewer) return;

    try {
        viewer.addHotSpot({
            id,
            yaw,
            pitch,
            type: 'custom',
            cssClass: 'nav-hotspot',
            createTooltipFunc: (div) => {
                div.innerHTML = `
                    <div class="nav-hotspot-inner" title="${target}">
                        <span class="nav-hotspot-arrow">⬤</span>
                        <span class="nav-hotspot-label">${label}</span>
                    </div>
                `;
                div.addEventListener('click', (e) => {
                    e.stopPropagation();
                    navigateToFilename(target);
                });
            }
        });
    } catch(err) {
        console.warn('Hotspot navigation non ajouté:', id, err.message);
    }
}

/**
 * Navigue vers un panorama par son nom de fichier.
 * Trois niveaux de recherche pour absorber les variations de nommage :
 *   1. Correspondance exacte (filename)
 *   2. Sans extension
 *   3. Insensible à la casse sans extension
 *
 * @param {string} filename — nom du fichier cible (issu d'un hotspot JSON)
 */
function navigateToFilename(filename) {
    if (!filename) return;

    // Niveau 1 — correspondance exacte
    let idx = panoramasData.findIndex(p => p.filename === filename);

    // Niveau 2 — sans extension
    if (idx < 0) {
        const noExt = filename.replace(/\.[^.]+$/, '');
        idx = panoramasData.findIndex(p =>
            p.filename.replace(/\.[^.]+$/, '') === noExt
        );
    }

    // Niveau 3 — insensible à la casse, sans extension
    if (idx < 0) {
        const noExtLower = filename.replace(/\.[^.]+$/, '').toLowerCase();
        idx = panoramasData.findIndex(p =>
            p.filename.replace(/\.[^.]+$/, '').toLowerCase() === noExtLower
        );
    }

    if (idx >= 0) {
        loadPanoramaByIndex(idx);
    } else {
        console.warn('🔍 Panorama cible non trouvé dans les données chargées:', filename);
    }
}

/**
 * Injecte une seule fois les styles CSS des hotspots de navigation.
 */
function injectNavHotspotStyles() {
    if (document.getElementById('nav-hotspot-styles')) return;

    const style = document.createElement('style');
    style.id = 'nav-hotspot-styles';
    style.textContent = `
        /* ── Hotspot de navigation : sphère bleue semi-transparente ── */
        .nav-hotspot {
            cursor: pointer;
            z-index: 200;
        }
        .nav-hotspot-inner {
            width: 46px;
            height: 46px;
            border-radius: 50%;
            background: radial-gradient(circle at 35% 35%,
                rgba(100, 200, 255, 0.97),
                rgba(0, 100, 220, 0.88)
            );
            border: 2px solid rgba(255, 255, 255, 0.90);
            box-shadow:
                0 0 14px rgba(0, 140, 255, 0.65),
                inset 0 2px 7px rgba(255, 255, 255, 0.45);
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            transform: translate(-50%, -50%);
            transition: transform 0.15s ease, box-shadow 0.15s ease;
        }
        .nav-hotspot-inner:hover {
            transform: translate(-50%, -50%) scale(1.22);
            box-shadow:
                0 0 24px rgba(0, 180, 255, 0.95),
                inset 0 2px 10px rgba(255, 255, 255, 0.55);
        }
        .nav-hotspot-arrow {
            color: white;
            font-size: 18px;
            line-height: 1;
            text-shadow: 0 1px 4px rgba(0, 0, 40, 0.8);
            pointer-events: none;
            user-select: none;
        }
        .nav-hotspot-label {
            color: rgba(255,255,255,0.92);
            font-size: 9px;
            font-weight: 700;
            letter-spacing: 0.3px;
            margin-top: 1px;
            text-shadow: 0 1px 3px rgba(0,0,0,0.7);
            pointer-events: none;
            user-select: none;
        }
    `;
    document.head.appendChild(style);
}

function updatePanoramaInfo(filename, station, panoData) {
    const info = document.querySelector('.panorama-info');
    if (info) {
        // altitude_csv = Z altimétrique (mètres), floor = numéro d'étage
        const altDisplay = (panoData.altitude_csv ?? panoData.z)?.toFixed(3) ?? 'N/A';
        const floorDisplay = panoData.floor != null ? panoData.floor : '—';
        info.innerHTML = `
            <div><strong>Fichier:</strong> ${filename}</div>
            <div><strong>X (RGF93):</strong> ${panoData.x?.toFixed(3) || 'N/A'} m</div>
            <div><strong>Y (RGF93):</strong> ${panoData.y?.toFixed(3) || 'N/A'} m</div>
            <div><strong>Altitude:</strong> ${altDisplay} m</div>
            <div><strong>Étage:</strong> ${floorDisplay}</div>
            <div><strong>Cap:</strong> ${panoData.heading?.toFixed(1) || '0.0'}°</div>
            <div><strong>Pano:</strong> ${currentPanoIndex + 1} / ${panoramasData.length}</div>
        `;
    }
}

// ============================================================
// NAVIGATION ENTRE PANORAMAS
// ============================================================
//
// Le format interne est désormais un tableau plat (panoramasData[]).
// currentPanoIndex pointe directement vers le panorama courant.
// La navigation prev/next incrémente/décrémente cet index.
//
// Les variables flatPanoList / currentFlatIndex sont conservées
// pour compatibilité avec addNavigationHotspots() et navigateToFilename().

/** Alias — flatPanoList pointe vers panoramasData pour compatibilité */
let flatPanoList = [];
let currentFlatIndex = 0;

/**
 * Reconstruit flatPanoList depuis panoramasData.
 * Appelé à l'initialisation et après tout rechargement.
 */
function buildFlatPanoList() {
    flatPanoList = panoramasData.map((pano, idx) => ({
        stationIndex: 0,     // compat : index dans stationsData (toujours 0)
        panoIndex:    idx,   // index dans allPanoramaData['__all__']
        filename:     pano.filename,
        stationId:    '__all__'
    }));
    currentFlatIndex = currentPanoIndex;
    console.log(`📋 Index plat : ${flatPanoList.length} panoramas`);
}

/**
 * Synchronise currentFlatIndex sur currentPanoIndex.
 */
function syncFlatIndex() {
    currentFlatIndex = currentPanoIndex;
}

/**
 * Passe au panorama précédent.
 */
function previousPanorama() {
    if (currentPanoIndex > 0) {
        loadPanoramaByIndex(currentPanoIndex - 1);
        currentFlatIndex = currentPanoIndex;
    }
}

/**
 * Passe au panorama suivant.
 */
function nextPanorama() {
    if (currentPanoIndex < panoramasData.length - 1) {
        loadPanoramaByIndex(currentPanoIndex + 1);
        currentFlatIndex = currentPanoIndex;
    }
}

// ============================================================
// SYSTÈME DE MESURE 3D AVEC VISUALISATION
// ============================================================

function initMeasureSystem() {
    console.log('📏 Initialisation du système de mesure');
    
    if (window.appPointcloudData && window.appPointcloudData.length > 0) {
        pointCloudData = window.appPointcloudData;
        buildSpatialIndex();
        updatePointcloudIndicator(true);
        console.log(`☁️ Nuage de points: ${pointCloudData.length} points`);
    } else {
        updatePointcloudIndicator(false);
        console.info('ℹ️ Mode standard - nuage de points non chargé');
    }
    
    initMeasureEvents();
    createMeasureOverlay();
}

function updatePointcloudIndicator(loaded) {
    const indicator = document.getElementById('pointcloud-indicator');
    if (!indicator) return;
    
    if (loaded) {
        indicator.className = 'pointcloud-indicator loaded';
        indicator.innerHTML = `
            <span class="indicator-icon">✅</span>
            <span class="indicator-text">Nuage chargé (${pointCloudData.length} pts) - Mesures précises</span>
        `;
    } else {
        indicator.className = 'pointcloud-indicator not-loaded';
        indicator.innerHTML = `
            <span class="indicator-icon">ℹ️</span>
            <span class="indicator-text">Mode standard - Chargez un nuage de points pour mesures précises</span>
        `;
    }
}

function createMeasureOverlay() {
    const container = document.getElementById('panorama');
    if (!container) return;
    
    if (document.getElementById('measure-overlay')) return;
    
    const overlay = document.createElement('div');
    overlay.id = 'measure-overlay';
    overlay.style.cssText = `
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
        z-index: 50;
    `;
    
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'measure-svg';
    svg.style.cssText = `width: 100%; height: 100%;`;
    
    overlay.appendChild(svg);
    container.appendChild(overlay);
}

function buildSpatialIndex() {
    if (pointCloudData.length === 0) return;
    
    const gridSize = 0.5;
    spatialIndex = new Map();
    
    for (const point of pointCloudData) {
        const key = `${Math.floor(point.x / gridSize)}_${Math.floor(point.y / gridSize)}_${Math.floor(point.z / gridSize)}`;
        if (!spatialIndex.has(key)) {
            spatialIndex.set(key, []);
        }
        spatialIndex.get(key).push(point);
    }
    
    console.log(`🌳 Index spatial: ${spatialIndex.size} cellules`);
}

function initMeasureEvents() {
    const container = document.getElementById('panorama');
    if (!container) return;
    
    container.addEventListener('click', (event) => {
        if (!measureMode || !viewer) return;
        if (event.target.closest('.pnlm-hotspot')) return;
        
        const coords = viewer.mouseEventToCoords(event);
        if (!coords) return;
        
        const [pitch, yaw] = coords;
        const point3D = raycastToPointCloud(yaw, pitch);
        
        if (point3D) {
            handleMeasureClick(point3D, yaw, pitch);
        }
    });
    
    document.getElementById('btn-coordinates')?.addEventListener('click', () => {
        setMeasureMode('coordinates');
    });
    
    document.getElementById('btn-distance')?.addEventListener('click', () => {
        setMeasureMode('distance');
    });
    
    document.getElementById('btn-clear')?.addEventListener('click', clearMeasures);
    document.getElementById('export-measures-btn')?.addEventListener('click', exportMeasures);
    
    document.querySelectorAll('input[name="dist-type"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            distanceType = e.target.value;
            updateAllDistanceLabels();
        });
    });
}

// ============================================================
// RAYCASTING ET MESURES
// ============================================================

function updateCurrentStationPosition(data) {
    // altitude_csv = Z altimétrique (mètres) — prioritaire sur z (= numéro d'étage dans le JSON)
    const altitude = data.altitude_csv ?? data.altitude ?? data.z ?? 0;

    if (data.x !== undefined && data.y !== undefined && !isNaN(data.x)) {
        // Coordonnées projetées disponibles (RGF93/CC) — prioritaire
        currentStationPosition = {
            x: data.x,
            y: data.y,
            z: altitude,
            heading: data.heading || 0
        };
    } else if (data.lat !== undefined && data.lon !== undefined && !isNaN(data.lat)) {
        // Fallback : calculer CC44 depuis WGS84 (DEFAULT_PLAN_EPSG = 3944)
        const cc = (typeof wgs84ToLambertCC === 'function' && typeof CC44_PARAMS !== 'undefined')
            ? wgs84ToLambertCC(data.lat, data.lon, CC44_PARAMS)
            : (typeof wgs84ToCC43 === 'function')
                ? wgs84ToCC43(data.lat, data.lon)
                : wgs84ToLambertCC43(data.lat, data.lon); // alias de compatibilité
        currentStationPosition = {
            x: cc.x,
            y: cc.y,
            z: altitude,
            heading: data.heading || 0
        };
    }
}

function anglesToDirection(yaw, pitch) {
    const adjustedYaw = yaw + currentStationPosition.heading;
    const yawRad = (adjustedYaw * Math.PI) / 180;
    const pitchRad = (pitch * Math.PI) / 180;
    
    return {
        dx: Math.cos(pitchRad) * Math.sin(yawRad),
        dy: Math.cos(pitchRad) * Math.cos(yawRad),
        dz: Math.sin(pitchRad)
    };
}

function raycastToPointCloud(yaw, pitch) {
    const direction = anglesToDirection(yaw, pitch);
    const origin = currentStationPosition;
    
    if (pointCloudData.length === 0 || !spatialIndex) {
        return estimatePointWithoutCloud(yaw, pitch, direction, origin);
    }
    
    const maxDistance = 100;
    const step = 0.1;
    const tolerance = 0.3;
    
    let bestPoint = null;
    let bestDistance = Infinity;
    
    for (let t = 0.5; t < maxDistance; t += step) {
        const testX = origin.x + direction.dx * t;
        const testY = origin.y + direction.dy * t;
        const testZ = origin.z + direction.dz * t;
        
        const gridSize = 0.5;
        const gx = Math.floor(testX / gridSize);
        const gy = Math.floor(testY / gridSize);
        const gz = Math.floor(testZ / gridSize);
        
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                for (let dz = -1; dz <= 1; dz++) {
                    const key = `${gx + dx}_${gy + dy}_${gz + dz}`;
                    const cellPoints = spatialIndex.get(key);
                    
                    if (!cellPoints) continue;
                    
                    for (const p of cellPoints) {
                        const dist = Math.sqrt(
                            (p.x - testX) ** 2 + 
                            (p.y - testY) ** 2 + 
                            (p.z - testZ) ** 2
                        );
                        
                        if (dist < tolerance && dist < bestDistance) {
                            bestDistance = dist;
                            bestPoint = { x: p.x, y: p.y, z: p.z, distance: t, estimated: false };
                        }
                    }
                }
            }
        }
        
        if (bestPoint && bestDistance < tolerance * 0.5) break;
    }
    
    return bestPoint || estimatePointWithoutCloud(yaw, pitch, direction, origin);
}

function estimatePointWithoutCloud(yaw, pitch, direction, origin) {
    if (!direction) direction = anglesToDirection(yaw, pitch);
    if (!origin) origin = currentStationPosition;
    
    let defaultDistance = 5.0;
    if (Math.abs(pitch) > 30) defaultDistance = 3.0;
    else if (Math.abs(pitch) < 10) defaultDistance = 8.0;
    
    return {
        x: origin.x + direction.dx * defaultDistance,
        y: origin.y + direction.dy * defaultDistance,
        z: origin.z + direction.dz * defaultDistance,
        distance: defaultDistance,
        estimated: true
    };
}

// ============================================================
// GESTION DES POINTS ET LIGNES DE MESURE
// ============================================================

function setMeasureMode(mode) {
    measureMode = mode;
    measurePoints = [];
    
    document.querySelectorAll('.measure-btn').forEach(btn => btn.classList.remove('active'));
    
    const container = document.getElementById('panorama');
    
    if (mode === 'coordinates') {
        document.getElementById('btn-coordinates')?.classList.add('active');
        document.getElementById('distance-type').style.display = 'none';
        updateMeasureResults('📍 Cliquez sur un point pour obtenir ses coordonnées');
        if (container) container.style.cursor = 'crosshair';
    } else if (mode === 'distance') {
        document.getElementById('btn-distance')?.classList.add('active');
        document.getElementById('distance-type').style.display = 'block';
        updateMeasureResults('📏 Cliquez sur le premier point');
        if (container) container.style.cursor = 'crosshair';
    } else {
        if (container) container.style.cursor = 'grab';
    }
}

function handleMeasureClick(point3D, yaw, pitch) {
    const pointId = ++hotspotIdCounter;
    
    const pointInfo = {
        id: pointId,
        x: point3D.x,
        y: point3D.y,
        z: point3D.z,
        distance: point3D.distance,
        yaw: yaw,
        pitch: pitch,
        estimated: point3D.estimated || false,
        timestamp: new Date().toISOString(),
        stationId: stationsData[currentStationIndex]?.id || 'unknown'
    };
    
    if (measureMode === 'coordinates') {
        addMeasurePoint(pointInfo);
        displayCoordinates(pointInfo);
        addPointToList(pointInfo);
        measuredPointsList.push(pointInfo);
    } else if (measureMode === 'distance') {
        measurePoints.push(pointInfo);
        addMeasurePoint(pointInfo);
        addPointToList(pointInfo);
        measuredPointsList.push(pointInfo);
        
        if (measurePoints.length === 1) {
            updateMeasureResults('📏 Cliquez sur le deuxième point');
        } else if (measurePoints.length === 2) {
            addMeasureLine(measurePoints[0], measurePoints[1]);
            displayDistance(measurePoints[0], measurePoints[1]);
            measurePoints = [];
        }
    }
}

function addMeasurePoint(pointInfo) {
    if (!viewer) return;
    
    const pointNumber = measureHotspots.length + 1;
    const color = pointInfo.estimated ? '#FFA500' : '#00FF00';
    
    const hotspotConfig = {
        id: `measure-point-${pointInfo.id}`,
        pitch: pointInfo.pitch,
        yaw: pointInfo.yaw,
        type: 'custom',
        cssClass: 'measure-hotspot',
        createTooltipFunc: (hotSpotDiv) => {
            hotSpotDiv.innerHTML = `
                <div class="measure-point" style="background-color: ${color};">
                    <span class="point-number">${pointNumber}</span>
                </div>
                <div class="measure-point-label">
                    P${pointNumber}<br>
                    <small>X: ${pointInfo.x.toFixed(2)}</small><br>
                    <small>Y: ${pointInfo.y.toFixed(2)}</small><br>
                    <small>Z: ${pointInfo.z.toFixed(2)}</small>
                </div>
            `;
        },
        createTooltipArgs: pointInfo
    };
    
    viewer.addHotSpot(hotspotConfig);
    
    measureHotspots.push({
        id: hotspotConfig.id,
        pointInfo: pointInfo,
        number: pointNumber
    });
    
    injectMeasureStyles();
}

function addMeasureLine(p1, p2) {
    const dist3D = Math.sqrt((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2 + (p2.z - p1.z) ** 2);
    const distHoriz = Math.sqrt((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2);
    const deltaZ = p2.z - p1.z;
    
    const lineId = `line-${p1.id}-${p2.id}`;
    
    measureLines.push({
        id: lineId,
        p1: p1,
        p2: p2,
        dist3D: dist3D,
        distHoriz: distHoriz,
        deltaZ: deltaZ
    });
    
    updateMeasureLines();
    
    const midYaw = (p1.yaw + p2.yaw) / 2;
    const midPitch = (p1.pitch + p2.pitch) / 2;
    
    const displayDist = distanceType === 'incline' ? dist3D : distHoriz;
    const distLabel = distanceType === 'incline' ? '3D' : 'H';
    
    const labelConfig = {
        id: `distance-label-${lineId}`,
        pitch: midPitch,
        yaw: midYaw,
        type: 'custom',
        cssClass: 'distance-label-hotspot',
        createTooltipFunc: (div) => {
            div.innerHTML = `
                <div class="distance-label-box" data-line-id="${lineId}">
                    <span class="distance-value">${displayDist.toFixed(3)} m</span>
                    <span class="distance-type-indicator">${distLabel}</span>
                </div>
            `;
        }
    };
    
    viewer.addHotSpot(labelConfig);
}

function updateMeasureLines() {
    const svg = document.getElementById('measure-svg');
    if (!svg || !viewer) return;
    
    svg.innerHTML = '';
    
    const container = document.getElementById('panorama');
    const rect = container.getBoundingClientRect();
    
    measureLines.forEach(line => {
        const pos1 = getScreenPosition(line.p1.yaw, line.p1.pitch, rect);
        const pos2 = getScreenPosition(line.p2.yaw, line.p2.pitch, rect);
        
        if (pos1 && pos2) {
            const shadow = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            shadow.setAttribute('x1', pos1.x);
            shadow.setAttribute('y1', pos1.y);
            shadow.setAttribute('x2', pos2.x);
            shadow.setAttribute('y2', pos2.y);
            shadow.setAttribute('stroke', 'rgba(0,0,0,0.5)');
            shadow.setAttribute('stroke-width', '5');
            shadow.setAttribute('stroke-linecap', 'round');
            
            const svgLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            svgLine.setAttribute('x1', pos1.x);
            svgLine.setAttribute('y1', pos1.y);
            svgLine.setAttribute('x2', pos2.x);
            svgLine.setAttribute('y2', pos2.y);
            svgLine.setAttribute('stroke', '#00BFFF');
            svgLine.setAttribute('stroke-width', '3');
            svgLine.setAttribute('stroke-linecap', 'round');
            
            svg.appendChild(shadow);
            svg.appendChild(svgLine);
        }
    });
}

function getScreenPosition(yaw, pitch, containerRect) {
    if (!viewer) return null;
    
    try {
        const hfov = viewer.getHfov();
        const vfov = hfov * containerRect.height / containerRect.width;
        
        const viewerYaw = viewer.getYaw();
        const viewerPitch = viewer.getPitch();
        
        let deltaYaw = yaw - viewerYaw;
        while (deltaYaw > 180) deltaYaw -= 360;
        while (deltaYaw < -180) deltaYaw += 360;
        
        const deltaPitch = pitch - viewerPitch;
        
        if (Math.abs(deltaYaw) > hfov / 2 + 10 || Math.abs(deltaPitch) > vfov / 2 + 10) {
            return null;
        }
        
        const x = containerRect.width / 2 + (deltaYaw / hfov) * containerRect.width;
        const y = containerRect.height / 2 - (deltaPitch / vfov) * containerRect.height;
        
        return { x, y };
    } catch (e) {
        return null;
    }
}

function updateAllDistanceLabels() {
    measureLines.forEach(line => {
        const displayDist = distanceType === 'incline' ? line.dist3D : line.distHoriz;
        const distLabel = distanceType === 'incline' ? '3D' : 'H';
        
        const labelBox = document.querySelector(`.distance-label-box[data-line-id="${line.id}"]`);
        if (labelBox) {
            labelBox.querySelector('.distance-value').textContent = `${displayDist.toFixed(3)} m`;
            labelBox.querySelector('.distance-type-indicator').textContent = distLabel;
        }
    });
}

function clearMeasureVisuals() {
    measureHotspots.forEach(hs => {
        try {
            if (viewer) viewer.removeHotSpot(hs.id);
        } catch (e) {}
    });
    
    measureLines.forEach(line => {
        try {
            if (viewer) viewer.removeHotSpot(`distance-label-${line.id}`);
        } catch (e) {}
    });
    
    measureHotspots = [];
    measureLines = [];
    
    const svg = document.getElementById('measure-svg');
    if (svg) svg.innerHTML = '';
}

// ============================================================
// AFFICHAGE DES RÉSULTATS
// ============================================================

function displayCoordinates(point) {
    const resultsDiv = document.getElementById('measure-results');
    if (!resultsDiv) return;
    
    const warning = point.estimated ? 
        '<div class="measure-warning">⚠️ Estimation (pas de nuage)</div>' : 
        '<div class="measure-success">✅ Coordonnées exactes</div>';
    
    resultsDiv.innerHTML = `
        <div class="coord-result">
            <h5>📍 Coordonnées RGF93/CC43</h5>
            ${warning}
            <table class="coord-table">
                <tr><td>X (Est)</td><td><strong>${point.x.toFixed(3)} m</strong></td></tr>
                <tr><td>Y (Nord)</td><td><strong>${point.y.toFixed(3)} m</strong></td></tr>
                <tr><td>Z (Alt)</td><td><strong>${point.z.toFixed(3)} m</strong></td></tr>
            </table>
            <div class="coord-extra">
                <small>Distance: ${point.distance.toFixed(2)} m</small>
            </div>
        </div>
    `;
    resultsDiv.classList.remove('empty');
}

function displayDistance(p1, p2) {
    const resultsDiv = document.getElementById('measure-results');
    if (!resultsDiv) return;
    
    const dist3D = Math.sqrt((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2 + (p2.z - p1.z) ** 2);
    const distHoriz = Math.sqrt((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2);
    const deltaZ = p2.z - p1.z;
    const slope = distHoriz > 0 ? (Math.abs(deltaZ) / distHoriz) * 100 : 0;
    
    const warning = (p1.estimated || p2.estimated) ? 
        '<div class="measure-warning">⚠️ Mesure approximative</div>' : 
        '<div class="measure-success">✅ Mesure exacte</div>';
    
    resultsDiv.innerHTML = `
        <div class="distance-result">
            <h5>📏 Distance</h5>
            ${warning}
            <table class="coord-table">
                <tr class="${distanceType === 'incline' ? 'highlight' : ''}">
                    <td>Distance 3D</td><td><strong>${dist3D.toFixed(3)} m</strong></td>
                </tr>
                <tr class="${distanceType === 'ortho' ? 'highlight' : ''}">
                    <td>Distance horiz.</td><td><strong>${distHoriz.toFixed(3)} m</strong></td>
                </tr>
                <tr><td>Δ Altitude</td><td>${deltaZ >= 0 ? '+' : ''}${deltaZ.toFixed(3)} m</td></tr>
                <tr><td>Pente</td><td>${slope.toFixed(1)} %</td></tr>
            </table>
        </div>
    `;
    resultsDiv.classList.remove('empty');
}

function addPointToList(point) {
    const listDiv = document.getElementById('points-list');
    if (!listDiv) return;
    
    const defaultMsg = listDiv.querySelector('div[style*="color: #999"]');
    if (defaultMsg) listDiv.innerHTML = '';
    
    const pointEl = document.createElement('div');
    pointEl.className = 'point-item';
    pointEl.dataset.id = point.id;
    
    const color = point.estimated ? '#FFA500' : '#00FF00';
    
    pointEl.innerHTML = `
        <span class="point-label" style="background-color: ${color};">P${listDiv.children.length + 1}</span>
        <span class="point-coords">
            X: ${point.x.toFixed(2)}<br>
            Y: ${point.y.toFixed(2)}<br>
            Z: ${point.z.toFixed(2)}
        </span>
        <button class="point-delete" onclick="deletePoint(${point.id})" title="Supprimer">×</button>
    `;
    
    listDiv.appendChild(pointEl);
}

function deletePoint(id) {
    const el = document.querySelector(`.point-item[data-id="${id}"]`);
    if (el) el.remove();
    
    measuredPointsList = measuredPointsList.filter(p => p.id !== id);
    
    try {
        if (viewer) viewer.removeHotSpot(`measure-point-${id}`);
    } catch (e) {}
    
    const linesToRemove = measureLines.filter(l => l.p1.id === id || l.p2.id === id);
    linesToRemove.forEach(line => {
        try {
            if (viewer) viewer.removeHotSpot(`distance-label-${line.id}`);
        } catch (e) {}
    });
    measureLines = measureLines.filter(l => l.p1.id !== id && l.p2.id !== id);
    measureHotspots = measureHotspots.filter(h => h.pointInfo.id !== id);
    
    updateMeasureLines();
    
    document.querySelectorAll('.point-item .point-label').forEach((label, i) => {
        label.textContent = `P${i + 1}`;
    });
    
    if (document.getElementById('points-list').children.length === 0) {
        document.getElementById('points-list').innerHTML = '<div style="color: #999; font-size: 12px; padding: 8px;">Aucun point</div>';
    }
}

function clearMeasures() {
    clearMeasureVisuals();
    measurePoints = [];
    measuredPointsList = [];
    hotspotIdCounter = 0;
    
    const listDiv = document.getElementById('points-list');
    if (listDiv) {
        listDiv.innerHTML = '<div style="color: #999; font-size: 12px; padding: 8px;">Aucun point</div>';
    }
    
    updateMeasureResults('');
    setMeasureMode(null);
}

function updateMeasureResults(message) {
    const resultsDiv = document.getElementById('measure-results');
    if (!resultsDiv) return;
    
    if (message) {
        resultsDiv.innerHTML = `<div style="color: #666; font-size: 12px;">${message}</div>`;
        resultsDiv.classList.add('empty');
    } else {
        resultsDiv.innerHTML = '<div style="color: #999; font-size: 12px;">Cliquez pour mesurer</div>';
        resultsDiv.classList.add('empty');
    }
}

function exportMeasures() {
    if (measuredPointsList.length === 0) {
        alert('Aucun point à exporter');
        return;
    }
    
    const headers = ['Point', 'X', 'Y', 'Z', 'Distance', 'Station', 'Estimé', 'Timestamp'];
    const rows = measuredPointsList.map((p, i) => [
        `P${i + 1}`,
        p.x.toFixed(4),
        p.y.toFixed(4),
        p.z.toFixed(4),
        p.distance.toFixed(3),
        p.stationId,
        p.estimated ? 'Oui' : 'Non',
        p.timestamp
    ]);
    
    if (measureLines.length > 0) {
        rows.push([]);
        rows.push(['--- DISTANCES ---']);
        rows.push(['De', 'Vers', 'Dist 3D', 'Dist Horiz', 'Delta Z']);
        measureLines.forEach(line => {
            const p1Num = measureHotspots.find(h => h.pointInfo.id === line.p1.id)?.number || '?';
            const p2Num = measureHotspots.find(h => h.pointInfo.id === line.p2.id)?.number || '?';
            rows.push([`P${p1Num}`, `P${p2Num}`, line.dist3D.toFixed(4), line.distHoriz.toFixed(4), line.deltaZ.toFixed(4)]);
        });
    }
    
    const csv = [headers.join(';'), ...rows.map(r => r.join(';'))].join('\n');
    
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mesures_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}

function toggleMeasurePanel() {
    const panel = document.querySelector('.measure-content');
    const btn = document.querySelector('.measure-collapse');
    
    if (panel.style.display === 'none') {
        panel.style.display = 'block';
        btn.textContent = '−';
    } else {
        panel.style.display = 'none';
        btn.textContent = '+';
    }
}

// ============================================================
// STYLES CSS POUR LES MESURES
// ============================================================

function injectMeasureStyles() {
    if (document.getElementById('measure-hotspot-styles')) return;
    
    const style = document.createElement('style');
    style.id = 'measure-hotspot-styles';
    style.textContent = `
        .measure-hotspot { cursor: pointer; z-index: 100; }
        .measure-point {
            width: 24px; height: 24px; border-radius: 50%;
            border: 3px solid white;
            box-shadow: 0 2px 8px rgba(0,0,0,0.5), inset 0 0 8px rgba(255,255,255,0.3);
            display: flex; align-items: center; justify-content: center;
            font-size: 12px; font-weight: bold; color: white;
            text-shadow: 0 1px 2px rgba(0,0,0,0.8);
            transform: translate(-50%, -50%); transition: transform 0.2s;
        }
        .measure-point:hover { transform: translate(-50%, -50%) scale(1.2); }
        .measure-point-label {
            position: absolute; left: 20px; top: -10px;
            background: rgba(0,0,0,0.85); color: white;
            padding: 6px 10px; border-radius: 6px; font-size: 11px;
            white-space: nowrap; pointer-events: none; opacity: 0;
            transition: opacity 0.2s; border: 1px solid rgba(255,255,255,0.2);
            box-shadow: 0 2px 10px rgba(0,0,0,0.3);
        }
        .measure-hotspot:hover .measure-point-label { opacity: 1; }
        .point-number { font-size: 11px; }
        .distance-label-hotspot { pointer-events: none; }
        .distance-label-box {
            background: linear-gradient(135deg, #0088ff, #0066cc);
            color: white; padding: 6px 12px; border-radius: 6px;
            font-size: 13px; font-weight: bold; white-space: nowrap;
            transform: translate(-50%, -50%);
            box-shadow: 0 2px 10px rgba(0,0,0,0.4); border: 2px solid white;
            display: flex; align-items: center; gap: 6px;
        }
        .distance-value { font-family: 'Consolas', 'Monaco', monospace; }
        .distance-type-indicator {
            background: rgba(255,255,255,0.2); padding: 2px 6px;
            border-radius: 3px; font-size: 10px;
        }
    `;
    document.head.appendChild(style);
}

// ============================================================
// CONVERSION DE COORDONNÉES (alias — implémentations dans upload.js)
// ============================================================

// wgs84ToLambertCC43 : délègue à wgs84ToCC43 défini dans upload.js
// (upload.js est chargé avant app.js)
function wgs84ToLambertCC43(lat, lon) {
    if (typeof wgs84ToCC43 === 'function') return wgs84ToCC43(lat, lon);
    // Fallback inline CC43 si upload.js non disponible
    const n = 0.7289686274, c = 4311679.0, xs = 1700000.0, ys = 43200000.0;
    const lon0 = 3.0 * Math.PI / 180, e = 0.0818191910428;
    const latRad = lat * Math.PI / 180;
    const lonRad = lon * Math.PI / 180;
    const sinLat  = Math.sin(latRad);
    const sinLat0 = Math.sin(43.0 * Math.PI / 180);
    const L  = Math.log(Math.tan(Math.PI / 4 + latRad / 2) * Math.pow((1 - e * sinLat)  / (1 + e * sinLat),  e / 2));
    const L0 = Math.log(Math.tan(Math.PI / 4 + 43.0 * Math.PI / 360) * Math.pow((1 - e * sinLat0) / (1 + e * sinLat0), e / 2));
    const gamma = n * (lonRad - lon0);
    const R = c * Math.exp(-n * L);
    const R0 = c * Math.exp(-n * L0);
    return { x: xs + R * Math.sin(gamma), y: ys + R0 - R * Math.cos(gamma) };
}

// ============================================================
// ÉVÉNEMENTS - CORRIGÉS
// ============================================================

function initEvents() {
    document.getElementById('fullscreen-map-btn')?.addEventListener('click', openFullscreenMap);
    document.getElementById('close-map-modal')?.addEventListener('click', closeFullscreenMap);
    
    // Bouton de rafraîchissement de la carte
    document.getElementById('refresh-map-btn')?.addEventListener('click', refreshMinimap);
    
    document.getElementById('view-panorama')?.addEventListener('click', () => {
        document.getElementById('panorama').style.display = 'block';
        document.getElementById('pointcloud-viewer').style.display = 'none';
        document.getElementById('mapbox3d-viewer').style.display = 'none';
        document.getElementById('view-panorama').classList.add('active');
        document.getElementById('view-pointcloud').classList.remove('active');
        document.getElementById('view-mapbox3d')?.classList.remove('active');
        // Afficher le panneau de mesure en mode panorama
        document.querySelector('.measure-panel').style.display = 'block';
        document.querySelector('.panorama-controls').style.display = 'block';
    });
    
    document.getElementById('view-pointcloud')?.addEventListener('click', () => {
        document.getElementById('panorama').style.display = 'none';
        document.getElementById('pointcloud-viewer').style.display = 'block';
        document.getElementById('mapbox3d-viewer').style.display = 'none';
        document.getElementById('view-panorama').classList.remove('active');
        document.getElementById('view-pointcloud').classList.add('active');
        document.getElementById('view-mapbox3d')?.classList.remove('active');
        // Masquer le panneau de mesure en mode nuage de points
        document.querySelector('.measure-panel').style.display = 'none';
        document.querySelector('.panorama-controls').style.display = 'none';
    });
    
    // Vue Carte 3D (MapLibre - Gratuit)
    document.getElementById('view-mapbox3d')?.addEventListener('click', () => {
        document.getElementById('panorama').style.display = 'none';
        document.getElementById('pointcloud-viewer').style.display = 'none';
        document.getElementById('map3d-viewer').style.display = 'block';
        document.getElementById('cesium-viewer').style.display = 'none';
        document.getElementById('view-panorama').classList.remove('active');
        document.getElementById('view-pointcloud').classList.remove('active');
        document.getElementById('view-mapbox3d').classList.add('active');
        document.getElementById('view-cesium')?.classList.remove('active');
        // Masquer le panneau de mesure en mode carte 3D
        document.querySelector('.measure-panel').style.display = 'none';
        document.querySelector('.panorama-controls').style.display = 'none';
        
        // Initialiser la carte 3D si pas déjà fait
        if (!window.map3D) {
            initMap3D('map3d-container');
        } else {
            // Mettre à jour la carte existante
            map3D.resize();
            flyToCurrentPanorama3D();
        }
    });
    
    // Vue Globe 3D Cesium
    document.getElementById('view-cesium')?.addEventListener('click', () => {
        document.getElementById('panorama').style.display = 'none';
        document.getElementById('pointcloud-viewer').style.display = 'none';
        document.getElementById('map3d-viewer').style.display = 'none';
        document.getElementById('cesium-viewer').style.display = 'block';
        document.getElementById('view-panorama').classList.remove('active');
        document.getElementById('view-pointcloud').classList.remove('active');
        document.getElementById('view-mapbox3d').classList.remove('active');
        document.getElementById('view-cesium').classList.add('active');
        // Masquer le panneau de mesure
        document.querySelector('.measure-panel').style.display = 'none';
        document.querySelector('.panorama-controls').style.display = 'none';
        
        // Initialiser Cesium si pas déjà fait
        if (!window.cesiumViewer) {
            initCesium3D('cesium-container');
        } else {
            // Mettre à jour Cesium
            flyToCesiumPanorama();
        }
    });
    
    document.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') previousPanorama();
        if (e.key === 'ArrowRight') nextPanorama();
        if (e.key === 'Escape') setMeasureMode(null);
        if (e.key === 'r' || e.key === 'R') refreshMinimap();
    });
    
    // Rafraîchir la carte au redimensionnement
    window.addEventListener('resize', () => {
        setTimeout(() => {
            if (minimap) minimap.invalidateSize();
            if (fullscreenMap) fullscreenMap.invalidateSize();
            if (window.map3D) window.map3D.resize();
        }, 200);
    });
    
    // Rafraîchir quand on revient sur l'onglet
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
            setTimeout(refreshMinimap, 300);
        }
    });
    
    // Mettre à jour les lignes périodiquement
    setInterval(() => {
        if (measureLines.length > 0) {
            updateMeasureLines();
        }
    }, 50);
}

// ============================================================
// CARTE PLEIN ÉCRAN - CORRIGÉE
// ============================================================

function openFullscreenMap() {
    const modal = document.getElementById('map-modal');
    if (!modal) return;
    modal.style.display = 'flex';
    
    if (!fullscreenMap) {
        // Centrer sur les panoramas valides (format plat)
        const validPanos = panoramasData.filter(p => !isNaN(p.lat) && !isNaN(p.lon));
        const avgLat = validPanos.length > 0
            ? validPanos.reduce((sum, p) => sum + p.lat, 0) / validPanos.length
            : 0;
        const avgLon = validPanos.length > 0
            ? validPanos.reduce((sum, p) => sum + p.lon, 0) / validPanos.length
            : 0;

        // Créer une nouvelle couche de base pour fullscreenMap
        const fullscreenBaseLayer = createBaseLayer('satellite');

        fullscreenMap = L.map('fullscreen-map', {
            center: [avgLat, avgLon],
            zoom: 18,
            layers: [fullscreenBaseLayer]
        });

        // Créer de nouvelles couches pour le contrôle
        const fullscreenBaseLayers = createBaseLayers();
        L.control.layers(fullscreenBaseLayers).addTo(fullscreenMap);

        const allPoints = [];
        const fsZoom = fullscreenMap.getZoom();

        // Placer un point vert par panorama (même logique que la minimap)
        panoramasData.forEach((pano, idx) => {
            if (isNaN(pano.lat) || isNaN(pano.lon)) return;
            allPoints.push([pano.lat, pano.lon]);
            L.circleMarker([pano.lat, pano.lon], {
                radius:      panoMarkerRadius(fsZoom),
                fillColor:   '#00ff00',
                color:       '#006600',
                weight:      1,
                fillOpacity: 0.8
            }).addTo(fullscreenMap)
              .bindTooltip(pano.filename)
              .on('click', () => { loadPanoramaByIndex(idx); closeFullscreenMap(); });
        });

        // Trajectoire désactivée (lisibilité)
        // addTrajectoryLine(fullscreenMap);

        // Adapter les tailles au zoom sur la carte plein écran
        fullscreenMap.on('zoomend', () => {
            const z  = fullscreenMap.getZoom();
            const pr = panoMarkerRadius(z);
            fullscreenMap.eachLayer(layer => {
                if (layer instanceof L.CircleMarker) {
                    layer.setRadius(pr);
                }
            });
        });

        if (allPoints.length > 0) fullscreenMap.fitBounds(L.latLngBounds(allPoints), { padding: [50, 50] });
    }
    
    setTimeout(() => {
        fullscreenMap.invalidateSize();
        // Ajouter le cône de vision sur la carte plein écran
        updateViewCone();
    }, 100);
}

function closeFullscreenMap() {
    const modal = document.getElementById('map-modal');
    if (modal) modal.style.display = 'none';
    
    // Supprimer le cône de vision du plein écran
    if (viewConeFullscreen && fullscreenMap) {
        fullscreenMap.removeLayer(viewConeFullscreen);
        viewConeFullscreen = null;
    }
    if (currentPanoramaMarkerFullscreen && fullscreenMap) {
        fullscreenMap.removeLayer(currentPanoramaMarkerFullscreen);
        currentPanoramaMarkerFullscreen = null;
    }
    
    // Rafraîchir la minimap après fermeture
    setTimeout(refreshMinimap, 200);
}

// ============================================================
// FONCTION DE RAFRAÎCHISSEMENT DE LA CARTE - CORRIGÉE
// ============================================================

function refreshMinimap() {
    if (!minimap) return;
    
    console.log('🔄 Rafraîchissement de la carte...');
    
    // Invalider la taille
    minimap.invalidateSize();
    
    // Sauvegarder la vue actuelle
    const currentCenter = minimap.getCenter();
    const currentZoom = minimap.getZoom();
    
    // Vérifier si la carte a une couche de tuiles
    let hasTileLayer = false;
    minimap.eachLayer((layer) => {
        if (layer instanceof L.TileLayer) {
            hasTileLayer = true;
            // Forcer le rechargement des tuiles
            layer.redraw();
        }
    });
    
    // Si pas de couche de tuiles, en ajouter une nouvelle
    if (!hasTileLayer) {
        console.log('📍 Ajout d\'une nouvelle couche de base');
        const newBaseLayer = createBaseLayer('satellite');
        newBaseLayer.addTo(minimap);
        minimapBaseLayer = newBaseLayer;
    }
    
    // Forcer le rechargement en déplaçant légèrement la vue
    setTimeout(() => {
        minimap.setView([currentCenter.lat + 0.00001, currentCenter.lng], currentZoom, { animate: false });
        setTimeout(() => {
            minimap.setView(currentCenter, currentZoom, { animate: false });
            minimap.invalidateSize();
        }, 100);
    }, 50);
}

// Exposer les fonctions globalement
window.previousPanorama = previousPanorama;
window.nextPanorama = nextPanorama;
window.toggleMeasurePanel = toggleMeasurePanel;
window.deletePoint = deletePoint;
window.refreshMinimap = refreshMinimap;

// ============================================================
// SYSTÈME DE RECHERCHE DE PANORAMAS (Style ReCap)
// ============================================================

let searchMarker = null;
let searchHighlightCircle = null;

function initSearchSystem() {
    const searchInput = document.getElementById('pano-search');
    const clearBtn = document.getElementById('clear-search');
    const resultsContainer = document.getElementById('search-results');
    
    if (!searchInput) return;
    
    // Événement de saisie
    searchInput.addEventListener('input', (e) => {
        const query = e.target.value.trim();
        
        // Afficher/masquer le bouton clear
        if (clearBtn) {
            clearBtn.classList.toggle('visible', query.length > 0);
        }
        
        if (query.length >= 1) {
            performSearch(query);
        } else {
            hideSearchResults();
        }
    });
    
    // Focus sur le champ de recherche
    searchInput.addEventListener('focus', () => {
        const query = searchInput.value.trim();
        if (query.length >= 1) {
            performSearch(query);
        }
    });
    
    // Clic en dehors pour fermer les résultats
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.search-container')) {
            hideSearchResults();
        }
    });
    
    // Bouton clear
    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            searchInput.value = '';
            clearBtn.classList.remove('visible');
            hideSearchResults();
            clearSearchHighlight();
            searchInput.focus();
        });
    }
    
    // Navigation au clavier
    searchInput.addEventListener('keydown', (e) => {
        const results = resultsContainer.querySelectorAll('.search-result-item');
        const activeItem = resultsContainer.querySelector('.search-result-item.active');
        let activeIndex = Array.from(results).indexOf(activeItem);
        
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (activeIndex < results.length - 1) {
                results.forEach(r => r.classList.remove('active'));
                results[activeIndex + 1].classList.add('active');
                results[activeIndex + 1].scrollIntoView({ block: 'nearest' });
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (activeIndex > 0) {
                results.forEach(r => r.classList.remove('active'));
                results[activeIndex - 1].classList.add('active');
                results[activeIndex - 1].scrollIntoView({ block: 'nearest' });
            }
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (activeItem) {
                activeItem.click();
            } else if (results.length > 0) {
                results[0].click();
            }
        } else if (e.key === 'Escape') {
            hideSearchResults();
            searchInput.blur();
        }
    });
    
    console.log('🔍 Système de recherche initialisé');
}

function performSearch(query) {
    const resultsContainer = document.getElementById('search-results');
    if (!resultsContainer) return;

    const normalizedQuery = query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const results = [];

    // Rechercher directement dans panoramasData (format plat)
    panoramasData.forEach((pano, panoIndex) => {
        const filename = pano.filename || '';
        const normalizedFilename = filename.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

        if (normalizedFilename.includes(normalizedQuery)) {
            results.push({
                filename,
                panoIndex,
                lat: pano.lat,
                lon: pano.lon,
                x:   pano.x,
                y:   pano.y,
                z:   pano.z,
                relevance: normalizedFilename.indexOf(normalizedQuery)
            });
        }
    });

    // Trier par pertinence (correspondance au début = meilleur)
    results.sort((a, b) => a.relevance - b.relevance);

    // Limiter les résultats
    const limitedResults = results.slice(0, 50);

    // Afficher les résultats
    displaySearchResults(limitedResults, query);
}

function displaySearchResults(results, query) {
    const resultsContainer = document.getElementById('search-results');
    if (!resultsContainer) return;

    if (results.length === 0) {
        resultsContainer.innerHTML = `
            <div class="search-no-results">
                <div>🔍 Aucun panorama trouvé</div>
                <small>Essayez un autre terme de recherche</small>
            </div>
        `;
        resultsContainer.classList.add('visible');
        return;
    }

    let html = `
        <div class="search-results-header">
            <span class="header-icon">📷</span>
            <span>${results.length} panorama${results.length > 1 ? 's' : ''} trouvé${results.length > 1 ? 's' : ''}</span>
        </div>
    `;

    results.forEach(result => {
        const highlightedName = highlightSearchTerm(result.filename, query);
        html += `
            <div class="search-result-item"
                 data-pano-index="${result.panoIndex}"
                 data-lat="${result.lat}"
                 data-lon="${result.lon}">
                <div class="search-result-icon">📷</div>
                <div class="search-result-info">
                    <div class="search-result-name">${highlightedName}</div>
                    <div class="search-result-coords-inline">
                        X ${result.x ? result.x.toFixed(1) : '–'} · Y ${result.y ? result.y.toFixed(1) : '–'}
                    </div>
                </div>
                <div class="search-result-coords">
                    ${result.x ? result.x.toFixed(1) : ''}<br>
                    ${result.y ? result.y.toFixed(1) : ''}
                </div>
            </div>
        `;
    });

    resultsContainer.innerHTML = html;
    resultsContainer.classList.add('visible');

    // Ajouter les événements de clic
    resultsContainer.querySelectorAll('.search-result-item').forEach(item => {
        item.addEventListener('click', () => {
            const panoIndex = parseInt(item.dataset.panoIndex);
            const lat = parseFloat(item.dataset.lat);
            const lon = parseFloat(item.dataset.lon);

            // Charger le panorama
            selectSearchResult(panoIndex, lat, lon);

            // Fermer les résultats
            hideSearchResults();
        });

        // Survol pour prévisualiser sur la carte
        item.addEventListener('mouseenter', () => {
            const lat = parseFloat(item.dataset.lat);
            const lon = parseFloat(item.dataset.lon);
            highlightOnMap(lat, lon);
        });
        
        item.addEventListener('mouseleave', () => {
            clearSearchHighlight();
        });
    });
}

function highlightSearchTerm(text, query) {
    if (!query) return text;
    
    const regex = new RegExp(`(${escapeRegex(query)})`, 'gi');
    return text.replace(regex, '<span class="search-result-highlight">$1</span>');
}

function escapeRegex(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function selectSearchResult(panoIndex, lat, lon) {
    // Charger directement par index dans le tableau plat
    loadPanoramaByIndex(panoIndex);

    // Centrer la carte sur le panorama avec animation
    if (minimap && !isNaN(lat) && !isNaN(lon)) {
        minimap.flyTo([lat, lon], 19, { duration: 0.5 });
    }

    // Afficher un cercle de highlight temporaire
    showSearchHighlight(lat, lon);

    console.log(`🎯 Panorama sélectionné: index ${panoIndex}`);
}

function highlightOnMap(lat, lon) {
    if (!minimap) return;
    
    // Supprimer l'ancien highlight
    clearSearchHighlight();
    
    // Créer un cercle de highlight
    searchHighlightCircle = L.circleMarker([lat, lon], {
        radius: 15,
        color: '#f1c40f',
        fillColor: '#f1c40f',
        fillOpacity: 0.3,
        weight: 3
    }).addTo(minimap);
}

function showSearchHighlight(lat, lon) {
    if (!minimap) return;
    
    clearSearchHighlight();
    
    // Créer un cercle animé
    searchHighlightCircle = L.circleMarker([lat, lon], {
        radius: 20,
        color: '#e74c3c',
        fillColor: '#e74c3c',
        fillOpacity: 0.4,
        weight: 3
    }).addTo(minimap);
    
    // Animation de pulsation
    let radius = 20;
    let growing = false;
    const pulseInterval = setInterval(() => {
        if (growing) {
            radius += 1;
            if (radius >= 25) growing = false;
        } else {
            radius -= 1;
            if (radius <= 15) growing = true;
        }
        
        if (searchHighlightCircle) {
            searchHighlightCircle.setRadius(radius);
        }
    }, 50);
    
    // Arrêter l'animation après 3 secondes
    setTimeout(() => {
        clearInterval(pulseInterval);
        clearSearchHighlight();
    }, 3000);
}

function clearSearchHighlight() {
    if (searchHighlightCircle && minimap) {
        try {
            minimap.removeLayer(searchHighlightCircle);
        } catch(e) {}
        searchHighlightCircle = null;
    }
}

function hideSearchResults() {
    const resultsContainer = document.getElementById('search-results');
    if (resultsContainer) {
        resultsContainer.classList.remove('visible');
    }
}

// Exposer les fonctions de recherche
window.initSearchSystem = initSearchSystem;
window.performSearch = performSearch;

// ============================================================
// SYNCHRONISATION AVEC LES CARTES 3D
// ============================================================

// Mettre à jour les cartes 3D quand on change de panorama
function updateMaps3DOnPanoramaChange() {
    // Mettre à jour MapLibre
    if (window.map3D && window.updateMap3DViewCone) {
        updateMap3DViewCone();
        
        const map3dViewer = document.getElementById('map3d-viewer');
        if (map3dViewer && map3dViewer.style.display !== 'none') {
            flyToCurrentPanorama3D();
        }
    }
    
    // Mettre à jour Cesium
    if (window.cesiumViewer && window.updateCesiumViewCone) {
        updateCesiumViewCone();
        
        const cesiumViewerDiv = document.getElementById('cesium-viewer');
        if (cesiumViewerDiv && cesiumViewerDiv.style.display !== 'none') {
            flyToCesiumPanorama();
        }
    }
}

// Override de loadStationWithPanorama pour synchroniser les cartes 3D
const originalLoadStationWithPanorama = loadStationWithPanorama;
window.loadStationWithPanorama = function(stationIndex, panoramaIndex = 0) {
    originalLoadStationWithPanorama(stationIndex, panoramaIndex);
    setTimeout(updateMaps3DOnPanoramaChange, 100);
};

// Synchroniser les cônes de vision avec Pannellum
function setupAllMaps3DSync() {
    if (!viewer) return;
    
    // Sync MapLibre
    if (window.map3D && window.setupMap3DSync) {
        setupMap3DSync();
    }
    
    // Sync Cesium
    if (window.cesiumViewer && window.setupCesiumPannellumSync) {
        setupCesiumPannellumSync();
    }
}

// Appeler la synchronisation après le chargement d'un panorama
const originalLoadPanorama = loadPanorama;
window.loadPanorama = function(filename, station) {
    originalLoadPanorama(filename, station);
    
    // Attendre que le viewer soit prêt
    setTimeout(() => {
        if (viewer) {
            viewer.on('load', () => {
                setupAllMaps3DSync();
            });
        }
    }, 500);
};

// Exposer les nouvelles fonctions
window.updateMaps3DOnPanoramaChange = updateMaps3DOnPanoramaChange;
window.setupAllMaps3DSync = setupAllMaps3DSync;