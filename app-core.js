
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
  lMeta.next_id = nextId + 1;
  return nextId;
}

const IDB_NAME = "EN_NAJI_SIG_DB";
const IDB_STORE = "projects_cache";

function openLocalDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE, { keyPath: "name" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveProjectToIndexedDB() {
  if (!currentProject) return;
  try {
    const db = await openLocalDB();
    db.transaction(IDB_STORE, "readwrite").objectStore(IDB_STORE).put({
      name: currentProject.name, folderId: currentProject.folderId, mediaFolderId: currentProject.mediaFolderId,
      schema: currentProject.schema, geojsonData: currentProject.geojsonData, layerFileIds: currentProject.layerFileIds,
      unsyncedOperationsCount, savedAt: Date.now()
    });
  } catch (_) {}
}

async function loadProjectFromIndexedDB(projectName) {
  try {
    const db = await openLocalDB();
    return new Promise((resolve) => {
      const req = db.transaction(IDB_STORE, "readonly").objectStore(IDB_STORE).get(projectName);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (_) { return null; }
}

window.addEventListener("DOMContentLoaded", () => {
  initMap();
  if (window.innerWidth <= 640) toggleLeftLayersPanel(false);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  if (new URLSearchParams(window.location.search).get("demo") === "1") loadDemoProject();
});

function toggleLeftLayersPanel(open) {
  document.getElementById("left-layers-panel").classList.toggle("hidden", !open);
  document.getElementById("btn-expand-layers").classList.toggle("hidden", open);
  document.body.classList.toggle("layers-collapsed", !open);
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
    if (typeof isMeasureActive !== "undefined" && isMeasureActive) { handleMeasureClick(e.latlng.lat, e.latlng.lng); return; }
    if (isEditModeActive && digitizingState) handleMapTapForDigitizing(e.latlng.lat, e.latlng.lng);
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
  Object.values(currentProject.leafletLayers).forEach(lg => { if (lg && lg.getBounds && lg.getBounds().isValid()) bounds.extend(lg.getBounds()); });
  if (bounds.isValid()) map.fitBounds(bounds, { padding: [55, 55] });
}

function resolveFeatureStyle(lMeta, feature) {
  const sym = lMeta.symbology || {};
  const baseStyle = {
    color: sym.default_color || lMeta.color || "#ef4444",
    strokeColor: sym.stroke_color || "#ffffff",
    strokeWidth: sym.stroke_width || 2.5,
    fillOpacity: sym.fill_opacity !== undefined ? sym.fill_opacity : 0.45,
    pointSize: sym.point_size || 10,
    dashArray: sym.dash_array || null,
    iconPng: sym.icon_png || null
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
      baseStyle.iconPng = matched.icon_png || baseStyle.iconPng;
    }
  }
  return baseStyle;
}

function clearCurrentMapLayers() {
  if (!currentProject || !currentProject.leafletLayers) return;
  Object.values(currentProject.leafletLayers).forEach(lg => { if (lg && map.hasLayer(lg)) map.removeLayer(lg); });
}

function renderAllProjectLayers() {
  if (!currentProject) return;
  clearCurrentMapLayers();
  const layersObj = currentProject.schema.layers || {};
  const layerNames = currentProject.schema.layer_order || Object.keys(layersObj);
  [...layerNames].reverse().forEach(lName => {
    const lMeta = layersObj[lName];
    if (!lMeta) return;
    const fc = currentProject.geojsonData[lName] || { type: "FeatureCollection", features: [] };
    const geoJsonLayer = L.geoJSON(fc, {
      pointToLayer: (feature, latlng) => {
        const st = resolveFeatureStyle(lMeta, feature);
        if (st.iconPng) {
          const sz = Math.max(22, (st.pointSize || 10) * 2.4);
          return L.marker(latlng, {
            icon: L.icon({ iconUrl: st.iconPng, iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2] })
          });
        }
        return L.circleMarker(latlng, { radius: st.pointSize, fillColor: st.color, color: st.strokeColor, weight: 2.5, opacity: 1, fillOpacity: 0.95 });
      },
      style: (feature) => {
        const st = resolveFeatureStyle(lMeta, feature);
        const isLine = (lMeta.geometry || "").toLowerCase().includes("line");
        return { color: isLine ? st.color : st.strokeColor, weight: isLine ? Math.max(3.5, st.strokeWidth) : st.strokeWidth, opacity: 0.98, dashArray: st.dashArray, fillColor: st.color, fillOpacity: st.fillOpacity };
      },
      onEachFeature: (feature, layer) => {
        layer.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          if (typeof isMeasureActive !== "undefined" && isMeasureActive) { handleMeasureClick(e.latlng.lat, e.latlng.lng); return; }
          if (isEditModeActive && digitizingState) { handleMapTapForDigitizing(e.latlng.lat, e.latlng.lng); return; }
          openFeatureModal({ mode: "consult", layerName: lName, featureIndex: fc.features.indexOf(feature), geometry: feature.geometry, properties: Object.assign({}, feature.properties || {}) });
        });
      }
    });
    if (currentProject.layerVisibility[lName] !== false) { currentProject.layerVisibility[lName] = true; geoJsonLayer.addTo(map); }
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

    let headerBadge = `<span class="w-3.5 h-3.5 rounded-full shrink-0 border border-white/70" style="background:${lMeta.color || '#ef4444'}"></span>`;
    if (isPoint && sym.icon_png) {
      headerBadge = `<img src="${sym.icon_png}" class="w-5 h-5 object-contain shrink-0" />`;
    }

    let legendHtml = "";
    if (sym.type === "categorized" && Array.isArray(sym.categories)) {
      legendHtml = `<div class="mt-2 pt-2 border-t border-slate-700/80 space-y-1.5 pl-1">` +
        sym.categories.map(c => {
          let symbolBadge = `<span class="w-3.5 h-3.5 rounded-sm shrink-0 border border-white/60" style="background:${c.color}"></span>`;
          if (isPoint && c.icon_png) symbolBadge = `<img src="${c.icon_png}" class="w-5 h-5 object-contain shrink-0" />`;
          else if (isPoint) symbolBadge = `<span class="w-3.5 h-3.5 rounded-full shrink-0 border-2" style="background:${c.color};border-color:${c.stroke_color || '#fff'}"></span>`;
          else if (isLine) symbolBadge = `<span class="w-5 h-0 shrink-0" style="border-top: 3px ${c.dash_array ? 'dashed' : 'solid'} ${c.color}"></span>`;
          return `<div class="flex items-center gap-2 text-[11px] text-slate-300">${symbolBadge}<span class="truncate">${c.label || c.value}</span></div>`;
        }).join("") + `</div>`;
    }

    const row = document.createElement("div");
    row.className = "p-2.5 rounded-xl bg-slate-800/80 border border-slate-700/90";
    row.innerHTML = `<div class="flex items-center justify-between gap-2"><div class="flex items-center gap-2 min-w-0"><input type="checkbox" ${visible ? "checked" : ""} class="w-4 h-4 accent-emerald-500 rounded cursor-pointer shrink-0" /><div class="min-w-0"><p class="font-bold text-xs text-white truncate">${lName}</p><p class="text-[10px] text-slate-400">${lMeta.geometry || "Point"} • ${count} entité(s)</p></div></div>${headerBadge}</div>${legendHtml}`;
    row.querySelector("input").onchange = (e) => {
      const isVis = e.target.checked;
      currentProject.layerVisibility[lName] = isVis;
      const lg = currentProject.leafletLayers[lName];
      if (lg) isVis ? lg.addTo(map) : map.removeLayer(lg);
    };
    listEl.appendChild(row);
  });
}

