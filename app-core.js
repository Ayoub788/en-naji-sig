
const GOOGLE_CLIENT_ID = "467796614097-uvm8pv3c1f81rgti1m3svsrdfh3hr9kp.apps.googleusercontent.com";
const DRIVE_SCOPES = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile";
const DRIVE_ROOT_NAME = "Naji_SIG_Cloud";

let map;
let basemaps = {};
let currentBasemapKey = "hybrid";

let gpsWatchId = null;
let userLocation = null;
let gpsMarker = null;
let gpsCircle = null;

let accessToken = null;
let tokenClient = null;
let isDemoMode = false;

let currentProject = null;
let pendingMediaFiles = [];
let localMediaPreviewMap = {};
let unsyncedOperationsCount = 0;

let isEditModeActive = false;
let activeEditLayerName = null;
let digitizingState = null;

let activeFormContext = null;
let activeAudioRecorder = null;
let activeAudioChunks = [];

// =========================================================================
// COMPTEUR D'IDENTIFIANT UNIQUE AUTO-INCRÉMENTÉ (JAMAIS DE DOUBLON)
// =========================================================================
function getAndIncrementNextId(layerName) {
  const lMeta = currentProject.schema.layers[layerName];
  if (!lMeta) return 1;
  const idField = lMeta.id_field || "id_objet";
  let nextId = parseInt(lMeta.next_id || 1, 10);

  const feats = (currentProject.geojsonData[layerName]?.features) || [];
  let maxId = 0;
  feats.forEach(f => {
    const val = parseInt(f.properties?.[idField], 10);
    if (!isNaN(val) && val > maxId) maxId = val;
  });

  if (nextId <= maxId) nextId = maxId + 1;

  // Incrément définitif : même après suppression, un ancien ID n'est jamais réutilisé
  lMeta.next_id = nextId + 1;
  return nextId;
}

// =========================================================================
// BASE DE DONNÉES LOCALE INDEXEDDB (ZÉRO PERTE DE DONNÉES HORS-LIGNE)
// =========================================================================
const IDB_NAME = "EN_NAJI_SIG_DB";
const IDB_STORE = "projects_cache";

function openLocalDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE, { keyPath: "name" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveProjectToIndexedDB() {
  if (!currentProject) return;
  try {
    const db = await openLocalDB();
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put({
      name: currentProject.name,
      folderId: currentProject.folderId,
      mediaFolderId: currentProject.mediaFolderId,
      schema: currentProject.schema,
      geojsonData: currentProject.geojsonData,
      layerFileIds: currentProject.layerFileIds,
      unsyncedOperationsCount,
      savedAt: Date.now()
    });
  } catch (_) {}
}

async function loadProjectFromIndexedDB(projectName) {
  try {
    const db = await openLocalDB();
    return new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(projectName);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (_) {
    return null;
  }
}

// =========================================================================
// INITIALISATION CARTE & PANNEAU COUCHES GAUCHE
// =========================================================================
window.addEventListener("DOMContentLoaded", () => {
  initMap();
  if (window.innerWidth <= 640) {
    toggleLeftLayersPanel(false);
  }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  const params = new URLSearchParams(window.location.search);
  if (params.get("demo") === "1") {
    loadDemoProject();
  }
});

function toggleLeftLayersPanel(open) {
  const panel = document.getElementById("left-layers-panel");
  const expandBtn = document.getElementById("btn-expand-layers");
  if (open) {
    panel.classList.remove("hidden");
    expandBtn.classList.add("hidden");
    document.body.classList.remove("layers-collapsed");
  } else {
    panel.classList.add("hidden");
    expandBtn.classList.remove("hidden");
    document.body.classList.add("layers-collapsed");
  }
}

function initMap() {
  map = L.map("map", { zoomControl: true, attributionControl: true }).setView([35.5785, -5.3684], 15);
  basemaps = {
    hybrid: L.tileLayer("https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}", { maxZoom: 21, attribution: "Google Hybride" }),
    satellite: L.tileLayer("https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}", { maxZoom: 21, attribution: "Google Satellite" }),
    osm: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" })
  };
  basemaps.hybrid.addTo(map);

  map.on("click", (e) => {
    if (typeof isMeasureActive !== "undefined" && isMeasureActive) {
      handleMeasureClick(e.latlng.lat, e.latlng.lng);
      return;
    }
    if (isEditModeActive && digitizingState) {
      handleMapTapForDigitizing(e.latlng.lat, e.latlng.lng);
    }
  });
}

function cycleBasemap() {
  const keys = Object.keys(basemaps);
  map.removeLayer(basemaps[currentBasemapKey]);
  currentBasemapKey = keys[(keys.indexOf(currentBasemapKey) + 1) % keys.length];
  basemaps[currentBasemapKey].addTo(map);
  showToast(`Fond de carte : ${currentBasemapKey.toUpperCase()}`, "globe");
}

function zoomToProjectExtent() {
  if (!currentProject) return;
  const bounds = L.latLngBounds([]);
  Object.values(currentProject.leafletLayers).forEach(lg => {
    if (lg && lg.getBounds && lg.getBounds().isValid()) bounds.extend(lg.getBounds());
  });
  if (bounds.isValid()) map.fitBounds(bounds, { padding: [55, 55] });
}

// =========================================================================
// GPS & GÉOLOCALISATION
// =========================================================================
function toggleGPS() {
  if (!navigator.geolocation) {
    showToast("GPS non supporté.", "warning");
    return;
  }
  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
    document.getElementById("gps-icon").className = "ph-bold ph-navigation-arrow text-xl text-sky-400";
    document.getElementById("gps-pill").classList.add("hidden");
    return;
  }
  document.getElementById("gps-icon").className = "ph-bold ph-navigation-arrow text-xl text-emerald-400 animate-pulse";
  document.getElementById("gps-pill").classList.remove("hidden");

  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      userLocation = { lat: latitude, lng: longitude, accuracy };
      document.getElementById("gps-coords-text").textContent = `${latitude.toFixed(5)}, ${longitude.toFixed(5)} (±${Math.round(accuracy)}m)`;

      if (!gpsMarker) {
        const pulseIcon = L.divIcon({ className: "", html: `<div class="gps-pulse"></div>`, iconSize: [20, 20], iconAnchor: [10, 10] });
        gpsMarker = L.marker([latitude, longitude], { icon: pulseIcon }).addTo(map);
        gpsCircle = L.circle([latitude, longitude], { radius: accuracy, color: "#0ea5e9", fillColor: "#0ea5e9", fillOpacity: 0.12, weight: 1 }).addTo(map);
        map.setView([latitude, longitude], 18);
      } else {
        gpsMarker.setLatLng([latitude, longitude]);
        gpsCircle.setLatLng([latitude, longitude]).setRadius(accuracy);
      }

      if (typeof handleGpsTrackPosition === "function") {
        handleGpsTrackPosition(latitude, longitude);
      }
    },
    (err) => showToast("GPS : " + err.message, "warning"),
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
  );
}

