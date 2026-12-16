
let isGpsTrackActive = false;
let gpsTrackCoords = [];
let gpsTrackPolyline = null;

let isMeasureActive = false;
let measurePoints = [];
let measureLayerGroup = null;

function stopAllTools() {
  toggleEditMode(false);
  toggleMeasureTool(false);
}

// =========================================================================
// MODE ÉDITION QGIS (BARRE D'OUTILS DROITE)
// =========================================================================
function toggleEditMode(forceState = null) {
  if (!currentProject) {
    showToast("Chargez d'abord un projet.", "warning");
    return;
  }
  const nextState = forceState !== null ? forceState : !isEditModeActive;
  const btn = document.getElementById("btn-toggle-edit");
  const lbl = document.getElementById("edit-btn-label");
  const mapEl = document.getElementById("map");

  if (!nextState) {
    isEditModeActive = false;
    activeEditLayerName = null;
    cancelDigitizing(true);
    mapEl.classList.remove("qgis-edit-cursor");
    btn.className = "w-full py-2 px-1 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 flex flex-col items-center justify-center gap-1 transition active:scale-95";
    lbl.textContent = "Édition";
    return;
  }

  // Désactiver l'outil mesure si actif
  toggleMeasureTool(false);

  const layerNames = currentProject.schema.layer_order || Object.keys(currentProject.schema.layers || {});
  if (layerNames.length === 1) activateEditingForLayer(layerNames[0]);
  else openLayerPickerModal();
}

function openLayerPickerModal() {
  const listEl = document.getElementById("layer-picker-list");
  const layersObj = currentProject.schema.layers || {};
  const layerNames = currentProject.schema.layer_order || Object.keys(layersObj);
  listEl.innerHTML = "";
  layerNames.forEach(lName => {
    const lMeta = layersObj[lName];
    const btn = document.createElement("button");
    btn.className = "w-full p-3.5 rounded-2xl bg-slate-800 hover:bg-slate-700 border border-slate-700 flex items-center justify-between text-left transition";
    btn.innerHTML = `
      <div class="flex items-center gap-3">
        <span class="w-4 h-4 rounded-full border-2 border-white" style="background:${lMeta.color || '#10b981'}"></span>
        <div><p class="font-bold text-sm text-white">${lName}</p><p class="text-[11px] text-slate-400">Géométrie : ${lMeta.geometry}</p></div>
      </div>
      <i class="ph-bold ph-pencil-simple text-amber-400 text-lg"></i>
    `;
    btn.onclick = () => { closeLayerPickerModal(); activateEditingForLayer(lName); };
    listEl.appendChild(btn);
  });
  document.getElementById("layer-picker-modal").classList.remove("hidden");
}

function closeLayerPickerModal() { document.getElementById("layer-picker-modal").classList.add("hidden"); }

function activateEditingForLayer(layerName) {
  isEditModeActive = true;
  activeEditLayerName = layerName;
  document.getElementById("map").classList.add("qgis-edit-cursor");
  const btn = document.getElementById("btn-toggle-edit");
  btn.className = "w-full py-2 px-1 rounded-xl bg-amber-500 text-slate-950 font-extrabold shadow-lg flex flex-col items-center justify-center gap-1 transition active:scale-95";
  document.getElementById("edit-btn-label").textContent = "Actif ✔";
  startDigitizingForLayer(layerName);
}

function startDigitizingForLayer(layerName) {
  cancelDigitizing(true);
  const lMeta = currentProject.schema.layers[layerName];
  const geomType = (lMeta.geometry || "Point").toLowerCase();
  const cleanType = geomType.includes("polygon") ? "Polygon" : (geomType.includes("line") ? "LineString" : "Point");

  digitizingState = { layerName, geomType: cleanType, coords: [], tempLayerGroup: L.layerGroup().addTo(map) };
  document.getElementById("digitize-banner").classList.remove("hidden");
  document.getElementById("btn-digitize-gps").classList.remove("hidden");
  document.getElementById("digitize-title").textContent = `Dessin QGIS (${cleanType}) : ${layerName}`;

  if (cleanType === "Point") {
    document.getElementById("digitize-hint").textContent = "Cliquez sur la carte ou sur GPS";
    document.getElementById("btn-digitize-finish").classList.add("hidden");
    document.getElementById("btn-digitize-undo").classList.add("hidden");
  } else {
    document.getElementById("digitize-hint").textContent = "Placez les sommets puis cliquez sur Terminer";
    document.getElementById("btn-digitize-finish").classList.remove("hidden");
    document.getElementById("btn-digitize-undo").classList.remove("hidden");
  }
}