function toggleGPS() {
  if (!navigator.geolocation) { showToast("GPS non supporté.", "warning"); return; }
  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId); gpsWatchId = null;
    document.getElementById("gps-icon").className = "ph-bold ph-navigation-arrow text-xl text-sky-400";
    document.getElementById("gps-pill").classList.add("hidden"); return;
  }
  document.getElementById("gps-icon").className = "ph-bold ph-navigation-arrow text-xl text-emerald-400 animate-pulse";
  document.getElementById("gps-pill").classList.remove("hidden");
  gpsWatchId = navigator.geolocation.watchPosition((pos) => {
    const { latitude, longitude, accuracy } = pos.coords;
    userLocation = { lat: latitude, lng: longitude, accuracy };
    document.getElementById("gps-coords-text").textContent = `${latitude.toFixed(5)}, ${longitude.toFixed(5)} (±${Math.round(accuracy)}m)`;
    if (!gpsMarker) {
      gpsMarker = L.marker([latitude, longitude], { icon: L.divIcon({ className: "", html: `<div class="gps-pulse"></div>`, iconSize: [20, 20], iconAnchor: [10, 10] }) }).addTo(map);
      gpsCircle = L.circle([latitude, longitude], { radius: accuracy, color: "#0ea5e9", fillColor: "#0ea5e9", fillOpacity: 0.12, weight: 1 }).addTo(map);
      map.setView([latitude, longitude], 18);
    } else { gpsMarker.setLatLng([latitude, longitude]); gpsCircle.setLatLng([latitude, longitude]).setRadius(accuracy); }
    if (typeof handleGpsTrackPosition === "function") handleGpsTrackPosition(latitude, longitude);
  }, (err) => showToast("GPS : " + err.message, "warning"), { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 });
}