function capturePointAtCurrentGPS() {
  if (!currentProject) {
    showToast("Chargez d'abord un projet.", "warning");
    return;
  }
  const doCapture = (lat, lng) => {
    const layers = currentProject.schema.layers || {};
    const pointLayers = Object.keys(layers).filter(k => (layers[k].geometry || "Point").toLowerCase().includes("point"));
    const targetLayer = pointLayers[0] || Object.keys(layers)[0];
    if (!targetLayer) return;
    openFeatureModal({
      mode: "create",
      layerName: targetLayer,
      geometry: { type: "Point", coordinates: [Number(lng.toFixed(7)), Number(lat.toFixed(7))] },
      properties: {}
    });
  };
  if (userLocation) doCapture(userLocation.lat, userLocation.lng);
  else if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        userLocation = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
        map.setView([userLocation.lat, userLocation.lng], 18);
        doCapture(userLocation.lat, userLocation.lng);
      },
      () => showToast("Activez le GPS de votre téléphone.", "warning"),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }
}

// =========================================================================
// GOOGLE OAUTH2 + RENOUVELLEMENT AUTOMATIQUE TOKEN (FIX 401)
// =========================================================================
function openAuthModal() { document.getElementById("auth-modal").classList.remove("hidden"); }
function closeAuthModal() { document.getElementById("auth-modal").classList.add("hidden"); }
function closeProjectsModal() { document.getElementById("projects-modal").classList.add("hidden"); }

function handleProjectsButtonClick() {
  if (accessToken) {
    document.getElementById("projects-modal").classList.remove("hidden");
    fetchCloudProjects();
  } else openAuthModal();
}

function connectGoogleDrive() {
  if (!window.google || !google.accounts || !google.accounts.oauth2) {
    showToast("Module Google en chargement, réessayez.", "warning");
    return;
  }
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_CLIENT_ID,
    scope: DRIVE_SCOPES,
    callback: async (tokenResponse) => {
      if (tokenResponse.error) {
        showToast("Connexion annulée : " + tokenResponse.error, "warning");
        return;
      }
      accessToken = tokenResponse.access_token;
      isDemoMode = false;
      document.getElementById("badge-mode").textContent = "Cloud ✔";
      document.getElementById("badge-mode").className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 shrink-0";
      document.getElementById("auth-user-info").classList.remove("hidden");
      closeAuthModal();
      document.getElementById("projects-modal").classList.remove("hidden");
      await fetchCloudProjects();
    }
  });
  tokenClient.requestAccessToken({ prompt: "consent" });
}

async function driveFetch(url, options = {}, isRetry = false) {
  const headers = Object.assign({}, options.headers || {}, { Authorization: `Bearer ${accessToken}` });
  const res = await fetch(url, Object.assign({}, options, { headers }));

  if (res.status === 401 && !isRetry && tokenClient) {
    return new Promise((resolve, reject) => {
      const oldCallback = tokenClient.callback;
      tokenClient.callback = async (tokenResponse) => {
        tokenClient.callback = oldCallback;
        if (tokenResponse.error) {
          reject(new Error("Session expirée. Reconnectez-vous."));
          return;
        }
        accessToken = tokenResponse.access_token;
        try { resolve(await driveFetch(url, options, true)); } catch (err) { reject(err); }
      };
      tokenClient.requestAccessToken({ prompt: "" });
    });
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Drive API (${res.status}): ${errText}`);
  }
  return res;
}

async function fetchCloudProjects() {
  const listEl = document.getElementById("projects-list");
  listEl.innerHTML = `<p class="text-xs text-sky-400 text-center py-6 animate-pulse">Recherche dans Naji_SIG_Cloud...</p>`;
  try {
    const qRoot = encodeURIComponent(`name='${DRIVE_ROOT_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    const rootRes = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${qRoot}&fields=files(id,name)`);
    const rootData = await rootRes.json();
    if (!rootData.files || rootData.files.length === 0) {
      listEl.innerHTML = `<div class="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">Dossier <b>${DRIVE_ROOT_NAME}</b> introuvable.</div>`;
      return;
    }

    const rootId = rootData.files[0].id;
    const qProjs = encodeURIComponent(`'${rootId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    const projsRes = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${qProjs}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc`);
    const projsData = await projsRes.json();

    listEl.innerHTML = "";
    (projsData.files || []).forEach(folder => {
      const dt = new Date(folder.modifiedTime).toLocaleDateString("fr-FR");
      const card = document.createElement("button");
      card.className = "w-full p-3.5 rounded-2xl bg-slate-800/90 hover:bg-slate-800 border border-slate-700 flex items-center justify-between text-left";
      card.innerHTML = `
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center"><i class="ph-bold ph-map-trifold text-xl"></i></div>
          <div><p class="font-bold text-sm text-white">${folder.name}</p><p class="text-[11px] text-slate-400">Mis à jour : ${dt}</p></div>
        </div>
        <i class="ph-bold ph-caret-right text-slate-400"></i>
      `;
      card.onclick = () => loadCloudProject(folder.id, folder.name);
      listEl.appendChild(card);
    });
  } catch (err) {
    listEl.innerHTML = `<p class="text-xs text-rose-400 p-3">${err.message}</p>`;
  }
}