function handleMapTapForDigitizing(lat, lng) {
  if (!digitizingState) return;
  const pt = [Number(lng.toFixed(7)), Number(lat.toFixed(7))];
  if (digitizingState.geomType === "Point") {
    openFeatureModal({ mode: "create", layerName: digitizingState.layerName, geometry: { type: "Point", coordinates: pt }, properties: {} });
    return;
  }
  digitizingState.coords.push(pt);
  redrawTempDigitizingShape();
}

function addVertexFromGPS() {
  if (!userLocation) { showToast("Activez d'abord le bouton GPS à droite.", "warning"); return; }
  handleMapTapForDigitizing(userLocation.lat, userLocation.lng);
}

function undoLastVertex() {
  if (isMeasureActive) {
    measurePoints.pop();
    redrawMeasureGeometry();
    return;
  }
  if (!digitizingState || digitizingState.coords.length === 0) return;
  digitizingState.coords.pop();
  redrawTempDigitizingShape();
}

function redrawTempDigitizingShape() {
  if (!digitizingState) return;
  digitizingState.tempLayerGroup.clearLayers();
  const latlngs = digitizingState.coords.map(c => [c[1], c[0]]);
  latlngs.forEach(ll => L.circleMarker(ll, { radius: 6, color: "#ffffff", weight: 2, fillColor: "#f59e0b", fillOpacity: 1 }).addTo(digitizingState.tempLayerGroup));
  if (latlngs.length >= 2) {
    if (digitizingState.geomType === "Polygon") L.polygon(latlngs, { color: "#f59e0b", weight: 3, fillColor: "#f59e0b", fillOpacity: 0.25 }).addTo(digitizingState.tempLayerGroup);
    else L.polyline(latlngs, { color: "#f59e0b", weight: 3.5 }).addTo(digitizingState.tempLayerGroup);
  }
}

function finishDigitizing() {
  if (!digitizingState) return;
  const { layerName, geomType, coords } = digitizingState;
  if (geomType === "LineString" && coords.length < 2) { showToast("Minimum 2 sommets.", "warning"); return; }
  if (geomType === "Polygon" && coords.length < 3) { showToast("Minimum 3 sommets.", "warning"); return; }

  const geometry = geomType === "LineString"
    ? { type: "LineString", coordinates: coords }
    : { type: "Polygon", coordinates: [[...coords, coords[0]]] };

  if (digitizingState.tempLayerGroup) map.removeLayer(digitizingState.tempLayerGroup);
  digitizingState = null;
  document.getElementById("digitize-banner").classList.add("hidden");
  openFeatureModal({ mode: "create", layerName, geometry, properties: {} });
}

function cancelDigitizing(silent = false) {
  if (digitizingState && digitizingState.tempLayerGroup) map.removeLayer(digitizingState.tempLayerGroup);
  digitizingState = null;
  document.getElementById("digitize-banner").classList.add("hidden");
  if (!silent) showToast("Tracé annulé", "info");
}

// =========================================================================
// OUTIL DE MESURE RAPIDE (DISTANCE & SURFACE)
// =========================================================================
function toggleMeasureTool(forceState = null) {
  const nextState = forceState !== null ? forceState : !isMeasureActive;
  const btn = document.getElementById("btn-measure-tool");
  const mapEl = document.getElementById("map");

  if (!nextState) {
    isMeasureActive = false;
    measurePoints = [];
    if (measureLayerGroup) { map.removeLayer(measureLayerGroup); measureLayerGroup = null; }
    btn.className = "w-full py-2 px-1 rounded-xl hover:bg-slate-800 text-slate-300 flex flex-col items-center justify-center gap-1 transition active:scale-95";
    if (!isEditModeActive) {
      mapEl.classList.remove("qgis-edit-cursor");
      document.getElementById("digitize-banner").classList.add("hidden");
    }
    return;
  }

  toggleEditMode(false);
  isMeasureActive = true;
  measurePoints = [];
  measureLayerGroup = L.layerGroup().addTo(map);
  mapEl.classList.add("qgis-edit-cursor");
  btn.className = "w-full py-2 px-1 rounded-xl bg-purple-600 text-white font-bold flex flex-col items-center justify-center gap-1 transition active:scale-95";

  document.getElementById("digitize-banner").classList.remove("hidden");
  document.getElementById("btn-digitize-gps").classList.add("hidden");
  document.getElementById("btn-digitize-finish").classList.add("hidden");
  document.getElementById("btn-digitize-undo").classList.remove("hidden");
  document.getElementById("digitize-title").textContent = "Outil Mesure SIG";
  document.getElementById("digitize-hint").textContent = "Touchez la carte pour mesurer distance / surface";
}

