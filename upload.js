// ============================================================
// upload.js
// Créatrice : IGT AMAL EL FADILI
// ============================================================
// Évolutions :
//   - Support double format d'entrée : CSV/Excel ET JSON
//   - Adaptation au nouveau CSV (séparateur point-virgule, sans en-tête)
//   - Système de coordonnées principal : RGF93 / CC43 (EPSG:3943)
//   - Couche d'abstraction interne : le reste de la plateforme utilise
//     toujours le même format interne quel que soit la source
// ============================================================

// ============================================================
// ÉTAT GLOBAL DE L'IMPORT
// ============================================================

let uploadedData = {
    csv: null,       // données parsées depuis CSV/Excel (tableau d'objets)
    json: null,      // données parsées depuis JSON (objet brut)
    sourceType: null, // 'csv' | 'json' — format source actif
    images: [],
    pointcloud: null
};

/**
 * Index de correspondance images disponibles.
 *
 * Construit dès que l'utilisateur sélectionne ses images.
 * Permet un matching O(1) pendant le parsing (pas de boucle sur
 * les images pour chaque ligne CSV ou entrée JSON).
 *
 * Structure :
 *   imageIndex.byExactName  → Set<string>  — noms exacts ("photo_000001.jpg")
 *   imageIndex.byNormalized → Set<string>  — noms normalisés (minuscules, sans ext)
 *   imageIndex.byNameNoExt  → Set<string>  — noms sans extension (casse originale)
 *
 * Une entrée CSV/JSON correspond à une image si l'un des trois niveaux
 * de lookup retourne true, dans cet ordre de priorité.
 */
let imageIndex = {
    byExactName:  new Set(),
    byNormalized: new Set(),
    byNameNoExt:  new Set(),
    ready: false   // true une fois l'index construit
};

const csvUpload = document.getElementById('csv-upload');
const imagesUpload = document.getElementById('images-upload');
const pointcloudUpload = document.getElementById('pointcloud-upload');
const generateBtn = document.getElementById('generate-btn');
const reloadBtn = document.getElementById('reload-btn');

const csvStatus = document.getElementById('csv-status');
const imagesStatus = document.getElementById('images-status');
const pointcloudStatus = document.getElementById('pointcloud-status');

// ============================================================
// UPLOAD CSV / EXCEL / JSON (un seul sélecteur de fichier)
// ============================================================

csvUpload.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    csvStatus.textContent = '⏳ Lecture du fichier...';
    csvStatus.className = 'status';

    const extension = file.name.split('.').pop().toLowerCase();

    try {
        if (extension === 'json') {
            // ---- Branche JSON ----
            const data = await readJSONFile(file);
            uploadedData.json = data;
            uploadedData.csv = null;
            uploadedData.sourceType = 'json';

            const count = data.panoramas ? data.panoramas.length : 0;
            csvStatus.textContent = `✅ JSON — ${count} panoramas chargés`;
            csvStatus.className = 'status success';
            console.log('📋 JSON chargé. Clés racine:', Object.keys(data));
        } else {
            // ---- Branche CSV / Excel ----
            const rawData = await readExcelCSV(file);
            uploadedData.csv = rawData;
            uploadedData.json = null;
            uploadedData.sourceType = 'csv';

            csvStatus.textContent = `✅ CSV/Excel — ${rawData.length} lignes chargées`;
            csvStatus.className = 'status success';
            console.log('📋 Colonnes détectées:', Object.keys(rawData[0] || {}));
            console.log('📋 Première ligne:', rawData[0]);
        }

        checkAllUploaded();
    } catch (error) {
        csvStatus.textContent = `❌ Erreur: ${error.message}`;
        csvStatus.className = 'status error';
        console.error('Erreur import fichier:', error);
    }
});

// ============================================================
// UPLOAD IMAGES
// ============================================================

imagesUpload.addEventListener('change', (e) => {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    imagesStatus.textContent = `⏳ Indexation de ${files.length} images...`;
    imagesStatus.className = 'status';

    uploadedData.images = files;

    // ---- Construire l'index de correspondance ----
    // O(n) une seule fois lors du chargement, puis toutes les vérifications
    // suivantes sont O(1) grâce aux Set.
    buildImageIndex(files);

    imagesStatus.textContent = `✅ ${files.length} images indexées`;
    imagesStatus.className = 'status success';
    checkAllUploaded();
});

// ============================================================
// UPLOAD NUAGE DE POINTS
// ============================================================

pointcloudUpload.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    pointcloudStatus.textContent = `⏳ Chargement ${file.name}...`;
    pointcloudStatus.className = 'status';

    uploadedData.pointcloud = file;

    pointcloudStatus.textContent = `✅ ${file.name} chargé (${(file.size / 1024 / 1024).toFixed(2)} MB)`;
    pointcloudStatus.className = 'status success';
});

// ============================================================
// VÉRIFICATION DES PRÉREQUIS AVANT GÉNÉRATION
// ============================================================

function checkAllUploaded() {
    const hasData = uploadedData.csv !== null || uploadedData.json !== null;
    if (hasData && uploadedData.images.length > 0) {
        generateBtn.disabled = false;
    }
}

generateBtn.addEventListener('click', () => {
    generatePlatform();
});

if (reloadBtn) {
    reloadBtn.addEventListener('click', () => {
        document.getElementById('main-app').style.display = 'none';
        document.getElementById('upload-screen').style.display = 'flex';
        uploadedData = { csv: null, json: null, sourceType: null, images: [], pointcloud: null };
        generateBtn.disabled = true;

        csvStatus.textContent = '';
        csvStatus.className = 'status';
        imagesStatus.textContent = '';
        imagesStatus.className = 'status';
        pointcloudStatus.textContent = '';
        pointcloudStatus.className = 'status';

        csvUpload.value = '';
        imagesUpload.value = '';
        pointcloudUpload.value = '';
    });
}

// ============================================================
// LECTURE DES FICHIERS SOURCES
// ============================================================

/**
 * Lit un fichier CSV ou Excel et retourne un tableau d'objets.
 *
 * Formats supportés :
 *   A) Nouveau CSV MMS sans en-tête, séparateur point-virgule (;)
 *      Colonnes : filename;timestamp;X;Y;Z;roll;pitch;heading
 *      Exemple   : 20260120_134820_MultiCams_000001.jpg;1768913321.6;1511193.903;3192770.376;126.206;1.069;-4.705;-74.088
 *      → Détecté automatiquement si la 1ère valeur ressemble à un nom de panorama MMS
 *
 *   B) CSV classique avec en-tête (séparateur virgule ou point-virgule)
 *      → parsé via XLSX.sheet_to_json (en-tête automatique)
 *
 *   C) Excel (.xlsx / .xls)
 *      → parsé via XLSX.read
 *
 * @param {File} file
 * @returns {Promise<Array<Object>>}
 */
async function readExcelCSV(file) {
    const extension = file.name.split('.').pop().toLowerCase();

    // --- CSV pur : lire comme texte pour détecter le nouveau format sans en-tête ---
    if (extension === 'csv') {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                try {
                    const text = e.target.result;
                    const parsed = parseRawCSVText(text, file.name);
                    if (parsed.length === 0) {
                        reject(new Error('Fichier CSV vide ou illisible'));
                        return;
                    }
                    console.log('📊 CSV parsé — 3 premières lignes:', parsed.slice(0, 3));
                    resolve(parsed);
                } catch (err) {
                    reject(new Error('Erreur de parsing CSV: ' + err.message));
                }
            };
            reader.onerror = () => reject(new Error('Erreur de lecture du fichier CSV'));
            // Lire en UTF-8, avec fallback Latin-1 si nécessaire
            reader.readAsText(file, 'UTF-8');
        });
    }

    // --- Excel (.xlsx / .xls) : passer par XLSX ---
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = (e) => {
            try {
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: 'array' });
                const firstSheet = workbook.Sheets[workbook.SheetNames[0]];

                // Lire avec en-tête automatique
                let jsonData = XLSX.utils.sheet_to_json(firstSheet);

                if (jsonData.length === 0) {
                    reject(new Error('Fichier Excel vide'));
                    return;
                }

                console.log('📊 Excel parsé — 3 premières lignes:', jsonData.slice(0, 3));
                resolve(jsonData);
            } catch (error) {
                reject(new Error('Erreur de lecture Excel: ' + error.message));
            }
        };

        reader.onerror = () => reject(new Error('Erreur de lecture du fichier'));
        reader.readAsArrayBuffer(file);
    });
}