function capturePointAtCurrentGPS() {
  if (!currentProject) { showToast("Chargez d'abord un projet.", "warning"); return; }
  const doCap = (lat, lng) => {
    const layers = currentProject.schema.layers || {};
    const target = Object.keys(layers).find(k => (layers[k].geometry || "Point").toLowerCase().includes("point")) || Object.keys(layers)[0];
    if (target) openFeatureModal({ mode: "create", layerName: target, geometry: { type: "Point", coordinates: [Number(lng.toFixed(7)), Number(lat.toFixed(7))] }, properties: {} });
  };
  if (userLocation) doCap(userLocation.lat, userLocation.lng);
  else if (navigator.geolocation) navigator.geolocation.getCurrentPosition(p => doCap(p.coords.latitude, p.coords.longitude), () => showToast("Activez le GPS.", "warning"), { enableHighAccuracy: true, timeout: 10000 });
}

function openAuthModal() { document.getElementById("auth-modal").classList.remove("hidden"); }
function closeAuthModal() { document.getElementById("auth-modal").classList.add("hidden"); }
function closeProjectsModal() { document.getElementById("projects-modal").classList.add("hidden"); }
function handleProjectsButtonClick() { if (accessToken) { document.getElementById("projects-modal").classList.remove("hidden"); fetchCloudProjects(); } else openAuthModal(); }

function connectGoogleDrive() {
  if (!window.google?.accounts?.oauth2) { showToast("Module Google en chargement.", "warning"); return; }
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_CLIENT_ID, scope: DRIVE_SCOPES,
    callback: async (res) => {
      if (res.error) { showToast("Connexion annulée", "warning"); return; }
      accessToken = res.access_token; isDemoMode = false;
      document.getElementById("badge-mode").textContent = "Cloud ✔";
      document.getElementById("badge-mode").className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 shrink-0";
      document.getElementById("auth-user-info").classList.remove("hidden");
      closeAuthModal(); document.getElementById("projects-modal").classList.remove("hidden");
      await fetchCloudProjects();
    }
  });
  tokenClient.requestAccessToken({ prompt: "consent" });
}