function handleMeasureClick(lat, lng) {
  measurePoints.push(L.latLng(lat, lng));
  redrawMeasureGeometry();
}

function redrawMeasureGeometry() {
  if (!measureLayerGroup) return;
  measureLayerGroup.clearLayers();
  measurePoints.forEach(p => {
    L.circleMarker(p, { radius: 5, color: "#ffffff", weight: 2, fillColor: "#a855f7", fillOpacity: 1 }).addTo(measureLayerGroup);
  });

  if (measurePoints.length >= 2) {
    let distMeters = 0;
    for (let i = 1; i < measurePoints.length; i++) {
      distMeters += measurePoints[i - 1].distanceTo(measurePoints[i]);
    }
    const distStr = distMeters >= 1000 ? `${(distMeters / 1000).toFixed(3)} km` : `${distMeters.toFixed(1)} m`;

    if (measurePoints.length >= 3) {
      L.polygon(measurePoints, { color: "#a855f7", weight: 3, fillColor: "#a855f7", fillOpacity: 0.2 }).addTo(measureLayerGroup);
      const areaSqm = computeGeodesicArea(measurePoints);
      const areaStr = areaSqm >= 10000 ? `${(areaSqm / 10000).toFixed(3)} ha` : `${Math.round(areaSqm)} m²`;
      document.getElementById("digitize-hint").textContent = `Périmètre : ${distStr} | Surface : ${areaStr}`;
    } else {
      L.polyline(measurePoints, { color: "#a855f7", weight: 3.5, dashArray: "6, 4" }).addTo(measureLayerGroup);
      document.getElementById("digitize-hint").textContent = `Distance : ${distStr}`;
    }
  } else {
    document.getElementById("digitize-hint").textContent = "Touchez un 2e point pour mesurer";
  }
}

function computeGeodesicArea(latLngs) {
  const R = 6378137;
  let area = 0;
  const len = latLngs.length;
  for (let i = 0; i < len; i++) {
    const p1 = latLngs[i];
    const p2 = latLngs[(i + 1) % len];
    area += ((p2.lng - p1.lng) * Math.PI / 180) *
            (2 + Math.sin(p1.lat * Math.PI / 180) + Math.sin(p2.lat * Math.PI / 180));
  }
  return Math.abs(area * R * R / 2);
}

// =========================================================================
// PARCOURS GPS CONTINU
// =========================================================================
function toggleGpsTrackRecording() {
  if (!currentProject) { showToast("Chargez d'abord un projet.", "warning"); return; }
  const icon = document.getElementById("gps-track-icon");

  if (!isGpsTrackActive) {
    isGpsTrackActive = true;
    gpsTrackCoords = [];
    if (gpsTrackPolyline) map.removeLayer(gpsTrackPolyline);
    gpsTrackPolyline = L.polyline([], { color: "#f59e0b", weight: 4, dashArray: "6, 6" }).addTo(map);
    icon.className = "ph-bold ph-stop-circle text-xl text-rose-500 animate-pulse";
    if (!gpsWatchId) toggleGPS();
    showToast("Enregistrement parcours GPS démarré", "info");
  } else {
    isGpsTrackActive = false;
    icon.className = "ph-bold ph-path text-xl text-amber-400";
    if (gpsTrackCoords.length >= 2) {
      const layers = currentProject.schema.layers || {};
      const lineLayer = Object.keys(layers).find(k => (layers[k].geometry || "").toLowerCase().includes("line")) || Object.keys(layers)[0];
      openFeatureModal({
        mode: "create",
        layerName: lineLayer,
        geometry: { type: "LineString", coordinates: gpsTrackCoords },
        properties: {}
      });
    } else {
      showToast("Parcours trop court (< 2 points).", "warning");
    }
    if (gpsTrackPolyline) { map.removeLayer(gpsTrackPolyline); gpsTrackPolyline = null; }
  }
}

function handleGpsTrackPosition(lat, lng) {
  if (!isGpsTrackActive) return;
  const pt = [Number(lng.toFixed(7)), Number(lat.toFixed(7))];
  const last = gpsTrackCoords[gpsTrackCoords.length - 1];
  if (!last || Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 0.00002) {
    gpsTrackCoords.push(pt);
    if (gpsTrackPolyline) gpsTrackPolyline.addLatLng([lat, lng]);
  }
}