// ============================================================
// PARSER CSV BRUT (texte) — GÈRE LES DEUX FORMATS CSV
// ============================================================

/**
 * Détecte et parse le contenu texte d'un fichier CSV.
 *
 * Deux sous-formats :
 *
 * FORMAT A — Nouveau CSV MMS (sans en-tête, séparateur ';')
 * ──────────────────────────────────────────────────────────
 * Colonnes (dans l'ordre) :
 *   [0] filename       — nom du fichier image (.jpg)
 *   [1] timestamp      — horodatage UNIX (flottant)
 *   [2] X              — coordonnée X RGF93/CC43 (mètres)
 *   [3] Y              — coordonnée Y RGF93/CC43 (mètres)
 *   [4] Z              — altitude (mètres)
 *   [5] roll           — roulis (degrés)
 *   [6] pitch          — tangage (degrés)
 *   [7] heading        — cap/lacet (degrés)
 *
 * Signature de détection : la première colonne de la première ligne
 * contient un identifiant de panorama MMS (ex: "20260120_134820_MultiCams_000001.jpg").
 *
 * FORMAT B — CSV classique avec en-tête
 * ──────────────────────────────────────
 * La première ligne contient les noms de colonnes.
 * Colonnes attendues (flexibles) : file_name / filename, latitude, longitude,
 * projectedX / X, projectedY / Y, projectedZ / Z, heading, etc.
 *
 * @param {string} text   — contenu brut du fichier CSV (UTF-8)
 * @param {string} fileName — nom du fichier (pour les logs)
 * @returns {Array<Object>}  tableau d'objets prêt pour processCSVData()
 */
function parseRawCSVText(text, fileName = '') {
    // Normaliser les fins de ligne (CRLF → LF)
    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

    // Filtrer les lignes vides
    const nonEmpty = lines.filter(l => l.trim().length > 0);
    if (nonEmpty.length === 0) throw new Error('Fichier vide');

    // ---- Détection du séparateur ----
    const firstLine = nonEmpty[0];
    const sep = firstLine.includes(';') ? ';' : ',';

    const firstFields = firstLine.split(sep).map(f => f.trim());

    // ---- Détection FORMAT A : première valeur = nom de panorama MMS ----
    const isMmsFilename = /\.(jpg|jpeg|png)$/i.test(firstFields[0]) ||
                          /\d{8}_\d{6}/.test(firstFields[0]) ||
                          /multicams/i.test(firstFields[0]) ||
                          /merged_/i.test(firstFields[0]) ||
                          /gnss\d/i.test(firstFields[0]);

    if (isMmsFilename && firstFields.length >= 5) {
        // FORMAT A — CSV sans en-tête
        console.log(`📂 ${fileName} → Format A (CSV MMS sans en-tête, ${nonEmpty.length} lignes)`);
        return parseMmsCSVNoHeader(nonEmpty, sep);
    }

    // ---- FORMAT B : CSV avec en-tête ----
    console.log(`📂 ${fileName} → Format B (CSV avec en-tête, ${nonEmpty.length - 1} lignes de données)`);
    return parseCSVWithHeader(nonEmpty, sep);
}

/**
 * Parse le nouveau CSV MMS sans en-tête.
 * Colonnes fixes : filename;timestamp;X;Y;Z;roll;pitch;heading
 *
 * @param {string[]} lines  — lignes non-vides
 * @param {string}   sep    — séparateur détecté (';' ou ',')
 * @returns {Array<Object>}
 */
function parseMmsCSVNoHeader(lines, sep) {
    const result = [];
    let skipped = 0;

    for (let i = 0; i < lines.length; i++) {
        const fields = lines[i].split(sep).map(f => f.trim());

        // On attend au moins 5 colonnes (filename + timestamp + X + Y + Z)
        if (fields.length < 5) {
            skipped++;
            continue;
        }

        const filename  = fields[0];
        // const timestamp = parseFloat(fields[1]); // disponible mais non utilisé
        const x         = parseFloat(fields[2]);
        const y         = parseFloat(fields[3]);
        const z         = parseFloat(fields[4]);
        const roll      = fields.length > 5 ? parseFloat(fields[5]) : 0;
        const pitch     = fields.length > 6 ? parseFloat(fields[6]) : 0;
        const heading   = fields.length > 7 ? parseFloat(fields[7]) : 0;

        // Validation minimale
        if (!filename || isNaN(x) || isNaN(y)) {
            skipped++;
            continue;
        }

        // Normaliser le heading : la colonne [7] peut être en degrés signés (-180..180)
        // Pannellum attend un heading en degrés 0..360 (sens horaire depuis le Nord)
        const headingNorm = ((heading % 360) + 360) % 360;

        // Mapper vers la structure attendue par processCSVData() / detectColumns()
        // Note : dans le CSV MMS, Z (fields[4]) = altitude altimétrique en mètres
        // Ce n'est PAS un projectedZ — c'est la coordonnée altimétrique (Z altimétrique)
        result.push({
            // Nom de fichier — clé reconnue par detectColumns()
            file_name: filename,
            // Coordonnées projetées RGF93/CC — clés reconnues par detectColumns()
            projectedX: x,
            projectedY: y,
            // Z du CSV = altitude altimétrique (mètres) — mappé vers 'altitude'
            altitude: z,
            altitude_csv: z,
            // Orientation
            heading: headingNorm,
            // Champs supplémentaires conservés pour traçabilité
            roll:  isNaN(roll)  ? 0 : roll,
            pitch: isNaN(pitch) ? 0 : pitch
        });
    }

    if (skipped > 0) {
        console.warn(`⚠️ CSV MMS : ${skipped} ligne(s) ignorée(s) (valeurs invalides ou incomplètes)`);
    }
    console.log(`✅ CSV MMS parsé : ${result.length} panoramas`);
    return result;
}

/**
 * Parse un CSV classique avec en-tête.
 * Retourne un tableau d'objets dont les clés sont les noms de colonnes.
 *
 * @param {string[]} lines — lignes non-vides (ligne 0 = en-tête)
 * @param {string}   sep   — séparateur
 * @returns {Array<Object>}
 */
function parseCSVWithHeader(lines, sep) {
    const headers = lines[0].split(sep).map(h => h.trim());
    const result  = [];

    for (let i = 1; i < lines.length; i++) {
        const fields = lines[i].split(sep);
        if (fields.length < headers.length) continue;

        const obj = {};
        headers.forEach((h, idx) => {
            obj[h] = fields[idx]?.trim() ?? '';
        });
        result.push(obj);
    }

    console.log(`✅ CSV avec en-tête parsé : ${result.length} lignes`);
    return result;
}