async function driveFetch(url, options = {}, isRetry = false) {
  const res = await fetch(url, Object.assign({}, options, { headers: Object.assign({}, options.headers || {}, { Authorization: `Bearer ${accessToken}` }) }));
  if (res.status === 401 && !isRetry && tokenClient) {
    return new Promise((resolve, reject) => {
      const old = tokenClient.callback;
      tokenClient.callback = async (tr) => { tokenClient.callback = old; if (tr.error) return reject(new Error("Session expirée.")); accessToken = tr.access_token; try { resolve(await driveFetch(url, options, true)); } catch (e) { reject(e); } };
      tokenClient.requestAccessToken({ prompt: "" });
    });
  }
  if (!res.ok) throw new Error(`Drive API (${res.status})`);
  return res;
}

async function fetchCloudProjects() {
  const listEl = document.getElementById("projects-list");
  listEl.innerHTML = `<p class="text-xs text-sky-400 text-center py-6 animate-pulse">Recherche dans Naji_SIG_Cloud...</p>`;
  try {
    const rootData = await (await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`name='${DRIVE_ROOT_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)}&fields=files(id,name)`)).json();
    if (!rootData.files?.length) { listEl.innerHTML = `<div class="p-4 rounded-2xl bg-amber-500/10 text-xs text-amber-200">Dossier introuvable.</div>`; return; }
    const projsData = await (await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`'${rootData.files[0].id}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`)}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc`)).json();
    listEl.innerHTML = "";
    (projsData.files || []).forEach(f => {
      const card = document.createElement("button");
      card.className = "w-full p-3.5 rounded-2xl bg-slate-800/90 hover:bg-slate-800 border border-slate-700 flex items-center justify-between text-left";
      card.innerHTML = `<div class="flex items-center gap-3"><div class="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center"><i class="ph-bold ph-map-trifold text-xl"></i></div><div><p class="font-bold text-sm text-white">${f.name}</p><p class="text-[11px] text-slate-400">${new Date(f.modifiedTime).toLocaleDateString("fr-FR")}</p></div></div><i class="ph-bold ph-caret-right text-slate-400"></i>`;
      card.onclick = () => loadCloudProject(f.id, f.name);
      listEl.appendChild(card);
    });
  } catch (err) { listEl.innerHTML = `<p class="text-xs text-rose-400 p-3">${err.message}</p>`; }
}

async function loadCloudProject(folderId, folderName) {
  closeProjectsModal(); showToast(`Chargement de "${folderName}"...`, "info");
  try {
    const filesList = (await (await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`'${folderId}' in parents and trashed=false`)}&fields=files(id,name,mimeType)&pageSize=200`)).json()).files || [];
    const fileMap = {}; let mediaFolderId = null;
    filesList.forEach(f => { if (f.mimeType === "application/vnd.google-apps.folder" && f.name === "media") mediaFolderId = f.id; else fileMap[f.name] = f.id; });
    const schema = await (await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileMap["project_schema.json"]}?alt=media`)).json();
    clearCurrentMapLayers();
    const layersObj = schema.layers || {}; const geojsonData = {}; const layerFileIds = {};
    for (const lName of (schema.layer_order || Object.keys(layersObj))) {
      const gjFile = layersObj[lName]?.geojson_file || `${lName}.geojson`;
      if (fileMap[gjFile]) { layerFileIds[lName] = fileMap[gjFile]; geojsonData[lName] = await (await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileMap[gjFile]}?alt=media`)).json(); }
      else geojsonData[lName] = { type: "FeatureCollection", features: [] };
    }
    const mediaFilesDriveMap = {};
    if (mediaFolderId) {
      const mfList = (await (await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`'${mediaFolderId}' in parents and trashed=false`)}&fields=files(id,name)&pageSize=500`)).json()).files || [];
      mfList.forEach(m => mediaFilesDriveMap[`media/${m.name}`] = m.id);
    }
    currentProject = { name: folderName, folderId, mediaFolderId, mediaFilesDriveMap, schema, geojsonData, layerFileIds, leafletLayers: {}, layerVisibility: {} };
    await saveProjectToIndexedDB(); renderAllProjectLayers(); zoomToProjectExtent();
    document.getElementById("header-project-name").textContent = `Projet : ${folderName}`;
    pendingMediaFiles = []; unsyncedOperationsCount = 0; updatePendingBadge();
    showToast(`Projet "${folderName}" chargé ✔`, "check");
  } catch (err) {
    const cached = await loadProjectFromIndexedDB(folderName);
    if (cached) { currentProject = Object.assign(cached, { mediaFilesDriveMap: {}, leafletLayers: {}, layerVisibility: {} }); renderAllProjectLayers(); zoomToProjectExtent(); showToast("Chargé depuis cache hors-ligne ✔", "check"); }
    else showToast("Erreur : " + err.message, "warning");
  }
}

function loadDemoProject() {
  isDemoMode = true; closeAuthModal(); clearCurrentMapLayers();
  const demoSchema = { project_name: "Demo_QGIS", crs: "EPSG:4326", layer_order: ["coffret"], layers: { coffret: { geometry: "Point", id_field: "id_objet", next_id: 2, color: "#10b981", symbology: { type: "single", default_color: "#10b981" }, geojson_file: "coffret.geojson", fields: [{ name: "id_objet", type: "Identifiant" }, { name: "observation", type: "Texte" }] } } };
  currentProject = { name: "Demo_QGIS", folderId: null, mediaFolderId: null, mediaFilesDriveMap: {}, schema: demoSchema, geojsonData: { coffret: { type: "FeatureCollection", features: [{ type: "Feature", properties: { id_objet: 1, observation: "Coffret test" }, geometry: { type: "Point", coordinates: [-5.3688, 35.5789] } }] } }, layerFileIds: {}, leafletLayers: {}, layerVisibility: {} };
  renderAllProjectLayers(); zoomToProjectExtent();
  document.getElementById("header-project-name").textContent = "Projet : Demo_QGIS";
}

function openFeatureModal(ctx) { activeFormContext = ctx; if (ctx.mode === "consult") renderConsultationView(ctx); else renderEditFormView(ctx); document.getElementById("feature-form-modal").classList.remove("hidden"); }
function openFeatureFormModal(ctx) { openFeatureModal(ctx); }
function switchToEditFormView() { if (!activeFormContext) return; activeFormContext.mode = "edit"; renderEditFormView(activeFormContext); }

async function renderConsultationView(ctx) {
  const consultEl = document.getElementById("feature-consultation-view");
  const formEl = document.getElementById("dynamic-feature-form");
  consultEl.classList.remove("hidden"); formEl.classList.add("hidden");
  document.getElementById("form-mode-badge").textContent = "Consultation";
  document.getElementById("form-modal-title").textContent = ctx.layerName;
  document.getElementById("btn-switch-to-edit").classList.remove("hidden");
  document.getElementById("btn-save-feature").classList.add("hidden");
  document.getElementById("btn-delete-feature").classList.add("hidden");
  const props = ctx.properties || {}; const keys = Object.keys(props);
  let html = ""; const mediaToLoad = [];
  keys.forEach((key, idx) => {
    const val = props[key]; const dVal = (val !== null && val !== undefined && String(val).trim() !== "") ? String(val) : "—";
    if (dVal.startsWith("media/") || /\.(jpg|jpeg|png|webp|mp4|webm|mp3|wav)$/i.test(dVal)) {
      const cid = `consult-media-${idx}`; mediaToLoad.push({ cid, relPath: dVal });
      html += `<div class="p-3.5 rounded-2xl bg-white border border-slate-200 space-y-2"><p class="text-[11px] font-bold uppercase text-slate-400">${key}</p><div id="${cid}" class="text-xs text-slate-500">Chargement...</div></div>`;
    } else html += `<div class="p-3.5 rounded-2xl bg-white border border-slate-200 flex items-center justify-between gap-3"><span class="text-xs font-bold text-slate-500">${key}</span><span class="text-sm font-semibold text-slate-900">${dVal}</span></div>`;
  });
  consultEl.innerHTML = html || `<p class="text-xs text-slate-400 text-center py-6">Aucun attribut.</p>`;
  for (const m of mediaToLoad) {
    const box = document.getElementById(m.cid); if (!box) continue;
    let url = localMediaPreviewMap[m.relPath] || null;
    if (!url && accessToken && currentProject.mediaFilesDriveMap?.[m.relPath]) {
      try { url = URL.createObjectURL(await (await driveFetch(`https://www.googleapis.com/drive/v3/files/${currentProject.mediaFilesDriveMap[m.relPath]}?alt=media`)).blob()); localMediaPreviewMap[m.relPath] = url; } catch (_) {}
    }
    if (url) {
      if (/\.(mp4|mov)$/i.test(m.relPath)) box.innerHTML = `<video src="${url}" controls class="w-full max-h-56 rounded-xl bg-black"></video>`;
      else if (/\.(webm|mp3|wav)$/i.test(m.relPath)) box.innerHTML = `<audio src="${url}" controls class="w-full"></audio>`;
      else box.innerHTML = `<img src="${url}" class="w-full max-h-64 object-cover rounded-xl border border-slate-200" />`;
    } else box.innerHTML = `<span class="text-slate-600">${m.relPath}</span>`;
  }
}