async function loadCloudProject(folderId, folderName) {
  closeProjectsModal();
  showToast(`Chargement de "${folderName}"...`, "info");
  try {
    const qFiles = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const filesRes = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${qFiles}&fields=files(id,name,mimeType)&pageSize=200`);
    const filesList = (await filesRes.json()).files || [];

    const fileMap = {};
    let mediaFolderId = null;
    filesList.forEach(f => {
      if (f.mimeType === "application/vnd.google-apps.folder" && f.name === "media") mediaFolderId = f.id;
      else fileMap[f.name] = f.id;
    });

    if (!fileMap["project_schema.json"]) {
      showToast("project_schema.json introuvable.", "warning");
      return;
    }

    const schemaRes = await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileMap["project_schema.json"]}?alt=media`);
    const schema = await schemaRes.json();

    clearCurrentMapLayers();

    const layersObj = schema.layers || {};
    const layerNames = schema.layer_order || Object.keys(layersObj);
    const geojsonData = {};
    const layerFileIds = {};

    for (const lName of layerNames) {
      const lMeta = layersObj[lName];
      if (!lMeta) continue;
      const gjFileName = lMeta.geojson_file || `${lName}.geojson`;
      if (fileMap[gjFileName]) {
        layerFileIds[lName] = fileMap[gjFileName];
        const gjRes = await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileMap[gjFileName]}?alt=media`);
        geojsonData[lName] = await gjRes.json();
      } else {
        geojsonData[lName] = { type: "FeatureCollection", features: [] };
      }
    }

    const mediaFilesDriveMap = {};
    if (mediaFolderId) {
      try {
        const qMed = encodeURIComponent(`'${mediaFolderId}' in parents and trashed=false`);
        const medRes = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${qMed}&fields=files(id,name)&pageSize=500`);
        ((await medRes.json()).files || []).forEach(mf => {
          mediaFilesDriveMap[`media/${mf.name}`] = mf.id;
        });
      } catch (_) {}
    }

    currentProject = {
      name: folderName,
      folderId,
      mediaFolderId,
      mediaFilesDriveMap,
      schema,
      geojsonData,
      layerFileIds,
      leafletLayers: {},
      layerVisibility: {}
    };

    await saveProjectToIndexedDB();
    renderAllProjectLayers();
    zoomToProjectExtent();
    document.getElementById("header-project-name").textContent = `Projet : ${folderName}`;
    pendingMediaFiles = [];
    unsyncedOperationsCount = 0;
    updatePendingBadge();
    showToast(`Projet "${folderName}" chargé ✔`, "check");
  } catch (err) {
    const cached = await loadProjectFromIndexedDB(folderName);
    if (cached) {
      currentProject = Object.assign(cached, { mediaFilesDriveMap: {}, leafletLayers: {}, layerVisibility: {} });
      renderAllProjectLayers();
      zoomToProjectExtent();
      document.getElementById("header-project-name").textContent = `Projet : ${folderName} (Cache)`;
      showToast("Chargé depuis le cache hors-ligne ✔", "check");
    } else {
      showToast("Erreur : " + err.message, "warning");
    }
  }
}