/**
 * Lit un fichier JSON et valide sa structure minimale.
 *
 * Format attendu (format de sortie de la chaîne de traitement MMS) :
 * {
 *   "panoramas": [
 *     {
 *       "id": "...",          // nom du fichier image (avec extension)
 *       "lat": 43.91,         // latitude WGS84 (degrés décimaux)
 *       "lng": 0.649,         // longitude WGS84 (degrés décimaux)
 *       "x": 1511193.903,     // coordonnée X en RGF93/CC43
 *       "y": 3192770.376,     // coordonnée Y en RGF93/CC43
 *       "altitude_csv": 126.206, // altitude en mètres (NGF-IGN69 ou ellipsoïdal)
 *       "image": "...",       // nom du fichier image (alias de id)
 *       "buildingName": "...",// groupe/bâtiment
 *       "z": 0,               // Z relatif (souvent 0)
 *       "globalOrientation": {
 *         "globalYaw": 1.29,   // cap initial en radians
 *         "globalPitch": -0.08,
 *         "globalRoll": 0.018
 *       },
 *       "hotspots": [         // liens vers panoramas voisins
 *         { "target": "...", "yaw": 2.63, "pitch": -0.002 }
 *       ]
 *     }
 *   ]
 * }
 *
 * @param {File} file
 * @returns {Promise<Object>}
 */
async function readJSONFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = (e) => {
            try {
                const parsed = JSON.parse(e.target.result);

                // Validation structure minimale
                if (!parsed.panoramas || !Array.isArray(parsed.panoramas)) {
                    reject(new Error('JSON invalide : propriété "panoramas" manquante ou non-tableau'));
                    return;
                }

                if (parsed.panoramas.length === 0) {
                    reject(new Error('JSON valide mais aucun panorama trouvé'));
                    return;
                }

                console.log('📊 JSON — premier panorama:', JSON.stringify(parsed.panoramas[0], null, 2));
                resolve(parsed);
            } catch (error) {
                reject(new Error('Erreur de parsing JSON: ' + error.message));
            }
        };

        reader.onerror = () => reject(new Error('Erreur de lecture du fichier JSON'));
        reader.readAsText(file, 'UTF-8');
    });
}

// ============================================================
// UTILITAIRES
// ============================================================

function normalizeFileName(filename) {
    if (!filename) return '';
    return filename.replace(/\.(jpg|jpeg|png|gif|webp)$/i, '').toLowerCase().trim();
}

// ============================================================
// INDEX DE CORRESPONDANCE CSV ↔ IMAGES
// ============================================================

/**
 * Construit l'index d'images disponibles à partir de la liste des fichiers
 * sélectionnés par l'utilisateur.
 *
 * Trois niveaux de clé sont indexés pour absorber les variations de nommage :
 *   1. Nom exact         : "Photo_000001.jpg"
 *   2. Nom sans extension: "Photo_000001"
 *   3. Nom normalisé     : "photo_000001"  (minuscules + sans ext)
 *
 * Complexité : O(n) en construction, O(1) en recherche.
 *
 * @param {File[]} files — tableau de fichiers image sélectionnés
 */
function buildImageIndex(files) {
    imageIndex.byExactName.clear();
    imageIndex.byNormalized.clear();
    imageIndex.byNameNoExt.clear();

    for (const file of files) {
        const name      = file.name;
        const noExt     = name.replace(/\.(jpg|jpeg|png|gif|webp)$/i, '');
        const normalized = noExt.toLowerCase().trim();

        imageIndex.byExactName.add(name);
        imageIndex.byNameNoExt.add(noExt);
        imageIndex.byNormalized.add(normalized);
    }

    imageIndex.ready = true;
    console.log(`🗂️ Index images construit : ${imageIndex.byExactName.size} fichiers`);
}

/**
 * Vérifie si un nom de panorama (issu du CSV ou du JSON) possède une image
 * correspondante dans le dossier sélectionné.
 *
 * La correspondance est tentée dans cet ordre (court-circuit dès le premier match) :
 *   1. Nom exact (casse respectée)
 *   2. Nom sans extension (casse respectée)
 *   3. Nom normalisé (minuscules, sans extension)
 *
 * @param {string} filename — nom de fichier à tester
 * @returns {boolean}
 */
function imageHasMatch(filename) {
    if (!filename || !imageIndex.ready) return false;

    // Niveau 1 — nom exact
    if (imageIndex.byExactName.has(filename)) return true;

    // Niveau 2 — sans extension (casse originale)
    const noExt = filename.replace(/\.(jpg|jpeg|png|gif|webp)$/i, '');
    if (imageIndex.byNameNoExt.has(noExt)) return true;

    // Niveau 3 — normalisé (minuscules + sans extension)
    if (imageIndex.byNormalized.has(noExt.toLowerCase().trim())) return true;

    return false;
}

/**
 * Filtre un objet platformData pour ne conserver que les panoramas
 * ayant une image réellement disponible.
 *
 * Comportement :
 *   - Parcourt panoramas[] et supprime les entrées sans image correspondante.
 *   - Produit un rapport de matching détaillé (console + retour fonction).
 *
 * Performance : O(p) où p = nombre total de panoramas (pas de boucle imbriquée
 * sur les images grâce à imageIndex).
 *
 * @param {{ panoramas: Array }} platformData — données brutes
 * @returns {{ panoramas: Array, report: Object }}
 *          Le rapport contient : { total, matched, missing, missingList }
 */
function filterByAvailableImages(platformData) {
    // Si l'index n'est pas prêt (aucune image chargée), on passe sans filtrer
    if (!imageIndex.ready || imageIndex.byExactName.size === 0) {
        console.warn('⚠️ filterByAvailableImages : index vide, filtrage ignoré');
        return { ...platformData, report: { total: 0, matched: 0, missing: 0, missingList: [] } };
    }

    const report = {
        total:       0,   // panoramas dans le CSV/JSON
        matched:     0,   // panoramas avec image trouvée
        missing:     0,   // panoramas sans image
        missingList: []   // noms des panoramas orphelins (limité à 200 pour les logs)
    };

    const filteredPanoramas = [];

    // ---- Parcourir panoramas[] et filtrer ----
    for (const pano of platformData.panoramas) {
        report.total++;

        if (imageHasMatch(pano.filename)) {
            filteredPanoramas.push(pano);
            report.matched++;
        } else {
            report.missing++;
            if (report.missingList.length < 200) {
                report.missingList.push(pano.filename);
            }
        }
    }

    // ---- Log détaillé ----
    const matchRate = report.total > 0
        ? ((report.matched / report.total) * 100).toFixed(1)
        : '0.0';

    console.group('🔍 Rapport de matching CSV ↔ Images');
    console.log(`  Total CSV/JSON  : ${report.total}`);
    console.log(`  Avec image      : ${report.matched} (${matchRate} %)`);
    console.log(`  Sans image      : ${report.missing}`);
    if (report.missing > 0) {
        console.warn(`  ⚠️ Panoramas orphelins (${Math.min(report.missing, 200)} affichés) :`);
        report.missingList.forEach(name => console.warn('    ✗', name));
        if (report.missing > 200) {
            console.warn(`    … et ${report.missing - 200} autres non affichés.`);
        }
    }
    console.log(`  Panoramas conservés : ${filteredPanoramas.length} / ${report.total}`);
    console.groupEnd();

    return {
        panoramas: filteredPanoramas,
        report
    };
}

// ============================================================
// GÉNÉRATION DE LA PLATEFORME — POINT D'ENTRÉE PRINCIPAL
// ============================================================

/**
 * Orchestre la génération de la plateforme :
 *  1. Détecte le format source (CSV ou JSON) et parse les données en format plat
 *  2. Filtre les panoramas sans image disponible (matching CSV/JSON ↔ images)
 *  3. Construit les URLs des images (uniquement les panoramas retenus)
 *  4. Affiche le rapport de matching dans l'interface
 *  5. Charge le nuage de points si fourni
 *  6. Lance l'application principale
 */