function renderEditFormView(ctx) {
  const consultEl = document.getElementById("feature-consultation-view");
  const formEl = document.getElementById("dynamic-feature-form");
  consultEl.classList.add("hidden"); formEl.classList.remove("hidden"); formEl.innerHTML = "";
  const isCreate = ctx.mode === "create";
  document.getElementById("form-mode-badge").textContent = isCreate ? "Nouveau" : "Modification";
  document.getElementById("form-modal-title").textContent = isCreate ? `Nouveau : ${ctx.layerName}` : `Modifier : ${ctx.layerName}`;
  document.getElementById("btn-switch-to-edit").classList.add("hidden");
  document.getElementById("btn-save-feature").classList.remove("hidden");
  document.getElementById("btn-delete-feature").classList.toggle("hidden", isCreate);
  const lMeta = currentProject.schema.layers[ctx.layerName];
  const idField = lMeta.id_field || "id_objet";
  if (isCreate && (ctx.properties[idField] === undefined || ctx.properties[idField] === "")) ctx.properties[idField] = getAndIncrementNextId(ctx.layerName);
  const fields = (lMeta.fields?.length > 0) ? lMeta.fields : [{ name: idField, type: "Identifiant" }];
  fields.forEach(f => {
    const val = ctx.properties[f.name] ?? "";
    const wrap = document.createElement("div"); wrap.className = "space-y-1.5";
    const lbl = document.createElement("label"); lbl.className = "block text-xs font-bold text-slate-700"; lbl.textContent = f.name; wrap.appendChild(lbl);
    if (f.name === idField) {
      const inp = document.createElement("input"); inp.type = "text"; inp.name = f.name; inp.value = val; inp.readOnly = true;
      inp.className = "w-full px-3 py-2.5 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-900 font-mono font-bold text-sm cursor-not-allowed";
      wrap.appendChild(inp); formEl.appendChild(wrap); return;
    }
    const fType = (f.type || "Texte").toLowerCase();
    if (fType === "photo") wrap.appendChild(buildMediaInputWidget(f.name, val, "image/*", "Prendre / Choisir Photo"));
    else if (fType === "vidéo" || fType === "video") wrap.appendChild(buildMediaInputWidget(f.name, val, "video/*", "Filmer / Choisir Vidéo"));
    else if (fType === "audio") wrap.appendChild(buildAudioRecorderWidget(f.name, val));
    else {
      const inp = document.createElement("input"); inp.type = fType === "nombre" ? "number" : (fType === "date" ? "date" : "text");
      inp.name = f.name; inp.value = val; inp.className = "w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm"; wrap.appendChild(inp);
    }
    formEl.appendChild(wrap);
  });
}