function loadDemoProject() {
  isDemoMode = true;
  closeAuthModal();
  clearCurrentMapLayers();

  const demoSchema = {
    project_name: "Demo_Symbologie_QGIS",
    crs: "EPSG:4326",
    layer_order: ["releve_3", "releve_2", "releve_1"],
    layers: {
      releve_3: {
        geometry: "Point",
        id_field: "id_objet",
        next_id: 3,
        color: "#84cc16",
        symbology: {
          type: "categorized",
          attr_field: "nom_objet",
          labels_enabled: false,
          categories: [
            { value: "A", label: "A", color: "#a3e635", stroke_color: "#eab308", point_size: 11 },
            { value: "B", label: "B", color: "#ef4444", stroke_color: "#eab308", point_size: 11 },
            { value: "C", label: "C", color: "#6ee7b7", stroke_color: "#eab308", point_size: 11 },
            { value: "D", label: "D", color: "#3b82f6", stroke_color: "#eab308", point_size: 11 }
          ]
        },
        geojson_file: "releve_3.geojson",
        fields: [
          { name: "id_objet", type: "Identifiant" },
          { name: "nom_objet", type: "Liste de choix", choices: ["A", "B", "C", "D"] },
          { name: "observation", type: "Texte", choices: [] },
          { name: "photo_terrain", type: "Photo", choices: [] }
        ]
      },
      releve_2: {
        geometry: "LineString",
        id_field: "id_objet",
        next_id: 2,
        color: "#22c55e",
        symbology: {
          type: "categorized",
          attr_field: "nom_objet",
          labels_enabled: false,
          categories: [
            { value: "A", label: "A", color: "#22c55e", stroke_width: 4, dash_array: null },
            { value: "B", label: "B", color: "#ef4444", stroke_width: 4, dash_array: "9, 6" }
          ]
        },
        geojson_file: "releve_2.geojson",
        fields: [
          { name: "id_objet", type: "Identifiant" },
          { name: "nom_objet", type: "Liste de choix", choices: ["A", "B"] },
          { name: "observation", type: "Texte", choices: [] }
        ]
      },
      releve_1: {
        geometry: "Polygon",
        id_field: "id_objet",
        next_id: 2,
        color: "#b45309",
        symbology: {
          type: "categorized",
          attr_field: "nom_objet",
          labels_enabled: false,
          categories: [
            { value: "A", label: "A", color: "#b45309", stroke_color: "#ffffff", stroke_width: 2.5, fill_opacity: 0.55 },
            { value: "B", label: "B", color: "#1d4ed8", stroke_color: "#ffffff", stroke_width: 2.5, fill_opacity: 0.55 },
            { value: "C", label: "C", color: "#34d399", stroke_color: "#ffffff", stroke_width: 2.5, fill_opacity: 0.55 },
            { value: "D", label: "D", color: "#c084fc", stroke_color: "#ffffff", stroke_width: 2.5, fill_opacity: 0.55 }
          ]
        },
        geojson_file: "releve_1.geojson",
        fields: [
          { name: "id_objet", type: "Identifiant" },
          { name: "nom_objet", type: "Liste de choix", choices: ["A", "B", "C", "D"] },
          { name: "observation", type: "Texte", choices: [] }
        ]
      }
    }
  };

  currentProject = {
    name: "Demo_Symbologie_QGIS",
    folderId: null,
    mediaFolderId: null,
    mediaFilesDriveMap: {},
    schema: demoSchema,
    geojsonData: {
      releve_3: { type: "FeatureCollection", features: [
        { type: "Feature", properties: { id_objet: 1, nom_objet: "A", observation: "Coffret principal" }, geometry: { type: "Point", coordinates: [-5.3688, 35.5789] } },
        { type: "Feature", properties: { id_objet: 2, nom_objet: "B", observation: "Borne secondaire" }, geometry: { type: "Point", coordinates: [-5.3682, 35.5784] } }
      ]},
      releve_2: { type: "FeatureCollection", features: [
        { type: "Feature", properties: { id_objet: 1, nom_objet: "B", observation: "Câble souterrain" }, geometry: { type: "LineString", coordinates: [[-5.3685, 35.5795], [-5.3675, 35.5778]] } }
      ]},
      releve_1: { type: "FeatureCollection", features: [
        { type: "Feature", properties: { id_objet: 1, nom_objet: "B", observation: "Parcelle zone B" }, geometry: { type: "Polygon", coordinates: [[[-5.3692, 35.5788], [-5.3684, 35.5788], [-5.3684, 35.5781], [-5.3692, 35.5781], [-5.3692, 35.5788]]] } }
      ]}
    },
    layerFileIds: {},
    leafletLayers: {},
    layerVisibility: {}
  };

  renderAllProjectLayers();
  zoomToProjectExtent();
  document.getElementById("header-project-name").textContent = "Projet : Demo_Symbologie_QGIS";
  showToast("Cliquez sur une entité pour consulter ou modifier", "info");
}

// =========================================================================
// RENDU FIDÈLE DE LA SYMBOLOGIE QGIS + PANNEAU GAUCHE COUCHES
// =========================================================================
function resolveFeatureStyle(lMeta, feature) {
  const sym = lMeta.symbology || {};
  const baseStyle = {
    color: sym.default_color || lMeta.color || "#ef4444",
    strokeColor: sym.stroke_color || "#ffffff",
    strokeWidth: sym.stroke_width || 2.5,
    fillOpacity: sym.fill_opacity !== undefined ? sym.fill_opacity : 0.45,
    pointSize: sym.point_size || 10,
    dashArray: sym.dash_array || null
  };

  if (sym.type === "categorized" && sym.attr_field && Array.isArray(sym.categories) && feature && feature.properties) {
    const featVal = String(feature.properties[sym.attr_field] ?? "");
    const matched = sym.categories.find(c => String(c.value) === featVal);
    if (matched) {
      baseStyle.color = matched.color || baseStyle.color;
      baseStyle.strokeColor = matched.stroke_color || baseStyle.strokeColor;
      baseStyle.strokeWidth = matched.stroke_width || baseStyle.strokeWidth;
      baseStyle.fillOpacity = matched.fill_opacity !== undefined ? matched.fill_opacity : baseStyle.fillOpacity;
      baseStyle.pointSize = matched.point_size || baseStyle.pointSize;
      baseStyle.dashArray = matched.dash_array !== undefined ? matched.dash_array : baseStyle.dashArray;
    }
  }
  return baseStyle;
}

function clearCurrentMapLayers() {
  if (!currentProject || !currentProject.leafletLayers) return;
  Object.values(currentProject.leafletLayers).forEach(lg => {
    if (lg && map.hasLayer(lg)) map.removeLayer(lg);
  });
}