async function generatePlatform() {
    showLoading('🚀 Génération de la plateforme...');

    try {
        // ── Étape 1 : Parsing des données source → format plat ────────────
        let platformDataRaw;

        if (uploadedData.sourceType === 'json') {
            console.log('🔀 Pipeline : JSON → format interne plat');
            platformDataRaw = processJSONData(uploadedData.json);
        } else {
            console.log('🔀 Pipeline : CSV → format interne plat');
            platformDataRaw = processCSVData(uploadedData.csv);
        }

        if (!platformDataRaw.panoramas || platformDataRaw.panoramas.length === 0) {
            throw new Error('Aucun panorama valide trouvé dans le fichier de données');
        }

        console.log(`📦 Données brutes : ${platformDataRaw.panoramas.length} panoramas`);

        // ── Étape 2 : Filtrage par images disponibles ──────────────────────
        showLoading('🔍 Correspondance CSV/JSON ↔ images...');

        const platformData = filterByAvailableImages(platformDataRaw);
        const { report } = platformData;

        if (!platformData.panoramas || platformData.panoramas.length === 0) {
            throw new Error(
                'Aucun panorama ne correspond aux images chargées.\n' +
                `• CSV/JSON : ${report.total} panoramas\n` +
                `• Images disponibles : ${imageIndex.byExactName.size}\n` +
                'Vérifiez que les noms de fichiers correspondent.'
            );
        }

        // ── Étape 3 : Construction de la table nom → URL blob ─────────────
        // La clé PRINCIPALE est le nom exact du fichier image.
        // Des alias (sans extension, minuscules, normalisé) sont aussi indexés
        // pour absorber les petites différences de casse ou d'extension.
        showLoading('🖼️ Préparation des images...');

        const imageUrls = {};
        // Construire un Map<filename→File> pour accès O(1)
        const fileMap = new Map();
        uploadedData.images.forEach(file => { fileMap.set(file.name, file); });

        uploadedData.images.forEach(file => {
            const url            = URL.createObjectURL(file);
            const originalName   = file.name;
            const nameWithoutExt = originalName.replace(/\.(jpg|jpeg|png|gif|webp)$/i, '');
            const normalizedName = nameWithoutExt.toLowerCase().trim();

            // Clé 1 : nom exact (ex: "Gnss13_MultiCams_000005.jpg")
            imageUrls[originalName]               = url;
            // Clé 2 : sans extension (ex: "Gnss13_MultiCams_000005")
            imageUrls[nameWithoutExt]             = url;
            // Clé 3 : minuscules exact (ex: "gnss13_multicams_000005.jpg")
            imageUrls[originalName.toLowerCase()] = url;
            // Clé 4 : normalisé (ex: "gnss13_multicams_000005")
            imageUrls[normalizedName]             = url;
        });

        window.appPlatformData = platformData;
        window.appImageUrls    = imageUrls;

        // ── Étape 4 : Rapport de matching affiché dans l'interface ────────
        showMatchReport(report);

        // ── Étape 5 : Nuage de points (optionnel) ─────────────────────────
        if (uploadedData.pointcloud) {
            showLoading('☁️ Chargement du nuage de points...');
            const pcUrl = URL.createObjectURL(uploadedData.pointcloud);
            window.appPointcloudUrl  = pcUrl;
            window.appPointcloudName = uploadedData.pointcloud.name;

            try {
                const pointCloudData = await parsePointCloudFile(uploadedData.pointcloud);
                window.appPointcloudData = pointCloudData;
                console.log(`☁️ ${pointCloudData.length} points chargés`);
            } catch (err) {
                console.warn('Erreur parsing nuage de points:', err);
            }
        }

        // ── Étape 6 : Lancement de l'application ──────────────────────────
        document.getElementById('upload-screen').style.display = 'none';
        document.getElementById('main-app').style.display = 'flex';

        setTimeout(() => {
            initializeApp(platformData, imageUrls);
            hideLoading();
        }, 500);

    } catch (error) {
        hideLoading();
        alert('Erreur lors de la génération :\n' + error.message);
        console.error(error);
    }
}

// ============================================================
// RAPPORT DE MATCHING — INTERFACE UTILISATEUR
// ============================================================

/**
 * Affiche le résultat du matching CSV ↔ images dans l'interface
 * (bannière informative non bloquante).
 *
 * La bannière est insérée dans l'écran d'upload et reste visible
 * jusqu'au passage à l'application principale.
 *
 * @param {{ total, matched, missing, missingList }} report
 */
function showMatchReport(report) {
    // Supprimer une bannière éventuelle précédente
    document.getElementById('match-report-banner')?.remove();

    if (report.total === 0) return;

    const matchRate = ((report.matched / report.total) * 100).toFixed(1);
    const hasMissing = report.missing > 0;

    // Construire la liste des noms orphelins (max 10 en UI, tout dans la console)
    const previewList = report.missingList.slice(0, 10);
    const extraCount  = report.missing - previewList.length;

    const missingHTML = hasMissing ? `
        <details class="match-report-details">
            <summary>⚠️ ${report.missing} panorama(s) sans image — cliquez pour voir</summary>
            <ul class="match-report-missing-list">
                ${previewList.map(n => `<li>${n}</li>`).join('')}
                ${extraCount > 0 ? `<li><em>… et ${extraCount} autres (voir console)</em></li>` : ''}
            </ul>
        </details>
    ` : '';

    const banner = document.createElement('div');
    banner.id = 'match-report-banner';
    banner.className = hasMissing ? 'match-report-banner warning' : 'match-report-banner ok';
    banner.innerHTML = `
        <div class="match-report-header">
            <span class="match-report-icon">${hasMissing ? '⚠️' : '✅'}</span>
            <span class="match-report-title">Correspondance données ↔ Images</span>
            <button class="match-report-close" onclick="this.parentElement.parentElement.remove()">✕</button>
        </div>
        <div class="match-report-stats">
            <span class="match-stat ok">✅ ${report.matched} panoramas chargés</span>
            ${hasMissing ? `<span class="match-stat warn">⚠️ ${report.missing} ignorés</span>` : ''}
            <span class="match-stat rate">${matchRate} % de correspondance</span>
        </div>
        ${missingHTML}
    `;

    // Injecter les styles CSS (une seule fois)
    injectMatchReportStyles();

    // Insérer dans l'écran d'upload (sous les boutons)
    const uploadScreen = document.getElementById('upload-screen');
    if (uploadScreen) {
        uploadScreen.appendChild(banner);
    } else {
        // Fallback : insérer au début de main-app
        document.body.appendChild(banner);
    }
}

/**
 * Injecte une seule fois les styles de la bannière de matching.
 */