function buildMediaInputWidget(fieldName, existingVal, acceptMime, btnLabel) {
  const box = document.createElement("div"); box.className = "p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2";
  const hiddenInp = document.createElement("input"); hiddenInp.type = "hidden"; hiddenInp.name = fieldName; hiddenInp.value = existingVal; box.appendChild(hiddenInp);
  const fileInp = document.createElement("input"); fileInp.type = "file"; fileInp.accept = acceptMime; fileInp.setAttribute("capture", "environment"); fileInp.className = "hidden";
  const btn = document.createElement("button"); btn.type = "button"; btn.className = "w-full py-2.5 px-3 rounded-xl bg-slate-900 text-white text-xs font-bold"; btn.textContent = btnLabel; btn.onclick = () => fileInp.click();
  const txt = document.createElement("p"); txt.className = "text-[11px] text-slate-500 truncate"; txt.textContent = existingVal || "Aucun fichier";
  fileInp.onchange = (e) => {
    const file = e.target.files[0]; if (!file) return;
    const cleanName = `${fieldName}_${Date.now()}.${file.name.split(".").pop() || "bin"}`;
    const relPath = `media/${cleanName}`; hiddenInp.value = relPath; txt.textContent = relPath;
    localMediaPreviewMap[relPath] = URL.createObjectURL(file);
    pendingMediaFiles.push({ fileName: cleanName, blob: file, mimeType: file.type || "application/octet-stream" });
  };
  box.append(fileInp, btn, txt); return box;
}