function renderAllProjectLayers() {
  if (!currentProject) return;
  clearCurrentMapLayers();

  const layersObj = currentProject.schema.layers || {};
  const layerNames = currentProject.schema.layer_order || Object.keys(layersObj);
  const orderedForMap = [...layerNames].reverse();

  orderedForMap.forEach(lName => {
    const lMeta = layersObj[lName];
    if (!lMeta) return;
    const fc = currentProject.geojsonData[lName] || { type: "FeatureCollection", features: [] };
    const labelsEnabled = lMeta.symbology && lMeta.symbology.labels_enabled === true;

    const geoJsonLayer = L.geoJSON(fc, {
      pointToLayer: (feature, latlng) => {
        const st = resolveFeatureStyle(lMeta, feature);
        return L.circleMarker(latlng, {
          radius: st.pointSize,
          fillColor: st.color,
          color: st.strokeColor,
          weight: 2.5,
          opacity: 1,
          fillOpacity: 0.95
        });
      },
      style: (feature) => {
        const st = resolveFeatureStyle(lMeta, feature);
        const isLine = (lMeta.geometry || "").toLowerCase().includes("line");
        return {
          color: isLine ? st.color : st.strokeColor,
          weight: isLine ? Math.max(3.5, st.strokeWidth) : st.strokeWidth,
          opacity: 0.98,
          dashArray: st.dashArray,
          fillColor: st.color,
          fillOpacity: st.fillOpacity
        };
      },
      onEachFeature: (feature, layer) => {
        const props = feature.properties || {};
        const firstKey = Object.keys(props)[0];
        if (labelsEnabled && firstKey && props[firstKey]) {
          layer.bindTooltip(String(props[firstKey]), {
            permanent: true,
            direction: "center",
            className: "text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/90 text-slate-900 shadow"
          });
        }
        layer.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          if (typeof isMeasureActive !== "undefined" && isMeasureActive) {
            handleMeasureClick(e.latlng.lat, e.latlng.lng);
            return;
          }
          if (isEditModeActive && digitizingState) {
            handleMapTapForDigitizing(e.latlng.lat, e.latlng.lng);
            return;
          }
          const idx = fc.features.indexOf(feature);
          openFeatureModal({
            mode: "consult",
            layerName: lName,
            featureIndex: idx,
            geometry: feature.geometry,
            properties: Object.assign({}, props)
          });
        });
      }
    });

    if (currentProject.layerVisibility[lName] !== false) {
      currentProject.layerVisibility[lName] = true;
      geoJsonLayer.addTo(map);
    }
    currentProject.leafletLayers[lName] = geoJsonLayer;
  });

  updateLayersDrawerUI();
}