function injectMatchReportStyles() {
    if (document.getElementById('match-report-styles')) return;

    const style = document.createElement('style');
    style.id = 'match-report-styles';
    style.textContent = `
        /* ── Bannière de rapport de matching ── */
        .match-report-banner {
            position: fixed;
            bottom: 20px;
            right: 20px;
            max-width: 420px;
            background: #1e2330;
            border-radius: 10px;
            padding: 14px 16px;
            box-shadow: 0 4px 20px rgba(0,0,0,0.5);
            z-index: 9999;
            font-size: 13px;
            color: #e0e4f0;
            border-left: 4px solid #2ecc71;
            animation: slideInRight 0.3s ease;
        }
        .match-report-banner.warning {
            border-left-color: #f39c12;
        }
        @keyframes slideInRight {
            from { transform: translateX(120%); opacity: 0; }
            to   { transform: translateX(0);   opacity: 1; }
        }
        .match-report-header {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-bottom: 8px;
        }
        .match-report-icon { font-size: 16px; }
        .match-report-title {
            font-weight: bold;
            flex: 1;
            color: #ffffff;
        }
        .match-report-close {
            background: none;
            border: none;
            color: #888;
            cursor: pointer;
            font-size: 14px;
            padding: 0 2px;
            line-height: 1;
        }
        .match-report-close:hover { color: #fff; }
        .match-report-stats {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            margin-bottom: 6px;
        }
        .match-stat {
            padding: 3px 8px;
            border-radius: 12px;
            font-size: 12px;
            font-weight: 600;
        }
        .match-stat.ok   { background: rgba(46,204,113,0.15); color: #2ecc71; }
        .match-stat.warn { background: rgba(243,156,18,0.15);  color: #f39c12; }
        .match-stat.rate { background: rgba(52,152,219,0.15);  color: #3498db; }
        .match-report-details {
            margin-top: 8px;
            border-top: 1px solid rgba(255,255,255,0.1);
            padding-top: 8px;
        }
        .match-report-details summary {
            cursor: pointer;
            color: #f39c12;
            font-size: 12px;
            user-select: none;
        }
        .match-report-missing-list {
            margin: 8px 0 0 16px;
            padding: 0;
            list-style: disc;
            font-size: 11px;
            color: #aaa;
            max-height: 160px;
            overflow-y: auto;
            line-height: 1.8;
        }
        .match-report-missing-list li { word-break: break-all; }
    `;
    document.head.appendChild(style);
}

// ============================================================
// PARSEURS DU NUAGE DE POINTS
// ============================================================

async function parsePointCloudFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = (e) => {
            try {
                const text = e.target.result;
                const extension = file.name.split('.').pop().toLowerCase();
                let points = [];

                switch (extension) {
                    case 'xyz':
                    case 'pts':
                        points = parseXYZ(text);
                        break;
                    case 'ply':
                        points = parsePLY(text);
                        break;
                    default:
                        reject(new Error('Format non supporté: ' + extension));
                        return;
                }

                resolve(points);
            } catch (error) {
                reject(error);
            }
        };

        reader.onerror = () => reject(new Error('Erreur de lecture'));
        reader.readAsText(file);
    });
}

function parseXYZ(text) {
    const lines = text.trim().split('\n');
    const points = [];

    for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 3) {
            const x = parseFloat(parts[0]);
            const y = parseFloat(parts[1]);
            const z = parseFloat(parts[2]);

            if (!isNaN(x) && !isNaN(y) && !isNaN(z)) {
                points.push({ x, y, z });
            }
        }
    }

    return points;
}

function parsePLY(text) {
    const lines = text.split('\n');
    const points = [];
    let headerEnded = false;
    let vertexCount = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();

        if (!headerEnded) {
            if (line.startsWith('element vertex')) {
                vertexCount = parseInt(line.split(' ')[2]);
            }
            if (line === 'end_header') {
                headerEnded = true;
            }
            continue;
        }

        const parts = line.split(/\s+/);
        if (parts.length >= 3) {
            const x = parseFloat(parts[0]);
            const y = parseFloat(parts[1]);
            const z = parseFloat(parts[2]);

            if (!isNaN(x) && !isNaN(y) && !isNaN(z)) {
                points.push({ x, y, z });
            }
        }

        if (points.length >= vertexCount) break;
    }

    return points;
}

// ============================================================
// ============================================================
// COUCHE D'ABSTRACTION — FORMAT INTERNE
// ============================================================
// ============================================================
//
// Toutes les sources (CSV, JSON) sont converties vers la même
// structure interne PLATE (une entrée = un panorama) :
//
// platformData = {
//   panoramas: [
//     {
//       filename: string,       // nom du fichier image
//       lat: number,            // latitude WGS84 (degrés décimaux) — affichage Leaflet
//       lon: number,            // longitude WGS84 (degrés décimaux) — affichage Leaflet
//       x: number,              // X en RGF93/CC (mètres) — calculs distance/position 3D
//       y: number,              // Y en RGF93/CC (mètres) — calculs distance/position 3D
//       z: number,              // = altitude_csv (mètres) — coordonnée Z pour calculs 3D
//       altitude_csv: number,   // altitude altimétrique (mètres) — source primaire du JSON
//       altitude: number,       // alias de altitude_csv
//       floor: number,          // numéro d'étage (entier) — filtrage par niveau (z du JSON)
//       heading: number,        // cap initial (degrés, 0=Nord)
//       globalPitch: number,    // inclinaison verticale (degrés, converti depuis rad)
//       globalRoll: number,     // roulis (degrés, converti depuis rad)
//       roll: number,           // roulis capteur GNSS (degrés)
//       pitch: number,          // tangage capteur GNSS (degrés)
//       hotspots: Array         // liens vers voisins (optionnel, issu du JSON)
//     },
//     ...
//   ]
// }
//
// Zone CC inférée automatiquement (CC42-CC50) depuis les valeurs X/Y.
// DEFAULT_PLAN_EPSG = 3944 (CC44, latitude ~44°) utilisé en fallback.
//
// Avantages de ce format plat :
//   - Pas de notion de "station" (groupement artificiel)
//   - Navigation séquentielle directe par index dans le tableau
//   - Lookup O(1) possible via un Map<filename, index>
//   - Compatible avec l'ensemble de l'interface utilisateur
//
// ============================================================

// ============================================================
// PARSER JSON → FORMAT INTERNE
// ============================================================

/**
 * Transforme le JSON MMS en format interne plat de la plateforme.
 *
 * Règles de mapping :
 *   - id / image → filename
 *   - lat / lng   → lat / lon WGS84
 *   - x / y       → coordonnées RGF93/CC43 (si absentes, calculées depuis lat/lng)
 *   - altitude_csv → z / altitude
 *   - globalOrientation.globalYaw (radians) → heading (converti en degrés)
 *   - hotspots     → conservés tels quels
 *
 * @param {Object} jsonData — objet parsé depuis readJSONFile()
 * @returns {{ panoramas: Array }}
 */