function buildAudioRecorderWidget(fieldName, existingVal) {
  const box = document.createElement("div"); box.className = "p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2";
  const hiddenInp = document.createElement("input"); hiddenInp.type = "hidden"; hiddenInp.name = fieldName; hiddenInp.value = existingVal; box.appendChild(hiddenInp);
  const btn = document.createElement("button"); btn.type = "button"; btn.className = "w-full py-2.5 px-3 rounded-xl bg-rose-600 text-white text-xs font-bold"; btn.textContent = "Enregistrer Audio";
  const txt = document.createElement("p"); txt.className = "text-[11px] text-slate-500 truncate"; txt.textContent = existingVal || "Aucun audio";
  btn.onclick = async () => {
    if (activeAudioRecorder?.state === "recording") { activeAudioRecorder.stop(); btn.textContent = "Enregistrer Audio"; return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      activeAudioChunks = []; activeAudioRecorder = new MediaRecorder(stream);
      activeAudioRecorder.ondataavailable = (ev) => activeAudioChunks.push(ev.data);
      activeAudioRecorder.onstop = () => {
        const blob = new Blob(activeAudioChunks, { type: "audio/webm" });
        const fileName = `${fieldName}_${Date.now()}.webm`; const relPath = `media/${fileName}`;
        hiddenInp.value = relPath; txt.textContent = relPath; localMediaPreviewMap[relPath] = URL.createObjectURL(blob);
        pendingMediaFiles.push({ fileName, blob, mimeType: "audio/webm" }); stream.getTracks().forEach(t => t.stop());
      };
      activeAudioRecorder.start(); btn.textContent = "Arrêter";
    } catch (e) { showToast("Micro inaccessible", "warning"); }
  };
  box.append(btn, txt); return box;
}

function closeFeatureFormModal() { document.getElementById("feature-form-modal").classList.add("hidden"); activeFormContext = null; if (isEditModeActive && activeEditLayerName && typeof startDigitizingForLayer === "function") startDigitizingForLayer(activeEditLayerName); }