function updateLayersDrawerUI() {
  if (!currentProject) return;
  const listEl = document.getElementById("layers-list");
  const layersObj = currentProject.schema.layers || {};
  const layerNames = currentProject.schema.layer_order || Object.keys(layersObj);
  document.getElementById("layer-count").textContent = layerNames.length;

  listEl.innerHTML = "";
  layerNames.forEach(lName => {
    const lMeta = layersObj[lName];
    const sym = lMeta.symbology || {};
    const count = (currentProject.geojsonData[lName]?.features || []).length;
    const visible = currentProject.layerVisibility[lName] !== false;
    const isLine = (lMeta.geometry || "").toLowerCase().includes("line");
    const isPoint = (lMeta.geometry || "").toLowerCase().includes("point");

    let legendHtml = "";
    if (sym.type === "categorized" && Array.isArray(sym.categories)) {
      legendHtml = `<div class="mt-2 pt-2 border-t border-slate-700/80 space-y-1.5 pl-1">` +
        sym.categories.map(c => {
          let symbolBadge = `<span class="w-3.5 h-3.5 rounded-sm shrink-0 border border-white/60" style="background:${c.color}"></span>`;
          if (isPoint) {
            symbolBadge = `<span class="w-3.5 h-3.5 rounded-full shrink-0 border-2" style="background:${c.color};border-color:${c.stroke_color || '#fff'}"></span>`;
          } else if (isLine) {
            const borderStyle = c.dash_array ? "dashed" : "solid";
            symbolBadge = `<span class="w-5 h-0 shrink-0" style="border-top: 3px ${borderStyle} ${c.color}"></span>`;
          }
          return `
            <div class="flex items-center gap-2 text-[11px] text-slate-300">
              ${symbolBadge}
              <span class="truncate">${c.label || c.value}</span>
            </div>
          `;
        }).join("") + `</div>`;
    }

    const row = document.createElement("div");
    row.className = "p-2.5 rounded-xl bg-slate-800/80 border border-slate-700/90";
    row.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <input type="checkbox" ${visible ? "checked" : ""} class="w-4 h-4 accent-emerald-500 rounded cursor-pointer shrink-0" />
          <div class="min-w-0">
            <p class="font-bold text-xs text-white truncate">${lName}</p>
            <p class="text-[10px] text-slate-400">${lMeta.geometry || "Point"} • ${count} entité(s)</p>
          </div>
        </div>
        <span class="w-3 h-3 rounded-full shrink-0 border border-white/70" style="background:${lMeta.color || '#ef4444'}"></span>
      </div>
      ${legendHtml}
    `;
    row.querySelector("input").onchange = (e) => {
      const isVis = e.target.checked;
      currentProject.layerVisibility[lName] = isVis;
      const lg = currentProject.leafletLayers[lName];
      if (lg) {
        if (isVis) lg.addTo(map);
        else map.removeLayer(lg);
      }
    };
    listEl.appendChild(row);
  });
}

// =========================================================================
// VUE CONSULTATION + PASSAGE EN MODIFICATION DES ATTRIBUTS & MÉDIAS
// =========================================================================
function openFeatureModal(ctx) {
  activeFormContext = ctx;
  if (ctx.mode === "consult") renderConsultationView(ctx);
  else renderEditFormView(ctx);
  document.getElementById("feature-form-modal").classList.remove("hidden");
}

function openFeatureFormModal(ctx) { openFeatureModal(ctx); }

function switchToEditFormView() {
  if (!activeFormContext) return;
  activeFormContext.mode = "edit";
  renderEditFormView(activeFormContext);
}

async function renderConsultationView(ctx) {
  const consultEl = document.getElementById("feature-consultation-view");
  const formEl = document.getElementById("dynamic-feature-form");

  consultEl.classList.remove("hidden");
  formEl.classList.add("hidden");

  document.getElementById("form-mode-badge").textContent = "Consultation";
  document.getElementById("form-mode-badge").className = "text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md bg-sky-500/20 text-sky-300 border border-sky-400/30 shrink-0";
  document.getElementById("form-modal-title").textContent = ctx.layerName;
  document.getElementById("form-modal-subtitle").textContent = `Géométrie : ${ctx.geometry.type}`;

  document.getElementById("btn-switch-to-edit").classList.remove("hidden");
  document.getElementById("btn-save-feature").classList.add("hidden");
  document.getElementById("btn-delete-feature").classList.add("hidden");

  const lMeta = currentProject.schema.layers[ctx.layerName] || {};
  const schemaFields = lMeta.fields || [];
  const props = ctx.properties || {};

  let coordsText = "";
  if (ctx.geometry && ctx.geometry.type === "Point" && Array.isArray(ctx.geometry.coordinates)) {
    coordsText = `${ctx.geometry.coordinates[1].toFixed(6)}, ${ctx.geometry.coordinates[0].toFixed(6)}`;
  }

  let html = "";
  if (coordsText) {
    html += `
      <div class="p-3 rounded-2xl bg-sky-50 border border-sky-200 flex items-center justify-between text-xs">
        <span class="font-bold text-sky-900 flex items-center gap-1.5"><i class="ph-bold ph-map-pin text-sky-600 text-base"></i> Position GPS</span>
        <span class="font-mono font-semibold text-sky-800">${coordsText}</span>
      </div>
    `;
  }

  const allKeys = schemaFields.length > 0 ? schemaFields.map(f => f.name) : Object.keys(props);
  const mediaToLoad = [];

  allKeys.forEach((key, idx) => {
    const val = props[key];
    const displayVal = (val !== null && val !== undefined && String(val).trim() !== "") ? String(val) : "—";
    const isMediaPath = displayVal.startsWith("media/") || /\.(jpg|jpeg|png|webp|mp4|webm|mp3|wav)$/i.test(displayVal);

    if (isMediaPath) {
      const containerId = `consult-media-${idx}`;
      mediaToLoad.push({ containerId, relPath: displayVal });
      html += `
        <div class="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-2">
          <p class="text-[11px] font-bold uppercase tracking-wide text-slate-400">${key}</p>
          <div id="${containerId}" class="text-xs text-slate-500">Chargement du média (${displayVal})...</div>
        </div>
      `;
    } else {
      html += `
        <div class="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs flex items-center justify-between gap-3">
          <span class="text-xs font-bold text-slate-500">${key}</span>
          <span class="text-sm font-semibold text-slate-900 text-right break-words">${displayVal}</span>
        </div>
      `;
    }
  });

  consultEl.innerHTML = html || `<p class="text-xs text-slate-400 text-center py-6">Aucun attribut renseigné.</p>`;

  for (const m of mediaToLoad) {
    const box = document.getElementById(m.containerId);
    if (!box) continue;
    let blobUrl = localMediaPreviewMap[m.relPath] || null;

    if (!blobUrl && accessToken && currentProject.mediaFilesDriveMap && currentProject.mediaFilesDriveMap[m.relPath]) {
      try {
        const fid = currentProject.mediaFilesDriveMap[m.relPath];
        const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${fid}?alt=media`);
        const blob = await res.blob();
        blobUrl = URL.createObjectURL(blob);
        localMediaPreviewMap[m.relPath] = blobUrl;
      } catch (_) {}
    }

    if (blobUrl) {
      if (/\.(mp4|mov|avi)$/i.test(m.relPath)) {
        box.innerHTML = `<video src="${blobUrl}" controls class="w-full max-h-56 rounded-xl bg-black"></video>`;
      } else if (/\.(webm|mp3|wav|ogg|m4a)$/i.test(m.relPath)) {
        box.innerHTML = `<audio src="${blobUrl}" controls class="w-full"></audio>`;
      } else {
        box.innerHTML = `<img src="${blobUrl}" alt="${m.relPath}" class="w-full max-h-64 object-cover rounded-xl border border-slate-200" />`;
      }
    } else {
      box.innerHTML = `<span class="inline-flex items-center gap-1.5 text-slate-600 font-medium"><i class="ph-bold ph-file-image text-base text-emerald-600"></i> ${m.relPath}</span>`;
    }
  }
}