function processJSONData(jsonData) {
    const panoramasList = [];
    let validCount = 0;
    let invalidCount = 0;

    jsonData.panoramas.forEach((pano, index) => {
        // ---- Récupération du nom de fichier ----
        const filename = String(pano.id || pano.image || '').trim();
        if (!filename) {
            console.warn(`JSON — entrée ${index} : id/image manquant, ignoré`);
            invalidCount++;
            return;
        }

        // ---- Coordonnées de base (WGS84 ou CC) ----
        const lat = parseFloat(pano.lat);
        const lon = parseFloat(pano.lng || pano.lon);
        const hasXY = pano.x != null && pano.y != null && !isNaN(parseFloat(pano.x));

        // Rejeter uniquement si ni lat/lon ni x/y sont présents
        if ((isNaN(lat) || isNaN(lon)) && !hasXY) {
            console.warn(`JSON — ${filename} : coordonnées manquantes (lat/lng et x/y absents), ignoré`);
            invalidCount++;
            return;
        }

        // ---- Coordonnées WGS84 pour la carte (lat/lon) et RGF93/CC pour les calculs 3D ----
        //
        // Stratégie :
        //   lat/lon WGS84 → utilisés DIRECTEMENT pour placer les marqueurs Leaflet.
        //                   Si présents dans le JSON, on les prend tels quels (aucune
        //                   reconversion qui pourrait introduire une erreur).
        //   x/y CC        → utilisés pour les calculs de distance et position 3D.
        //                   Si absents, calculés depuis lat/lon.
        //
        const hasLatLon = !isNaN(lat) && !isNaN(lon);
        let x, y, latFinal, lonFinal;

        if (hasLatLon && hasXY) {
            // Cas nominal JSON MMS : lat/lng WGS84 + x/y CC tous présents
            // → utiliser lat/lng directement pour la carte (pas de reconversion)
            // → utiliser x/y directement pour les calculs 3D
            latFinal = lat;
            lonFinal = lon;
            x = parseFloat(pano.x);
            y = parseFloat(pano.y);
        } else if (hasXY) {
            // Seulement x/y CC présents → inférer zone et calculer lat/lon
            x = parseFloat(pano.x);
            y = parseFloat(pano.y);
            const ccParams = inferCCZoneFromXY(x, y);
            const wgs84 = lambertCCToWGS84(x, y, ccParams);
            latFinal = wgs84.lat;
            lonFinal = wgs84.lon;
        } else {
            // Seulement lat/lon présents → calculer x/y avec CC44 par défaut
            latFinal = lat;
            lonFinal = lon;
            const cc = wgs84ToLambertCC(lat, lon, CC44_PARAMS);
            x = cc.x;
            y = cc.y;
        }

        // ---- Altitude (altitude_csv = Z altimétrique, z = numéro d'étage) ----
        // Dans le JSON MMS : altitude_csv contient l'altitude réelle en mètres
        // Le champ z est le numéro d'étage (entier, usage filtrage par niveau)
        const altitude = parseFloat(pano.altitude_csv != null ? pano.altitude_csv : (pano.altitude || 0));
        const floor = pano.z != null ? parseInt(pano.z) : 0;   // numéro d'étage

        // ---- Cap (heading) ----
        // globalYaw est en radians dans le JSON → conversion en degrés
        let heading = 0;
        let globalPitch = 0;
        let globalRoll = 0;
        if (pano.globalOrientation) {
            if (pano.globalOrientation.globalYaw != null) {
                heading = pano.globalOrientation.globalYaw * (180 / Math.PI);
            }
            if (pano.globalOrientation.globalPitch != null) {
                globalPitch = pano.globalOrientation.globalPitch * (180 / Math.PI);
            }
            if (pano.globalOrientation.globalRoll != null) {
                globalRoll = pano.globalOrientation.globalRoll * (180 / Math.PI);
            }
        }
        // Normaliser dans [0, 360)
        heading = ((heading % 360) + 360) % 360;

        // ---- Hotspots (liens de navigation) ----
        const hotspots = Array.isArray(pano.hotspots) ? pano.hotspots : [];

        panoramasList.push({
            filename,
            lat:     latFinal,
            lon:     lonFinal,
            x,               // RGF93/CC (mètres)
            y,               // RGF93/CC (mètres)
            z:       altitude,   // altitude altimétrique (mètres) — pour calculs 3D
            altitude_csv: altitude,
            floor,           // numéro d'étage (filtrage par niveau)
            altitude: altitude,
            heading,
            globalPitch,
            globalRoll,
            roll:     0,
            pitch:    0,
            hotspots
        });

        validCount++;
    });

    // Conserver l'ordre original du JSON (ordre d'acquisition défini par le fichier)
    // Ne PAS trier : le JSON est déjà ordonné et les hotspots référencent des voisins
    // dans cet ordre précis. Un tri alphabétique casserait les relations de voisinage.

    console.log(`✅ JSON traité — valides: ${validCount}, invalides: ${invalidCount}`);
    console.log(`📊 ${panoramasList.length} panoramas (format plat, ordre JSON conservé)`);

    return { panoramas: panoramasList };
}

// ============================================================
// PARSER CSV → FORMAT INTERNE
// ============================================================

/**
 * Transforme les données CSV/Excel (tableau d'objets XLSX) en format interne plat.
 *
 * Deux sous-formats supportés :
 *
 * A) Nouveau format CSV (séparateur point-virgule, sans en-tête colonnes nommées)
 *    Exemple : "id_A;id_B;distance"
 *    → ce format ne contient pas de coordonnées directement ; il est utilisé
 *      pour les graphes de voisinage.
 *
 * B) CSV classique avec en-têtes (Lambert CC43 ou WGS84)
 *    → rétrocompatible avec l'ancienne implémentation
 *
 * @param {Array<Object>} csvData — tableau retourné par readExcelCSV()
 * @returns {{ panoramas: Array }}
 */
function processCSVData(csvData) {
    const panoramasList = [];

    const allColumns = Object.keys(csvData[0] || {});
    console.log('📋 Toutes les colonnes:', allColumns);

    // --- Détection du nouveau format CSV sans en-tête nommé ---
    if (isNewCSVFormat(allColumns, csvData)) {
        console.log('🆕 Nouveau format CSV détecté (graphe de voisinage sans coordonnées)');
        return processNewCSVFormat(csvData, allColumns);
    }

    // --- Format CSV classique avec en-têtes ---
    const columnMapping = detectColumns(allColumns);
    console.log('🔍 Mapping des colonnes:', columnMapping);

    if (!columnMapping.filename) {
        throw new Error('Colonne file_name non trouvée. Colonnes: ' + allColumns.join(', '));
    }

    const hasProjected = columnMapping.projectedX && columnMapping.projectedY;
    const hasLatLon    = columnMapping.lat && columnMapping.lon;

    if (!hasProjected && !hasLatLon) {
        throw new Error('Colonnes de coordonnées non trouvées. Vérifiez le format du fichier.');
    }

    console.log(`🌍 Coordonnées projetées: ${hasProjected ? 'OUI' : 'NON'}`);
    console.log(`🌍 Coordonnées lat/lon:   ${hasLatLon ? 'OUI' : 'NON'}`);

    let validRows = 0;
    let invalidRows = 0;

    csvData.forEach((row, index) => {
        const fileName = row[columnMapping.filename];
        if (!fileName) {
            invalidRows++;
            return;
        }

        let lat, lon, x, y, z, heading;

        let altitude = 0;

        if (hasProjected) {
            x = parseFloat(row[columnMapping.projectedX]);
            y = parseFloat(row[columnMapping.projectedY]);

            if (isNaN(x) || isNaN(y)) {
                console.warn(`Ligne ${index + 1}: projectedX/Y invalides`, row);
                invalidRows++;
                return;
            }

            // Altitude : Z du CSV MMS = altitude altimétrique (mètres)
            if (columnMapping.projectedZ) {
                altitude = parseFloat(row[columnMapping.projectedZ]) || 0;
            } else if (columnMapping.alt) {
                altitude = parseFloat(row[columnMapping.alt]) || 0;
            }

            if (hasLatLon) {
                // lat/lon WGS84 présents → les utiliser directement pour la carte
                lat = parseFloat(row[columnMapping.lat]);
                lon = parseFloat(row[columnMapping.lon]);
            } else {
                // Inférer la zone CC automatiquement depuis X/Y → calculer lat/lon
                const ccParams = inferCCZoneFromXY(x, y);
                const wgs84 = lambertCCToWGS84(x, y, ccParams);
                lat = wgs84.lat;
                lon = wgs84.lon;
            }
        } else {
            // Seulement lat/lon → utiliser directement pour la carte, calculer x/y
            lat = parseFloat(row[columnMapping.lat]);
            lon = parseFloat(row[columnMapping.lon]);
            altitude = columnMapping.alt ? parseFloat(row[columnMapping.alt]) || 0 : 0;

            if (isNaN(lat) || isNaN(lon)) {
                invalidRows++;
                return;
            }

            // Utiliser CC44 par défaut (DEFAULT_PLAN_EPSG = 3944)
            const cc = wgs84ToLambertCC(lat, lon, CC44_PARAMS);
            x = cc.x;
            y = cc.y;
        }

        if (columnMapping.altitudeEllipsoidal) {
            altitude = parseFloat(row[columnMapping.altitudeEllipsoidal]) || altitude;
        }

        heading = columnMapping.heading ? parseFloat(row[columnMapping.heading]) || 0 : 0;
        // Normaliser dans [0, 360)
        heading = ((heading % 360) + 360) % 360;

        panoramasList.push({
            filename: String(fileName).trim(),
            lat,
            lon,
            x,               // RGF93/CC (mètres)
            y,               // RGF93/CC (mètres)
            z:        altitude,  // altitude altimétrique (mètres) — pour calculs 3D
            altitude_csv: altitude,
            floor:    0,         // numéro d'étage non disponible dans CSV
            altitude: altitude,
            heading,
            globalPitch: 0,
            globalRoll:  0,
            roll:     0,
            pitch:    0,
            hotspots: []
        });

        validRows++;
    });

    // Trier par nom de fichier (ordre d'acquisition)
    panoramasList.sort((a, b) => a.filename.localeCompare(b.filename, undefined, { numeric: true }));

    console.log(`✅ CSV traité — valides: ${validRows}, invalides: ${invalidRows}`);
    console.log(`📊 ${panoramasList.length} panoramas (format plat)`);

    return { panoramas: panoramasList };
}