async function saveFeatureForm(event) {
  event.preventDefault(); if (!activeFormContext || !currentProject) return;
  const props = Object.assign({}, activeFormContext.properties);
  for (const [k, v] of new FormData(document.getElementById("dynamic-feature-form")).entries()) props[k] = v;
  const fc = currentProject.geojsonData[activeFormContext.layerName];
  if (activeFormContext.mode === "create") fc.features.push({ type: "Feature", properties: props, geometry: activeFormContext.geometry });
  else if (activeFormContext.featureIndex >= 0) fc.features[activeFormContext.featureIndex].properties = props;
  unsyncedOperationsCount++; updatePendingBadge(); await saveProjectToIndexedDB(); renderAllProjectLayers(); closeFeatureFormModal(); showToast("Sauvegardé ✔", "check");
}

async function deleteCurrentFeature() {
  if (!activeFormContext || activeFormContext.mode !== "edit") return;
  currentProject.geojsonData[activeFormContext.layerName].features.splice(activeFormContext.featureIndex, 1);
  unsyncedOperationsCount++; updatePendingBadge(); await saveProjectToIndexedDB(); renderAllProjectLayers(); closeFeatureFormModal();
}

function updatePendingBadge() {
  const b = document.getElementById("pending-badge");
  if (unsyncedOperationsCount > 0) { b.textContent = unsyncedOperationsCount; b.classList.remove("hidden"); } else b.classList.add("hidden");
}

async function syncToGoogleDrive() {
  if (!currentProject) { showToast("Aucun projet.", "warning"); return; }
  if (isDemoMode || !accessToken) { openAuthModal(); return; }
  showToast("Synchronisation vers Google Drive...", "info");
  try {
    if (pendingMediaFiles.length > 0) {
      let mid = currentProject.mediaFolderId;
      if (!mid) {
        mid = (await (await driveFetch("https://www.googleapis.com/drive/v3/files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "media", mimeType: "application/vnd.google-apps.folder", parents: [currentProject.folderId] }) })).json()).id;
        currentProject.mediaFolderId = mid;
      }
      for (const item of pendingMediaFiles) {
        const up = await uploadBinaryToDrive(item.blob, item.fileName, item.mimeType, mid);
        if (up?.id) currentProject.mediaFilesDriveMap[`media/${item.fileName}`] = up.id;
      }
      pendingMediaFiles = [];
    }
    for (const lName of Object.keys(currentProject.schema.layers || {})) {
      const blob = new Blob([JSON.stringify(currentProject.geojsonData[lName], null, 2)], { type: "application/geo+json" });
      const eid = currentProject.layerFileIds[lName];
      if (eid) await driveFetch(`https://www.googleapis.com/upload/drive/v3/files/${eid}?uploadType=media`, { method: "PATCH", headers: { "Content-Type": "application/geo+json" }, body: blob });
      else currentProject.layerFileIds[lName] = (await uploadBinaryToDrive(blob, `${lName}.geojson`, "application/geo+json", currentProject.folderId)).id;
    }
    unsyncedOperationsCount = 0; updatePendingBadge(); await saveProjectToIndexedDB(); showToast("Sync Drive réussie ✔", "check");
  } catch (err) { showToast("Erreur Sync : " + err.message, "warning"); }
}

async function uploadBinaryToDrive(blob, fileName, mimeType, parentId) {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify({ name: fileName, parents: [parentId] })], { type: "application/json" }));
  form.append("file", blob);
  return await (await driveFetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name", { method: "POST", body: form })).json();
}

function showToast(msg, type = "info") {
  const t = document.getElementById("toast"); document.getElementById("toast-msg").textContent = msg;
  document.getElementById("toast-icon").className = type === "check" ? "ph-bold ph-check-circle text-emerald-400 text-base shrink-0" : (type === "warning" ? "ph-bold ph-warning-circle text-amber-400 text-base shrink-0" : "ph-bold ph-info text-sky-400 text-base shrink-0");
  t.classList.remove("hidden"); clearTimeout(window.__toastTimer); window.__toastTimer = setTimeout(() => t.classList.add("hidden"), 4000);
}