function renderEditFormView(ctx) {
  const consultEl = document.getElementById("feature-consultation-view");
  const formEl = document.getElementById("dynamic-feature-form");

  consultEl.classList.add("hidden");
  formEl.classList.remove("hidden");
  formEl.innerHTML = "";

  const isCreate = ctx.mode === "create";
  document.getElementById("form-mode-badge").textContent = isCreate ? "Nouveau" : "Modification";
  document.getElementById("form-mode-badge").className = "text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-400/30 shrink-0";
  document.getElementById("form-modal-title").textContent = isCreate ? `Nouvelle entité : ${ctx.layerName}` : `Modifier : ${ctx.layerName}`;
  document.getElementById("form-modal-subtitle").textContent = `Géométrie : ${ctx.geometry.type}`;

  document.getElementById("btn-switch-to-edit").classList.add("hidden");
  document.getElementById("btn-save-feature").classList.remove("hidden");

  const delBtn = document.getElementById("btn-delete-feature");
  if (!isCreate) delBtn.classList.remove("hidden");
  else delBtn.classList.add("hidden");

  const lMeta = currentProject.schema.layers[ctx.layerName];
  const idField = lMeta.id_field || "id_objet";
  if (isCreate && (ctx.properties[idField] === undefined || ctx.properties[idField] === "")) {
    ctx.properties[idField] = getAndIncrementNextId(ctx.layerName);
  }

  const fields = (lMeta.fields && lMeta.fields.length > 0) ? lMeta.fields : [{ name: idField, type: "Identifiant" }];

  fields.forEach(f => {
    const val = ctx.properties[f.name] ?? "";
    const wrap = document.createElement("div");
    wrap.className = "space-y-1.5";
    const label = document.createElement("label");
    label.className = "block text-xs font-bold text-slate-700";
    label.textContent = f.name;
    wrap.appendChild(label);

    if (f.name === idField) {
      const inp = document.createElement("input");
      inp.type = "text";
      inp.name = f.name;
      inp.value = val;
      inp.readOnly = true;
      inp.className = "w-full px-3 py-2.5 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-900 font-mono font-bold text-sm cursor-not-allowed";
      wrap.appendChild(inp);
      formEl.appendChild(wrap);
      return;
    }

    const fType = (f.type || "Texte").toLowerCase();
    if (fType === "liste de choix" && Array.isArray(f.choices) && f.choices.length > 0) {
      const sel = document.createElement("select");
      sel.name = f.name;
      sel.className = "w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white";
      f.choices.forEach(c => {
        const opt = document.createElement("option");
        opt.value = c;
        opt.textContent = c;
        if (String(val) === String(c)) opt.selected = true;
        sel.appendChild(opt);
      });
      wrap.appendChild(sel);
    } else if (fType === "photo") {
      wrap.appendChild(buildMediaInputWidget(f.name, val, "image/*", "Prendre / Choisir Photo"));
    } else if (fType === "vidéo" || fType === "video") {
      wrap.appendChild(buildMediaInputWidget(f.name, val, "video/*", "Filmer / Choisir Vidéo"));
    } else if (fType === "audio") {
      wrap.appendChild(buildAudioRecorderWidget(f.name, val));
    } else if (fType === "nombre") {
      const inp = document.createElement("input");
      inp.type = "number"; inp.step = "any"; inp.name = f.name; inp.value = val;
      inp.className = "w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm";
      wrap.appendChild(inp);
    } else if (fType === "date") {
      const inp = document.createElement("input");
      inp.type = "date"; inp.name = f.name; inp.value = val || new Date().toISOString().slice(0, 10);
      inp.className = "w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm";
      wrap.appendChild(inp);
    } else {
      const inp = document.createElement("input");
      inp.type = "text"; inp.name = f.name; inp.value = val;
      inp.className = "w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm";
      wrap.appendChild(inp);
    }
    formEl.appendChild(wrap);
  });
}

function buildMediaInputWidget(fieldName, existingVal, acceptMime, btnLabel) {
  const box = document.createElement("div");
  box.className = "p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2";
  const hiddenInp = document.createElement("input");
  hiddenInp.type = "hidden"; hiddenInp.name = fieldName; hiddenInp.value = existingVal;
  box.appendChild(hiddenInp);

  const fileInp = document.createElement("input");
  fileInp.type = "file"; fileInp.accept = acceptMime; fileInp.setAttribute("capture", "environment"); fileInp.className = "hidden";

  const triggerBtn = document.createElement("button");
  triggerBtn.type = "button";
  triggerBtn.className = "w-full py-2.5 px-3 rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center justify-center gap-2";
  triggerBtn.innerHTML = `<i class="ph-bold ph-camera text-base text-emerald-400"></i> ${btnLabel}`;
  triggerBtn.onclick = () => fileInp.click();

  const statusTxt = document.createElement("p");
  statusTxt.className = "text-[11px] text-slate-500 truncate";
  statusTxt.textContent = existingVal ? `Fichier lié : ${existingVal}` : "Aucun fichier sélectionné";

  fileInp.onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const ext = file.name.split(".").pop() || "bin";
    const cleanName = `${fieldName}_${Date.now()}.${ext}`;
    const relPath = `media/${cleanName}`;
    hiddenInp.value = relPath;
    statusTxt.textContent = `Prêt : ${relPath}`;
    localMediaPreviewMap[relPath] = URL.createObjectURL(file);
    pendingMediaFiles.push({ fileName: cleanName, blob: file, mimeType: file.type || "application/octet-stream" });
  };
  box.append(fileInp, triggerBtn, statusTxt);
  return box;
}

function buildAudioRecorderWidget(fieldName, existingVal) {
  const box = document.createElement("div");
  box.className = "p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2";
  const hiddenInp = document.createElement("input");
  hiddenInp.type = "hidden"; hiddenInp.name = fieldName; hiddenInp.value = existingVal;
  box.appendChild(hiddenInp);

  const recBtn = document.createElement("button");
  recBtn.type = "button";
  recBtn.className = "w-full py-2.5 px-3 rounded-xl bg-rose-600 text-white text-xs font-bold flex items-center justify-center gap-2";
  recBtn.innerHTML = `<i class="ph-bold ph-microphone text-base"></i> Enregistrer Note Vocale`;

  const statusTxt = document.createElement("p");
  statusTxt.className = "text-[11px] text-slate-500 truncate";
  statusTxt.textContent = existingVal ? `Audio lié : ${existingVal}` : "Aucun enregistrement";

  recBtn.onclick = async () => {
    if (activeAudioRecorder && activeAudioRecorder.state === "recording") {
      activeAudioRecorder.stop();
      recBtn.innerHTML = `<i class="ph-bold ph-microphone text-base"></i> Enregistrer Note Vocale`;
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      activeAudioChunks = [];
      activeAudioRecorder = new MediaRecorder(stream);
      activeAudioRecorder.ondataavailable = (ev) => activeAudioChunks.push(ev.data);
      activeAudioRecorder.onstop = () => {
        const blob = new Blob(activeAudioChunks, { type: "audio/webm" });
        const fileName = `${fieldName}_${Date.now()}.webm`;
        const relPath = `media/${fileName}`;
        hiddenInp.value = relPath;
        statusTxt.textContent = `Audio prêt : ${relPath}`;
        localMediaPreviewMap[relPath] = URL.createObjectURL(blob);
        pendingMediaFiles.push({ fileName, blob, mimeType: "audio/webm" });
        stream.getTracks().forEach(t => t.stop());
      };
      activeAudioRecorder.start();
      recBtn.innerHTML = `<i class="ph-bold ph-stop-circle text-base animate-pulse"></i> Arrêter`;
    } catch (err) { showToast("Micro inaccessible : " + err.message, "warning"); }
  };
  box.append(recBtn, statusTxt);
  return box;
}