// ============================================================
// DÉTECTION ET TRAITEMENT DU NOUVEAU FORMAT CSV (GRAPHE)
// ============================================================

/**
 * Détecte si le CSV correspond au nouveau format graphe de voisinage.
 * Critère : la première clé de la première ligne ressemble à un identifiant
 * de panorama MMS (contient des chiffres consécutifs ou "multicams").
 *
 * @param {string[]} columns
 * @param {Array<Object>} data
 * @returns {boolean}
 */
function isNewCSVFormat(columns, data) {
    if (columns.length === 0) return false;
    const firstKey = columns[0].toLowerCase();
    // Le premier "en-tête" du nouveau CSV est en fait la première valeur
    // de la première ligne (XLSX l'a promu comme nom de colonne)
    return (
        firstKey.includes('multicams') ||
        /\d{8}_\d{6}/.test(firstKey) ||  // horodatage type 20260120_134820
        /merged_/.test(firstKey) ||
        /gnss\d/.test(firstKey)
    );
}

/**
 * Traite le nouveau format CSV de graphe de voisinage.
 * Ce format décrit des arêtes entre panoramas (id_source;id_cible;poids).
 * Il ne contient pas de coordonnées, donc on génère des panoramas-squelettes
 * avec les IDs uniquement. Les coordonnées réelles devront provenir d'un JSON.
 *
 * @param {Array<Object>} data
 * @param {string[]} columns
 * @returns {{ panoramas: Array }}
 */
function processNewCSVFormat(data, columns) {
    console.warn(
        '⚠️ Le nouveau CSV ne contient que des liens de voisinage (graphe), ' +
        'pas de coordonnées. Chargez également un fichier JSON pour les positions.'
    );

    const nodeSet = new Set();
    const edges = [];

    data.forEach(row => {
        const vals = Object.values(row);
        if (vals.length >= 2) {
            const src = String(vals[0]).trim();
            const tgt = String(vals[1]).trim();
            const dist = parseFloat(vals[2]) || 0;
            if (src) nodeSet.add(src);
            if (tgt) nodeSet.add(tgt);
            edges.push({ src, tgt, dist });
        }
    });

    // Exposer le graphe globalement pour usage futur (navigation automatique)
    window.appNeighborGraph = edges;
    console.log(`🔗 Graphe de voisinage : ${nodeSet.size} nœuds, ${edges.length} arêtes`);

    // Créer des panoramas-squelettes sans coordonnées
    const panoramasList = [];
    nodeSet.forEach((nodeId) => {
        panoramasList.push({
            filename: nodeId.includes('.') ? nodeId : (nodeId + '.jpg'),
            lat: NaN,
            lon: NaN,
            x: 0,
            y: 0,
            z: 0,
            altitude: 0,
            heading: 0,
            roll: 0,
            pitch: 0,
            hotspots: []
        });
    });

    // Trier par nom de fichier
    panoramasList.sort((a, b) => a.filename.localeCompare(b.filename, undefined, { numeric: true }));

    return { panoramas: panoramasList };
}

// ============================================================
// NOTE : buildStationsSummary() supprimée — le format interne
// est désormais un tableau plat { panoramas: [...] }.
// Chaque parseur (processJSONData, processCSVData) retourne
// directement ce format plat, trié par nom de fichier.
// ============================================================

// ============================================================
// DÉTECTION AUTOMATIQUE DES COLONNES CSV CLASSIQUE
// ============================================================

function detectColumns(columns) {
    const mapping = {
        filename: null,
        lat: null,
        lon: null,
        projectedX: null,
        projectedY: null,
        projectedZ: null,
        alt: null,
        altitudeEllipsoidal: null,
        heading: null
    };

    columns.forEach(col => {
        const colLower = col.toLowerCase();

        if (colLower.includes('file_name') || colLower.includes('filename')) {
            mapping.filename = col;
        }

        if (colLower.includes('latitude') && !colLower.includes('projected')) {
            mapping.lat = col;
        }

        if (colLower.includes('longitude') && !colLower.includes('projected')) {
            mapping.lon = col;
        }

        // ProjectedX (Lambert X) — prioritaire sur "x" générique
        if (colLower.includes('projectedx') || colLower === 'x[m]' || colLower === 'x') {
            mapping.projectedX = col;
        }

        if (colLower.includes('projectedy') || colLower === 'y[m]' || colLower === 'y') {
            mapping.projectedY = col;
        }

        // projectedZ n'existe pas dans le CSV MMS : Z = altitude altimétrique
        if (colLower.includes('projectedz') || colLower === 'z[m]') {
            mapping.projectedZ = col;
        }

        // Z brut du CSV MMS (colonne altitude altimétrique, pas numéro d'étage)
        if (colLower === 'z' || colLower === 'altitude' || colLower === 'altitude_csv') {
            mapping.alt = col;
        }

        if (colLower.includes('altitude_ellipsoidal') || colLower.includes('altitude[m]')) {
            mapping.altitudeEllipsoidal = col;
        }

        if (colLower.includes('heading')) {
            mapping.heading = col;
        }
    });

    return mapping;
}

// ============================================================
// ============================================================
// TRANSFORMATIONS DE COORDONNÉES
// ============================================================
// ============================================================
//
// Systèmes pris en charge :
//   - WGS84 (EPSG:4326)  : latitude/longitude degrés décimaux
//   - RGF93 / CC43 (EPSG:3943) : système principal de la plateforme
//   - RGF93 / CC44 (EPSG:3944) : supporté pour rétrocompatibilité
//
// Paramètres communs ellipsoïde GRS80 / WGS84 :
//   a = 6 378 137.0 m
//   e ≈ 0.0818191910428
//
// Paramètres Lambert CC (zones 42–50) :
//   lon0 = 3° E (méridien central commun)
//   xs   = 1 700 000 m (faux est commun)
//   ys   = 1 000 000 × (zone - 1) + 200 000 m  (faux nord spécifique)
//         CC43 → ys = 3 200 000 m (= 1 000 000 × 2 + 200 000)
//         CC44 → ys = 3 200 000 m (= 1 000 000 × 3 + 200 000 = 3 200 000)
//         (oui, CC43 et CC44 ont le même ys = 3 200 000)
//   n    = sin(lat0)
//   c    calculé via les équations de la projection
//
// ============================================================

// Paramètres ellipsoïde WGS84 / GRS80
const ELLIPSOID = {
    a: 6378137.0,
    e: 0.0818191910428,
    e2: 0.0818191910428 ** 2
};

// Méridien central commun à toutes les zones CC
const LON0_RAD = 3.0 * Math.PI / 180;