function closeFeatureFormModal() {
  document.getElementById("feature-form-modal").classList.add("hidden");
  activeFormContext = null;
  if (isEditModeActive && activeEditLayerName && typeof startDigitizingForLayer === "function") {
    startDigitizingForLayer(activeEditLayerName);
  }
}

async function saveFeatureForm(event) {
  event.preventDefault();
  if (!activeFormContext || !currentProject) return;
  const formData = new FormData(document.getElementById("dynamic-feature-form"));
  const props = Object.assign({}, activeFormContext.properties);
  for (const [key, value] of formData.entries()) props[key] = value;

  const fc = currentProject.geojsonData[activeFormContext.layerName];
  if (activeFormContext.mode === "create") {
    fc.features.push({ type: "Feature", properties: props, geometry: activeFormContext.geometry });
  } else if (activeFormContext.mode === "edit" && activeFormContext.featureIndex >= 0) {
    fc.features[activeFormContext.featureIndex].properties = props;
  }

  unsyncedOperationsCount++;
  updatePendingBadge();
  await saveProjectToIndexedDB();
  renderAllProjectLayers();
  closeFeatureFormModal();
  showToast("Sauvegardé localement ✔ (cliquez sur Sync pour Drive)", "check");
}

async function deleteCurrentFeature() {
  if (!activeFormContext || activeFormContext.mode !== "edit") return;
  const fc = currentProject.geojsonData[activeFormContext.layerName];
  if (activeFormContext.featureIndex >= 0) {
    fc.features.splice(activeFormContext.featureIndex, 1);
    unsyncedOperationsCount++;
    updatePendingBadge();
    await saveProjectToIndexedDB();
    renderAllProjectLayers();
  }
  closeFeatureFormModal();
}

function updatePendingBadge() {
  const badge = document.getElementById("pending-badge");
  if (unsyncedOperationsCount > 0) {
    badge.textContent = unsyncedOperationsCount;
    badge.classList.remove("hidden");
  } else badge.classList.add("hidden");
}

async function syncToGoogleDrive() {
  if (!currentProject) { showToast("Aucun projet chargé.", "warning"); return; }
  if (isDemoMode || !accessToken) { openAuthModal(); return; }

  showToast("Synchronisation vers Google Drive...", "info");
  try {
    if (pendingMediaFiles.length > 0) {
      let mediaFolderId = currentProject.mediaFolderId;
      if (!mediaFolderId) {
        const createRes = await driveFetch("https://www.googleapis.com/drive/v3/files", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "media", mimeType: "application/vnd.google-apps.folder", parents: [currentProject.folderId] })
        });
        mediaFolderId = (await createRes.json()).id;
        currentProject.mediaFolderId = mediaFolderId;
      }
      for (const item of pendingMediaFiles) {
        const up = await uploadBinaryToDrive(item.blob, item.fileName, item.mimeType, mediaFolderId);
        if (up && up.id && currentProject.mediaFilesDriveMap) {
          currentProject.mediaFilesDriveMap[`media/${item.fileName}`] = up.id;
        }
      }
      pendingMediaFiles = [];
    }

    const layersObj = currentProject.schema.layers || {};
    for (const lName of Object.keys(layersObj)) {
      const fc = currentProject.geojsonData[lName];
      const gjFileName = layersObj[lName].geojson_file || `${lName}.geojson`;
      const blob = new Blob([JSON.stringify(fc, null, 2)], { type: "application/geo+json" });
      const existingId = currentProject.layerFileIds[lName];

      if (existingId) {
        await driveFetch(`https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=media`, {
          method: "PATCH", headers: { "Content-Type": "application/geo+json" }, body: blob
        });
      } else {
        const created = await uploadBinaryToDrive(blob, gjFileName, "application/geo+json", currentProject.folderId);
        currentProject.layerFileIds[lName] = created.id;
      }
    }

    unsyncedOperationsCount = 0;
    updatePendingBadge();
    await saveProjectToIndexedDB();
    showToast("Synchronisation Google Drive réussie ✔", "check");
  } catch (err) {
    showToast("Erreur Sync : " + err.message, "warning");
  }
}

async function uploadBinaryToDrive(blob, fileName, mimeType, parentFolderId) {
  const metadata = { name: fileName, parents: [parentFolderId] };
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append("file", blob);
  const res = await driveFetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name", { method: "POST", body: form });
  return await res.json();
}

function showToast(msg, type = "info") {
  const toast = document.getElementById("toast");
  const icon = document.getElementById("toast-icon");
  document.getElementById("toast-msg").textContent = msg;
  icon.className = type === "check" ? "ph-bold ph-check-circle text-emerald-400 text-base shrink-0" : (type === "warning" ? "ph-bold ph-warning-circle text-amber-400 text-base shrink-0" : "ph-bold ph-info text-sky-400 text-base shrink-0");
  toast.classList.remove("hidden");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => toast.classList.add("hidden"), 4000);
}