/**
 * Calcule les paramètres internes d'une projection Lambert CC
 * pour une latitude standard donnée (en degrés).
 *
 * @param {number} lat0Deg — latitude standard (ex: 43 pour CC43, 44 pour CC44)
 * @returns {{ n, c, R0, xs, ys }}
 */
function lambertCCParams(lat0Deg) {
    const { a, e } = ELLIPSOID;
    const lat0 = lat0Deg * Math.PI / 180;
    const sinLat0 = Math.sin(lat0);
    const cosLat0 = Math.cos(lat0);

    // Calcul de t0 (paramètre conforme à lat0)
    const t0 = Math.tan(Math.PI / 4 - lat0 / 2) /
               Math.pow((1 - e * sinLat0) / (1 + e * sinLat0), e / 2);

    // Grand rayon normal à la latitude standard
    const N0 = a / Math.sqrt(1 - e * e * sinLat0 * sinLat0);

    // Exposant de la projection (= sin(lat0) pour parallèle unique)
    const n = sinLat0;

    // Constante de projection
    const c = N0 * cosLat0 / n * Math.pow(t0, -n);

    // Rayon au méridien d'origine à lat0
    const R0 = c * Math.pow(t0, n);

    // Faux est commun à toutes les zones CC
    const xs = 1700000.0;
    // Faux nord propre à chaque zone : ys = lat0 * 1 000 000 + 200 000
    // CC42→ 42 200 000, CC43→ 43 200 000, CC44→ 44 200 000, …
    const ys = lat0Deg * 1000000.0 + 200000.0;

    return { n, c, R0, xs, ys };
}

// Pré-calculer les paramètres CC43 et CC44 au chargement
const CC43_PARAMS = lambertCCParams(43);
const CC44_PARAMS = lambertCCParams(44);

/**
 * Infère la zone Lambert CC (CC42–CC50) depuis les coordonnées X/Y projetées.
 * Teste chaque zone et choisit celle dont la back-projection donne
 * la latitude la plus proche de la latitude standard de la zone.
 * Défaut : CC44 (DEFAULT_PLAN_EPSG = 3944, lat ~44°).
 *
 * DOIT être déclarée APRÈS lambertCCParams, lambertCCToWGS84, CC43_PARAMS, CC44_PARAMS.
 *
 * @param {number} x — coordonnée X projetée (mètres)
 * @param {number} y — coordonnée Y projetée (mètres)
 * @returns {Object} paramètres CC (résultat de lambertCCParams)
 */
function inferCCZoneFromXY(x, y) {
    const zones = [42, 43, 44, 45, 46, 47, 48, 49, 50];
    let bestZone = 44;
    let bestDiff = Infinity;

    for (const zone of zones) {
        try {
            const params = lambertCCParams(zone);
            const wgs84  = lambertCCToWGS84(x, y, params);
            const diff   = Math.abs(wgs84.lat - zone);
            if (diff < bestDiff) {
                bestDiff = diff;
                bestZone = zone;
            }
        } catch (e) { /* ignorer */ }
    }

    if (bestDiff > 3) {
        console.warn(`⚠️ inferCCZoneFromXY: CC${bestZone} (écart ${bestDiff.toFixed(2)}°)`);
    } else {
        console.log(`🗺️ Zone CC inférée : CC${bestZone} (écart: ${bestDiff.toFixed(3)}°)`);
    }

    return lambertCCParams(bestZone);
}

/**
 * Fonction générique WGS84 → Lambert CC.
 *
 * @param {number} latDeg — latitude WGS84 (degrés)
 * @param {number} lonDeg — longitude WGS84 (degrés)
 * @param {{ n, c, R0, xs, ys }} params — paramètres de la zone CC
 * @returns {{ x: number, y: number }} — coordonnées projetées (mètres)
 */
function wgs84ToLambertCC(latDeg, lonDeg, params) {
    const { e } = ELLIPSOID;
    const { n, c, R0, xs, ys } = params;
    const lat = latDeg * Math.PI / 180;
    const lon = lonDeg * Math.PI / 180;
    const sinLat = Math.sin(lat);

    const t = Math.tan(Math.PI / 4 - lat / 2) /
              Math.pow((1 - e * sinLat) / (1 + e * sinLat), e / 2);
    const R = c * Math.pow(t, n);
    const theta = n * (lon - LON0_RAD);

    return {
        x: xs + R * Math.sin(theta),
        y: ys + R0 - R * Math.cos(theta)
    };
}

/**
 * Fonction générique Lambert CC → WGS84 (itération de Bowring).
 *
 * @param {number} x — coordonnée projetée X (mètres)
 * @param {number} y — coordonnée projetée Y (mètres)
 * @param {{ n, c, R0, xs, ys }} params
 * @returns {{ lat: number, lon: number }} — WGS84 degrés décimaux
 */
function lambertCCToWGS84(x, y, params) {
    const { e } = ELLIPSOID;
    const { n, c, R0, xs, ys } = params;

    const dx = x - xs;
    const dy = R0 - (y - ys);

    const R = Math.sqrt(dx * dx + dy * dy);
    const theta = Math.atan2(dx, dy);

    // Latitude isométrique
    const L = -Math.log(R / c) / n;

    const lonRad = theta / n + LON0_RAD;

    // Itération pour la latitude géographique (convergence ~1e-11 en < 10 tours)
    let lat = 2 * Math.atan(Math.exp(L)) - Math.PI / 2;
    for (let i = 0; i < 10; i++) {
        const sinLat = Math.sin(lat);
        const newLat = 2 * Math.atan(
            Math.pow((1 + e * sinLat) / (1 - e * sinLat), e / 2) * Math.exp(L)
        ) - Math.PI / 2;
        if (Math.abs(newLat - lat) < 1e-11) break;
        lat = newLat;
    }

    return {
        lat: lat * 180 / Math.PI,
        lon: lonRad * 180 / Math.PI
    };
}

// ---- API publique pour CC43 (système principal — EPSG:3943) ----

/** WGS84 → RGF93 / CC43 (EPSG:3943) */
function wgs84ToCC43(lat, lon) {
    return wgs84ToLambertCC(lat, lon, CC43_PARAMS);
}

/** RGF93 / CC43 → WGS84 */
function cc43ToWGS84(x, y) {
    return lambertCCToWGS84(x, y, CC43_PARAMS);
}

// Alias historique conservé pour compatibilité interne
function wgs84ToLambertCC43(lat, lon) { return wgs84ToCC43(lat, lon); }
function lambertCC43ToWGS84(x, y)     { return cc43ToWGS84(x, y); }

// ---- Rétrocompatibilité CC44 (EPSG:3944) ----

/** WGS84 → RGF93 / CC44 (EPSG:3944) — conservé pour rétrocompatibilité */
function wgs84ToCC44(lat, lon) {
    return wgs84ToLambertCC(lat, lon, CC44_PARAMS);
}

/** RGF93 / CC44 → WGS84 — conservé pour rétrocompatibilité */
function cc44ToWGS84(x, y) {
    return lambertCCToWGS84(x, y, CC44_PARAMS);
}

// ============================================================
// LOADING OVERLAY
// ============================================================

function showLoading(message = 'Chargement...') {
    let loading = document.getElementById('loading-indicator');
    if (!loading) {
        loading = document.createElement('div');
        loading.id = 'loading-indicator';
        loading.className = 'loading';
        document.body.appendChild(loading);
    }

    loading.innerHTML = `
        <div class="spinner"></div>
        <div>${message}</div>
    `;
    loading.style.display = 'flex';
}

function hideLoading() {
    const loading = document.getElementById('loading-indicator');
    if (loading) {
        loading.style.display = 'none';
    }
}
