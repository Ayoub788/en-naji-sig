    // =========================================================================
    // 1. GLOBAL STATE & HARDCODED GOOGLE OAUTH2 WEB CLIENT CONFIGURATION
    // =========================================================================
    const GOOGLE_CLIENT_ID = "467796614097-uvm8pv3c1f81rgti1m3svsrdfh3hr9kp.apps.googleusercontent.com";
    const DRIVE_SCOPES = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile";
    const DRIVE_ROOT_NAME = "Naji_SIG_Cloud";

    let map;
    let basemaps = {};
    let currentBasemapKey = "hybrid";

    let gpsWatchId = null;
    let userLocation = null; // { lat, lng, accuracy }
    let gpsMarker = null;
    let gpsCircle = null;

    let accessToken = null;
    let tokenClient = null;
    let isDemoMode = false;

    let currentProject = null; // { id, name, schema, layersData: { layerName: GeoJSON }, leafletLayers: { layerName: L.GeoJSON } }
    let pendingMediaFiles = []; // [{ filename, relPath, blob, mimeType }]
    let unsyncedOperationsCount = 0;

    // Digitizing state
    let digitizingState = null; // { layerName, geomType, vertices: [[lat, lng], ...], shapeLayer, handleLayer }

    // Active form context
    let activeFormContext = null; // { layerName, featureIndex (null if new), geometry, mediaDrafts: { fieldName: { filename, relPath, blob, mimeType } } }
    let activeAudioRecorder = null;
    let activeAudioChunks = [];

    // ===== DESSIN PRO & SYMBOLOGIE PRO state =====
    let editModeActive = false; // Mode Édition QGIS : false = consultation (lecture seule), true = édition/dessin
    let activeEditLayer = null; // Couche choisie pour l'édition (bouton « Activer Édition »)
    let editSession = null; // { layerName, feature, featureIndex, coords, handleLayer, outline, outlineIsPolygon }
    let trackingState = null; // { layerName, minDistM, lastVertex }
    let shapeDrawState = null; // { mode: 'circle'|'rect'|'buffer', layerName, step, firstCorner, tempLayer }
    let snapEnabled = true;
    const SNAP_TOLERANCE_PX = 20;

    // =========================================================================
    // 2. INITIALIZE MAP (Tétouan, Morocco default center)
    // =========================================================================
    window.addEventListener("DOMContentLoaded", () => {
      initMap();
    });

    function initMap() {
      map = L.map("map", {
        zoomControl: true,
        attributionControl: true
      }).setView([35.5785, -5.3684], 15);

      basemaps = {
        hybrid: L.tileLayer("https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}", {
          maxZoom: 21,
          attribution: "Google Hybride"
        }),
        satellite: L.tileLayer("https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}", {
          maxZoom: 21,
          attribution: "Google Satellite"
        }),
        osm: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: "© OpenStreetMap"
        })
      };

      basemaps.hybrid.addTo(map);

      map.on("click", (e) => {
        if (shapeDrawState) {
          handleShapeDrawClick(e.latlng.lat, e.latlng.lng);
          return;
        }
        if (digitizingState) {
          handleMapTapForDigitizing(e.latlng.lat, e.latlng.lng);
        }
      });
    }

    function cycleBasemap() {
      const keys = Object.keys(basemaps);
      map.removeLayer(basemaps[currentBasemapKey]);
      const nextIdx = (keys.indexOf(currentBasemapKey) + 1) % keys.length;
      currentBasemapKey = keys[nextIdx];
      basemaps[currentBasemapKey].addTo(map);
      const labels = { hybrid: "Google Hybride", satellite: "Google Satellite", osm: "OpenStreetMap" };
      showToast(`Fond de carte : ${labels[currentBasemapKey]}`, "globe");
    }

    function zoomToProjectExtent() {
      if (!currentProject) return;
      const bounds = L.latLngBounds([]);
      Object.values(currentProject.leafletLayers).forEach(lg => {
        if (lg && lg.getBounds && lg.getBounds().isValid()) {
          bounds.extend(lg.getBounds());
        }
      });
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [40, 40] });
      }
    }

    // =========================================================================
    // 3. REAL-TIME GPS TRACKING & QUICK CAPTURE
    // =========================================================================
    function toggleGPS() {
      if (!navigator.geolocation) {
        showToast("GPS non supporté sur cet appareil", "warning");
        return;
      }

      if (gpsWatchId !== null) {
        if (userLocation) {
          map.setView([userLocation.lat, userLocation.lng], 18);
          showToast("Centré sur votre position GPS", "crosshair");
        }
        return;
      }

      document.getElementById("gps-pill").classList.remove("hidden");
      document.getElementById("gps-icon").classList.replace("text-slate-300", "text-sky-400");
      showToast("Activation du GPS terrain...", "crosshair");

      gpsWatchId = navigator.geolocation.watchPosition(
        (pos) => {
          const { latitude, longitude, accuracy } = pos.coords;
          const isFirstFix = !userLocation;
          userLocation = { lat: latitude, lng: longitude, accuracy };

          document.getElementById("gps-coords-text").textContent =
            `${latitude.toFixed(6)}, ${longitude.toFixed(6)} (±${Math.round(accuracy)}m)`;

          if (!gpsMarker) {
            const pulseIcon = L.divIcon({
              className: "",
              html: `<div class="gps-pulse"></div>`,
              iconSize: [18, 18],
              iconAnchor: [9, 9]
            });
            gpsMarker = L.marker([latitude, longitude], { icon: pulseIcon, zIndexOffset: 1000 }).addTo(map);
            gpsCircle = L.circle([latitude, longitude], {
              radius: accuracy,
              color: "#0ea5e9",
              fillColor: "#0ea5e9",
              fillOpacity: 0.15,
              weight: 1
            }).addTo(map);
          } else {
            gpsMarker.setLatLng([latitude, longitude]);
            gpsCircle.setLatLng([latitude, longitude]).setRadius(accuracy);
          }

          if (isFirstFix) {
            map.setView([latitude, longitude], 18);
          }

          // DESSIN PRO : trace automatique (Mode Parcours GPS)
          handleGPSUpdateForTracking();
        },
        () => {
          showToast("Erreur GPS : autorisez la localisation", "warning");
          document.getElementById("gps-coords-text").textContent = "GPS indisponible";
        },
        { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
      );
    }

    function capturePointAtCurrentGPS() {
      if (!currentProject) {
        showToast("Ouvrez d'abord un projet", "warning");
        openAuthModal();
        return;
      }
      if (!editModeActive) {
        showToast("Mode consultation — activez « Activer Édition » pour capturer un point", "warning");
        return;
      }
      if (!userLocation) {
        toggleGPS();
        showToast("Acquisition GPS en cours, réessayez dès que le point bleu apparaît", "crosshair");
        return;
      }

      const pointLayers = Object.entries(currentProject.schema.layers || {})
        .filter(([, meta]) => (meta.geometry || "").toLowerCase().includes("point"))
        .map(([name]) => name);

      if (pointLayers.length === 0) {
        showToast("Aucune couche de type Point dans ce projet", "warning");
        return;
      }

      const targetLayer = pointLayers[0];
      const geometry = { type: "Point", coordinates: [userLocation.lng, userLocation.lat] };
      openFeatureForm(targetLayer, null, geometry, {});
    }

    // =========================================================================
    // 4. DEMO PROJECT (Matches user's QGIS test project "app_test_snc" / "CARE")
    // =========================================================================
    function loadDemoProject() {
      isDemoMode = true;
      closeAuthModal();

      const demoSchema = {
        project_name: "app_test_snc",
        crs: "EPSG:4326",
        layer_order: ["CARE", "Points_Terrain"],
        layers: {
          CARE: {
            geometry: "Polygon",
            color: "#e63946",
            geojson_file: "CARE.geojson",
            fields: [
              { name: "id", type: "Nombre", choices: [] },
              { name: "test", type: "Texte", choices: [] },
              { name: "image", type: "Photo", choices: [] },
              { name: "etat_zone", type: "Liste de choix", choices: ["Conforme", "À inspecter", "Urgent"] }
            ]
          },
          Points_Terrain: {
            geometry: "Point",
            color: "#10b981",
            geojson_file: "Points_Terrain.geojson",
            fields: [
              { name: "nom_objet", type: "Texte", choices: [] },
              { name: "etat", type: "Liste de choix", choices: ["Bon", "Moyen", "Dégradé", "Urgent"] },
              { name: "photo_terrain", type: "Photo", choices: [] },
              { name: "video_terrain", type: "Vidéo", choices: [] },
              { name: "note_vocale", type: "Audio", choices: [] }
            ]
          }
        }
      };

      const demoGeoJSON = {
        CARE: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {
                id: 1,
                test: "ayoub naji",
                image: "",
                etat_zone: "Conforme"
              },
              geometry: {
                type: "Polygon",
                coordinates: [[
                  [-5.3642, 35.5748],
                  [-5.3621, 35.5754],
                  [-5.3612, 35.5731],
                  [-5.3634, 35.5724],
                  [-5.3642, 35.5748]
                ]]
              }
            }
          ]
        },
        Points_Terrain: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {
                nom_objet: "Poteau P-01",
                etat: "Bon",
                photo_terrain: "",
                video_terrain: "",
                note_vocale: ""
              },
              geometry: {
                type: "Point",
                coordinates: [-5.3626, 35.5739]
              }
            }
          ]
        }
      };

      mountProject({
        id: "demo",
        name: "app_test_snc",
        schema: demoSchema,
        layersData: demoGeoJSON
      });

      document.getElementById("badge-mode").textContent = "Mode Démo";
      document.getElementById("badge-mode").className = "text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30";
      showToast("Projet Démo 'app_test_snc' chargé !", "check");
    }

    // =========================================================================
    // 5. 1-CLICK GMAIL OAUTH2 & GOOGLE DRIVE API v3 INTEGRATION
    // =========================================================================
    function openAuthModal() { document.getElementById("auth-modal").classList.remove("hidden"); }
    function closeAuthModal() { document.getElementById("auth-modal").classList.add("hidden"); }
    function openProjectsModal() { document.getElementById("projects-modal").classList.remove("hidden"); }
    function closeProjectsModal() { document.getElementById("projects-modal").classList.add("hidden"); }

    function handleProjectsButtonClick() {
      if (accessToken) {
        fetchCloudProjects();
      } else {
        openAuthModal();
      }
    }

    function connectGoogleDrive() {
      if (!window.google || !google.accounts || !google.accounts.oauth2) {
        showToast("Chargement des services Google en cours, réessayez...", "warning");
        return;
      }

      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: DRIVE_SCOPES,
        callback: async (tokenResponse) => {
          if (tokenResponse.error) {
            showToast("Connexion Google annulée ou refusée", "warning");
            return;
          }
          accessToken = tokenResponse.access_token;
          isDemoMode = false;

          let userEmail = "Connecté (Gmail)";
          try {
            const uRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
              headers: { Authorization: `Bearer ${accessToken}` }
            });
            if (uRes.ok) {
              const uData = await uRes.json();
              if (uData.email) userEmail = uData.email;
            }
          } catch (_) {}

          document.getElementById("badge-mode").textContent = "Cloud ✔";
          document.getElementById("badge-mode").className = "text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/30";
          document.getElementById("auth-user-info").classList.remove("hidden");
          document.getElementById("auth-status-label").textContent = userEmail;

          closeAuthModal();
          await fetchCloudProjects();
        }
      });

      tokenClient.requestAccessToken({ prompt: "consent" });
    }

    async function driveFetch(url, options = {}) {
      const headers = Object.assign({}, options.headers || {}, {
        Authorization: `Bearer ${accessToken}`
      });
      const res = await fetch(url, Object.assign({}, options, { headers }));
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Drive API (${res.status}): ${errText}`);
      }
      return res;
    }

    async function fetchCloudProjects() {
      openProjectsModal();
      const listEl = document.getElementById("projects-list");
      listEl.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Recherche du dossier '${DRIVE_ROOT_NAME}'...</p>`;

      try {
        const qRoot = encodeURIComponent(`name='${DRIVE_ROOT_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
        const rootRes = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${qRoot}&fields=files(id,name)`);
        const rootData = await rootRes.json();

        if (!rootData.files || rootData.files.length === 0) {
          listEl.innerHTML = `<p class="text-xs text-rose-400 text-center py-6">Dossier '${DRIVE_ROOT_NAME}' introuvable sur Drive. Publiez d'abord un projet depuis QGIS.</p>`;
          return;
        }

        const rootId = rootData.files[0].id;
        const qSub = encodeURIComponent(`'${rootId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`);
        const subRes = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${qSub}&fields=files(id,name,modifiedTime)`);
        const subData = await subRes.json();

        if (!subData.files || subData.files.length === 0) {
          listEl.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Aucun projet trouvé dans '${DRIVE_ROOT_NAME}'.</p>`;
          return;
        }

        listEl.innerHTML = "";
        subData.files.forEach(folder => {
          const btn = document.createElement("button");
          btn.className = "w-full p-3.5 rounded-2xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700 hover:border-emerald-500/50 flex items-center justify-between text-left transition";
          btn.innerHTML = `
            <div class="flex items-center gap-3">
              <div class="w-10 h-10 rounded-xl bg-emerald-600/20 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
                <i class="ph-bold ph-map-trifold text-lg"></i>
              </div>
              <div>
                <p class="font-bold text-sm text-white">${folder.name}</p>
                <p class="text-[11px] text-slate-400">Paquet QGIS • Naji_SIG_Cloud</p>
              </div>
            </div>
            <i class="ph-bold ph-caret-right text-slate-400"></i>
          `;
          btn.onclick = () => loadProjectFromDrive(folder.id, folder.name);
          listEl.appendChild(btn);
        });
      } catch (err) {
        listEl.innerHTML = `<p class="text-xs text-rose-400 text-center py-6">Erreur : ${err.message}</p>`;
      }
    }

    async function loadProjectFromDrive(folderId, folderName) {
      const listEl = document.getElementById("projects-list");
      listEl.innerHTML = `<p class="text-xs text-slate-300 text-center py-6">Téléchargement de '${folderName}'...</p>`;

      try {
        const qFiles = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
        const filesRes = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${qFiles}&fields=files(id,name)`);
        const filesData = await filesRes.json();
        const files = filesData.files || [];

        const schemaFile = files.find(f => f.name === "project_schema.json");
        if (!schemaFile) {
          throw new Error("project_schema.json introuvable dans ce projet.");
        }

        const schemaRes = await driveFetch(`https://www.googleapis.com/drive/v3/files/${schemaFile.id}?alt=media`);
        const schema = await schemaRes.json();

        const layersData = {};
        const fileIdsMap = {};
        files.forEach(f => { fileIdsMap[f.name] = f.id; });

        for (const [layerName, lMeta] of Object.entries(schema.layers || {})) {
          const gjName = lMeta.geojson_file;
          if (gjName && fileIdsMap[gjName]) {
            const gjRes = await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileIdsMap[gjName]}?alt=media`);
            layersData[layerName] = await gjRes.json();
          } else {
            layersData[layerName] = { type: "FeatureCollection", features: [] };
          }
        }

        // QGIS .qml — import automatique de la symbologie (renderer-v2)
        const qmlStyles = {};
        for (const [layerName, lMeta] of Object.entries(schema.layers || {})) {
          const baseName = (lMeta.geojson_file || `${layerName}.geojson`).replace(/\.geojson$/i, "");
          const qmlFile = files.find(f => f.name === `${layerName}.qml` || f.name === `${baseName}.qml`);
          if (!qmlFile) continue;
          try {
            const qmlRes = await driveFetch(`https://www.googleapis.com/drive/v3/files/${qmlFile.id}?alt=media`);
            const parsed = parseQmlStyle(await qmlRes.text());
            if (parsed) qmlStyles[layerName] = parsed;
          } catch (_) { /* symbologie .qml optionnelle : on ignore l'erreur */ }
        }

        closeProjectsModal();
        mountProject({
          id: folderId,
          name: folderName,
          schema,
          layersData,
          fileIdsMap,
          qmlStyles
        });
        const qmlCount = Object.keys(qmlStyles).length;
        showToast(`Projet '${folderName}' chargé depuis Drive ✔${qmlCount ? ` (${qmlCount} symbologie(s) QGIS)` : ""}`, "check");
      } catch (err) {
        listEl.innerHTML = `<p class="text-xs text-rose-400 text-center py-6">${err.message}</p>`;
      }
    }

    // =========================================================================
    // 6. MOUNT PROJECT & RENDER LAYERS ON LEAFLET MAP
    // =========================================================================
    function mountProject(projObj) {
      if (currentProject && currentProject.leafletLayers) {
        Object.values(currentProject.leafletLayers).forEach(lg => map.removeLayer(lg));
      }

      currentProject = {
        id: projObj.id,
        name: projObj.name,
        schema: projObj.schema,
        layersData: projObj.layersData,
        fileIdsMap: projObj.fileIdsMap || {},
        qmlStyles: projObj.qmlStyles || {},
        leafletLayers: {},
        visibility: {},
        styles: {}
      };

      // Le projet change : la couche d'édition choisie n'est plus garantie
      activeEditLayer = null;
      if (typeof updateEditionButtonUI === "function") updateEditionButtonUI();

      pendingMediaFiles = [];
      resetUnsyncedCount();

      document.getElementById("header-project-name").textContent = `Projet : ${projObj.name}`;

      const layerNames = projObj.schema.layer_order || Object.keys(projObj.schema.layers || {});
      document.getElementById("layer-count").textContent = layerNames.length;

      layerNames.forEach(layerName => {
        currentProject.visibility[layerName] = true;
        renderSingleLayer(layerName);
      });

      refreshLayersDrawerUI();
      zoomToProjectExtent();
    }

    // ===== SYMBOLOGIE PRO : configuration de style par couche =====
    // Tailles par défaut agrandies pour la lisibilité sur mobile :
    // points radius 11px + bordure blanche épaisse, lignes/polygones weight 3.5
    function getLayerStyleCfg(layerName) {
      if (!currentProject.styles) currentProject.styles = {};
      if (!currentProject.styles[layerName]) {
        const meta = currentProject.schema.layers[layerName] || {};
        const qml = (currentProject.qmlStyles || {})[layerName] || {};
        currentProject.styles[layerName] = {
          color: qml.color || meta.color || "#3388ff",
          strokeColor: qml.strokeColor || "",
          weight: qml.weight || 3.5,
          dashArray: qml.dashArray || "",
          arrow: false,
          fillOpacity: (qml.fillOpacity !== undefined && qml.fillOpacity !== null) ? qml.fillOpacity : 0.32,
          pointIcon: "none",
          iconSize: "medium",
          pointRadius: qml.pointRadius || 11,
          labelField: "",
          labelSize: "small",
          labelBg: "white",
          categories: qml.categories || null // { field, colors: { valeur: couleur } }
        };
      }
      return currentProject.styles[layerName];
    }

    const POINT_ICONS = {
      coffret: { icon: "ph-lightning", label: "Coffret électrique" },
      poteau: { icon: "ph-cell-tower", label: "Poteau" },
      camera: { icon: "ph-video-camera", label: "Caméra" },
      arbre: { icon: "ph-tree", label: "Arbre" },
      vanne: { icon: "ph-drop", label: "Vanne d'eau" },
      pin: { icon: "ph-map-pin", label: "Épingle" }
    };
    const ICON_SIZE_PX = { small: 22, medium: 30, large: 42 };

    function escHtml(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }

    // ===== Import QGIS .qml — parsing du XML renderer-v2 (singleSymbol & categorizedSymbol) =====
    function qmlColorToHex(c) {
      if (!c) return null;
      c = String(c).trim();
      if (c.startsWith("#")) {
        // #RRGGBBAA → #RRGGBB (l'alpha est géré séparément)
        return c.length === 9 ? c.slice(0, 7).toLowerCase() : c.toLowerCase();
      }
      const parts = c.split(",").map(Number);
      if (parts.length < 3 || parts.slice(0, 3).some(n => !isFinite(n))) return null;
      const to2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
      return `#${to2(parts[0])}${to2(parts[1])}${to2(parts[2])}`;
    }

    function qmlAlphaToOpacity(c) {
      if (!c) return null;
      const parts = String(c).split(",").map(Number);
      if (parts.length >= 4 && isFinite(parts[3])) return Math.max(0, Math.min(1, parts[3] / 255));
      return null;
    }

    function qmlPropsFromSymbol(symbolEl) {
      const props = {};
      if (!symbolEl) return props;
      symbolEl.querySelectorAll("layer > prop").forEach(p => {
        // QGIS 3 : <prop k="color">51,160,44,255</prop> (valeur = contenu texte)
        // QGIS 2 : <prop k="color" v="51,160,44,255"/> (valeur = attribut v)
        const val = p.getAttribute("v") || p.textContent;
        if (val !== null && val !== undefined && String(val).trim() !== "") {
          props[p.getAttribute("k")] = String(val).trim();
        }
      });
      return props;
    }

    function qmlStyleFromProps(props) {
      const out = {};
      const mainColor = qmlColorToHex(props.color || props.line_color || props.fill_color);
      if (mainColor) out.color = mainColor;

      const stroke = qmlColorToHex(props.outline_color || props.color_border);
      if (stroke) out.strokeColor = stroke;

      const alphaOp = qmlAlphaToOpacity(props.color || props.fill_color);
      if (alphaOp !== null) out.fillOpacity = alphaOp;

      // Épaisseur QGIS en mm → pixels (≈ 3.77 px/mm), minimum 2.5 pour rester lisible sur mobile
      let wMm = parseFloat(props.line_width != null ? props.line_width : props.outline_width);
      if (!isFinite(wMm)) wMm = 0.5;
      out.weight = Math.max(2.5, Math.min(12, Math.round(wMm * 3.77 * 2) / 2));

      // Style de trait : dash / dot (câble souterrain vs aérien)
      const ls = String(props.line_style || props.outline_style || "").toLowerCase();
      if (ls === "dash" || props.use_custom_dash === "1") out.dashArray = "8,6";
      else if (ls === "dot" || ls === "dot line") out.dashArray = "2,7";

      // Taille des points (mm) → rayon en px
      let sz = parseFloat(props.size);
      if (isFinite(sz)) out.pointRadius = Math.max(8, Math.min(18, Math.round(sz * 2.6)));

      return out;
    }

    function parseQmlStyle(xmlText) {
      try {
        const doc = new DOMParser().parseFromString(xmlText, "application/xml");
        if (doc.querySelector("parsererror")) return null;
        const renderer = doc.querySelector("renderer-v2");
        if (!renderer) return null;

        const symbols = {};
        renderer.querySelectorAll("symbols > symbol").forEach(s => {
          symbols[s.getAttribute("name")] = s;
        });

        const firstSymbol = symbols[Object.keys(symbols)[0]] || renderer.querySelector("symbols > symbol");
        const base = qmlStyleFromProps(qmlPropsFromSymbol(firstSymbol));

        // Symbologie catégorisée QGIS : renderer-v2 type="categorizedSymbol" attr="etat"
        const type = renderer.getAttribute("type") || "";
        if (type === "categorizedSymbol") {
          const field = renderer.getAttribute("attr");
          const colors = {};
          renderer.querySelectorAll("categories > category").forEach(cat => {
            const value = cat.getAttribute("value");
            const sym = symbols[cat.getAttribute("symbol")];
            if (!value || !sym) return;
            const p = qmlPropsFromSymbol(sym);
            const hex = qmlColorToHex(p.color || p.line_color || p.fill_color);
            if (hex) colors[value] = hex;
          });
          if (field && Object.keys(colors).length > 0) {
            base.categories = { field, colors };
          }
        }

        return (base.color || base.categories) ? base : null;
      } catch (_) {
        return null;
      }
    }

    function featureColor(layerName, feature) {
      const cfg = getLayerStyleCfg(layerName);
      if (cfg.categories && cfg.categories.field && cfg.categories.colors) {
        const v = (feature && feature.properties) ? feature.properties[cfg.categories.field] : undefined;
        if (v !== undefined && v !== null && cfg.categories.colors[String(v)]) {
          return cfg.categories.colors[String(v)];
        }
      }
      return cfg.color;
    }

    function buildPointDivIcon(color, cfg) {
      const size = ICON_SIZE_PX[cfg.iconSize] || 30;
      const meta = POINT_ICONS[cfg.pointIcon] || POINT_ICONS.pin;
      return L.divIcon({
        className: "",
        html: `<div style="width:${size}px;height:${size}px;border-radius:50%;background:#ffffff;box-shadow:0 1px 5px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;border:2px solid ${color};"><i class="ph-fill ${meta.icon}" style="color:${color};font-size:${Math.round(size * 0.58)}px"></i></div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2]
      });
    }

    function buildLabelTooltip(layerName, feature, cfg) {
      const props = feature.properties || {};
      let labelVal = "";
      if (cfg.labelField && props[cfg.labelField] !== undefined && props[cfg.labelField] !== "") {
        labelVal = String(props[cfg.labelField]);
      } else if (!cfg.labelField) {
        const firstVal = Object.values(props).find(v => v !== null && v !== "" && typeof v !== "object");
        if (firstVal !== undefined) labelVal = String(firstVal);
      }
      if (!labelVal) return null;
      const sizePx = { small: 11, medium: 14, large: 18 }[cfg.labelSize] || 11;
      const bg = cfg.labelBg === "black" ? "rgba(15,23,42,0.92)" : cfg.labelBg === "none" ? "transparent" : "rgba(255,255,255,0.92)";
      const fg = cfg.labelBg === "black" ? "#ffffff" : "#0f172a";
      const shadow = cfg.labelBg === "none" ? "none" : "0 1px 3px rgba(0,0,0,0.45)";
      return `<span style="font-size:${sizePx}px;color:${fg};background:${bg};padding:1px 6px;border-radius:6px;display:inline-block;font-weight:700;box-shadow:${shadow}">${escHtml(labelVal)}</span>`;
    }

    function addDirectionArrows(lLayer, layerName, geojson) {
      const cfg = getLayerStyleCfg(layerName);
      if (!cfg.arrow) return;
      (geojson.features || []).forEach(feature => {
        if (!feature.geometry || feature.geometry.type !== "LineString") return;
        const coords = feature.geometry.coordinates;
        if (coords.length < 2) return;
        const color = featureColor(layerName, feature);
        const midIdx = Math.max(1, Math.floor(coords.length / 2));
        const a = coords[midIdx - 1], b = coords[midIdx];
        const latlng = [(a[1] + b[1]) / 2, (a[0] + b[0]) / 2];
        const bearing = Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;
        const ic = L.divIcon({
          className: "",
          html: `<div style="transform:rotate(${bearing}deg);line-height:0;"><svg width="16" height="16" viewBox="0 0 10 10"><path d="M5 0 L10 10 L5 7.2 L0 10 Z" fill="${color}" stroke="#ffffff" stroke-width="0.6"/></svg></div>`,
          iconSize: [16, 16],
          iconAnchor: [8, 8]
        });
        lLayer.addLayer(L.marker(latlng, { icon: ic, interactive: false }));
      });
    }

    function renderSingleLayer(layerName) {
      if (!currentProject) return;
      if (currentProject.leafletLayers[layerName]) {
        map.removeLayer(currentProject.leafletLayers[layerName]);
      }

      const geojson = currentProject.layersData[layerName] || { type: "FeatureCollection", features: [] };
      const cfg = getLayerStyleCfg(layerName);

      const lLayer = L.geoJSON(geojson, {
        style: (feature) => ({
          color: cfg.strokeColor || featureColor(layerName, feature),
          weight: cfg.weight,
          fillColor: featureColor(layerName, feature),
          fillOpacity: cfg.fillOpacity,
          dashArray: cfg.dashArray || undefined
        }),
        pointToLayer: (feature, latlng) => {
          const color = featureColor(layerName, feature);
          if (cfg.pointIcon && cfg.pointIcon !== "none") {
            return L.marker(latlng, { icon: buildPointDivIcon(color, cfg) });
          }
          return L.circleMarker(latlng, {
            radius: cfg.pointRadius || 11,
            fillColor: color,
            color: "#ffffff",
            weight: 3,
            opacity: 1,
            fillOpacity: 0.92
          });
        },
        onEachFeature: (feature, layer) => {
          const tooltipHtml = buildLabelTooltip(layerName, feature, cfg);
          if (tooltipHtml) {
            layer.bindTooltip(tooltipHtml, { permanent: true, direction: "center", className: "sig-label-plain", opacity: 1 });
          }

          layer.on("click", (e) => {
            // Buffer : cliquer une entité existante pour créer un décalage autour d'elle
            if (shapeDrawState && shapeDrawState.mode === "buffer") {
              L.DomEvent.stopPropagation(e);
              const g = feature.geometry;
              if (g) {
                let la, ln;
                if (g.type === "Point") { la = g.coordinates[1]; ln = g.coordinates[0]; }
                else {
                  const c = g.type === "Polygon" ? (g.coordinates[0] || [])[0] : (g.coordinates || [])[0];
                  if (c) { la = c[1]; ln = c[0]; }
                }
                if (la !== undefined) handleShapeDrawClick(la, ln);
              }
              return;
            }

            if (digitizingState || shapeDrawState) return;
            L.DomEvent.stopPropagation(e);

            const idx = currentProject.layersData[layerName].features.indexOf(feature);

            // MODE ÉDITION QGIS : choix de l'action (sommets ou attributs)
            if (editModeActive) {
              openFeatureActionSheet(layerName, feature, idx);
              return;
            }

            // MODE CONSULTATION : attributs en lecture seule
            showReadonlyAttributes(layerName, feature);
          });
        }
      });

      addDirectionArrows(lLayer, layerName, geojson);

      if (currentProject.visibility[layerName]) {
        lLayer.addTo(map);
      }
      currentProject.leafletLayers[layerName] = lLayer;
    }

    function toggleLayersDrawer() {
      const drawer = document.getElementById("layers-drawer");
      drawer.classList.toggle("hidden");
      if (!drawer.classList.contains("hidden")) {
        refreshLayersDrawerUI();
      }
    }

    function refreshLayersDrawerUI() {
      const container = document.getElementById("layers-list");
      if (!currentProject) {
        container.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Aucun projet ouvert.</p>`;
        return;
      }

      const names = Object.keys(currentProject.schema.layers || {});
      container.innerHTML = "";

      names.forEach(name => {
        const lMeta = currentProject.schema.layers[name];
        const count = (currentProject.layersData[name]?.features || []).length;
        const visible = currentProject.visibility[name];

        const row = document.createElement("div");
        row.className = "p-3 rounded-2xl bg-slate-800/80 border border-slate-700 flex items-center justify-between gap-3";
        row.innerHTML = `
          <div class="flex items-center gap-3 min-w-0">
            <span class="w-4 h-4 rounded-full shrink-0 border border-white shadow" style="background:${lMeta.color}"></span>
            <div class="min-w-0">
              <p class="font-bold text-xs text-white truncate">${name}</p>
              <p class="text-[11px] text-slate-400">${lMeta.geometry} • ${count} entité(s)</p>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button class="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-violet-600/20 text-violet-300 border border-violet-500/30" title="Style & symbologie">
              <i class="ph-bold ph-palette"></i>
            </button>
            <button class="px-3 py-1.5 rounded-xl text-xs font-bold ${visible ? 'bg-emerald-600 text-white' : 'bg-slate-700 text-slate-300'}">
              ${visible ? 'Visible' : 'Masqué'}
            </button>
          </div>
        `;
        const rowBtns = row.querySelectorAll("button");
        rowBtns[0].onclick = () => {
          openStylePanel(name);
        };
        rowBtns[1].onclick = () => {
          currentProject.visibility[name] = !currentProject.visibility[name];
          if (currentProject.visibility[name]) {
            currentProject.leafletLayers[name].addTo(map);
          } else {
            map.removeLayer(currentProject.leafletLayers[name]);
          }
          refreshLayersDrawerUI();
        };
        container.appendChild(row);
      });
    }

    // =========================================================================
    // 7. DIGITIZING WORKFLOW (Point, LineString, Polygon)
    // =========================================================================
    function startNewFeatureFlow() {
      if (!currentProject) {
        showToast("Ouvrez d'abord un projet (Gmail ou Démo)", "warning");
        openAuthModal();
        return;
      }
      if (!editModeActive) {
        showToast("Mode consultation — activez « Activer Édition » (bouton crayon) pour dessiner", "warning");
        return;
      }

      const layerNames = Object.keys(currentProject.schema.layers || {});

      // Mode Édition : la couche à éditer a déjà été choisie → saisie directe
      if (activeEditLayer && layerNames.includes(activeEditLayer)) {
        beginDigitizing(activeEditLayer);
        return;
      }

      if (layerNames.length === 1) {
        beginDigitizing(layerNames[0]);
        return;
      }

      document.getElementById("layer-picker-title").textContent = "Choisir la couche à saisir";
      const listEl = document.getElementById("layer-picker-list");
      listEl.innerHTML = "";
      layerNames.forEach(name => {
        const lMeta = currentProject.schema.layers[name];
        const btn = document.createElement("button");
        btn.className = "w-full p-3.5 rounded-2xl bg-slate-800 hover:bg-slate-700 border border-slate-700 flex items-center justify-between text-left transition";
        btn.innerHTML = `
          <div class="flex items-center gap-3">
            <span class="w-4 h-4 rounded-full border border-white/40" style="background:${lMeta.color}"></span>
            <div>
              <p class="font-bold text-xs text-white">${name}</p>
              <p class="text-[11px] text-slate-400">Type : ${lMeta.geometry}</p>
            </div>
          </div>
          <i class="ph-bold ph-plus-circle text-lg text-emerald-400"></i>
        `;
        btn.onclick = () => {
          closeLayerPickerModal();
          beginDigitizing(name);
        };
        listEl.appendChild(btn);
      });

      document.getElementById("layer-picker-modal").classList.remove("hidden");
    }

    function closeLayerPickerModal() {
      document.getElementById("layer-picker-modal").classList.add("hidden");
    }

    function beginDigitizing(layerName) {
      const lMeta = currentProject.schema.layers[layerName];
      const geomType = lMeta.geometry || "Point";

      digitizingState = {
        layerName,
        geomType,
        vertices: [],
        shapeLayer: L.layerGroup().addTo(map),
        handleLayer: L.layerGroup().addTo(map)
      };

      const banner = document.getElementById("digitize-banner");
      banner.classList.remove("hidden");
      document.getElementById("digitize-title").textContent = `Saisie : ${layerName} (${geomType})`;

      const finishBtn = document.getElementById("btn-digitize-finish");
      const undoBtn = document.getElementById("btn-digitize-undo");
      const isPoint = geomType.toLowerCase().includes("point");
      if (isPoint) {
        document.getElementById("digitize-hint").textContent = "Touchez la carte ou cliquez sur GPS";
        finishBtn.classList.add("hidden");
        undoBtn.classList.add("hidden");
      } else {
        document.getElementById("digitize-hint").textContent = "Ajoutez des sommets — glissez-les pour les corriger";
        finishBtn.classList.remove("hidden");
        undoBtn.classList.remove("hidden");
      }

      document.getElementById("digitize-measure").classList.add("hidden");
      redrawTempShape();
      rebuildTempHandles();
    }

    // ===== Snapping intelligent : accroche aux sommets existants (topologie QGIS) =====
    function findSnapCandidate(lat, lng) {
      if (!snapEnabled || !currentProject) return null;
      const clickPt = map.latLngToContainerPoint([lat, lng]);
      let best = null;
      let bestD = SNAP_TOLERANCE_PX;
      const consider = (la, ln) => {
        const p = map.latLngToContainerPoint([la, ln]);
        const d = Math.hypot(p.x - clickPt.x, p.y - clickPt.y);
        if (d < bestD) { bestD = d; best = [la, ln]; }
      };
      Object.values(currentProject.layersData).forEach(col => {
        (col.features || []).forEach(f => {
          const g = f.geometry;
          if (!g) return;
          if (g.type === "Point") consider(g.coordinates[1], g.coordinates[0]);
          else if (g.type === "LineString") g.coordinates.forEach(c => consider(c[1], c[0]));
          else if (g.type === "Polygon") (g.coordinates[0] || []).forEach(c => consider(c[1], c[0]));
        });
      });
      return best;
    }

    function handleMapTapForDigitizing(lat, lng) {
      if (!digitizingState) return;
      const gType = digitizingState.geomType.toLowerCase();

      if (gType.includes("point")) {
        const snapped = findSnapCandidate(lat, lng);
        if (snapped) {
          lat = snapped[0]; lng = snapped[1];
          showToast("Accroché au sommet existant ✓", "check");
        }
        const geometry = { type: "Point", coordinates: [lng, lat] };
        const targetLayer = digitizingState.layerName;
        cancelDigitizing();
        openFeatureForm(targetLayer, null, geometry, {});
        return;
      }

      const snapped = findSnapCandidate(lat, lng);
      if (snapped) {
        lat = snapped[0]; lng = snapped[1];
        showToast("Accroché au sommet existant ✓ (topologie QGIS)", "check");
      }
      digitizingState.vertices.push([lat, lng]);
      redrawTempShape();
      rebuildTempHandles();
    }

    function addVertexFromGPS() {
      if (!userLocation) {
        toggleGPS();
        showToast("Acquisition GPS en cours, patientez...", "crosshair");
        return;
      }
      handleMapTapForDigitizing(userLocation.lat, userLocation.lng);
    }

    // ===== Mesures en direct (distance, surface, périmètre) =====
    function haversineM(lat1, lng1, lat2, lng2) {
      const R = 6371000;
      const toRad = (d) => d * Math.PI / 180;
      const dLat = toRad(lat2 - lat1);
      const dLng = toRad(lng2 - lng1);
      const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
      return 2 * R * Math.asin(Math.sqrt(a));
    }

    function polylineLengthM(pts) {
      let total = 0;
      for (let i = 1; i < pts.length; i++) {
        total += haversineM(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
      }
      return total;
    }

    // Formule de Chamberlain & Duquette (surface sphérique — même méthode que QGIS)
    function ringAreaM2(latlngs) {
      const R = 6371000;
      let total = 0;
      const n = latlngs.length;
      for (let i = 0; i < n; i++) {
        const p1 = latlngs[i];
        const p2 = latlngs[(i + 1) % n];
        const λ1 = p1[1] * Math.PI / 180, φ1 = p1[0] * Math.PI / 180;
        const λ2 = p2[1] * Math.PI / 180, φ2 = p2[0] * Math.PI / 180;
        total += (λ2 - λ1) * (2 + Math.sin(φ1) + Math.sin(φ2));
      }
      return Math.abs(total * R * R / 2);
    }

    function fmtDist(m) {
      return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m.toFixed(1)} m`;
    }

    function fmtArea(m2) {
      return m2 >= 10000 ? `${(m2 / 10000).toFixed(2)} ha` : `${Math.round(m2)} m²`;
    }

    function updateLiveMeasure() {
      const box = document.getElementById("digitize-measure");
      const txt = document.getElementById("digitize-measure-text");
      if (!digitizingState) return;
      const pts = digitizingState.vertices;
      const isPolygon = digitizingState.geomType.toLowerCase().includes("polygon");
      if (pts.length < 2) { box.classList.add("hidden"); return; }
      let msg = "";
      if (isPolygon && pts.length >= 3) {
        const closed = pts.concat([pts[0]]);
        msg = `Surface : ${fmtArea(ringAreaM2(pts))} • Périmètre : ${fmtDist(polylineLengthM(closed))}`;
      } else {
        msg = `Longueur : ${fmtDist(polylineLengthM(pts))}`;
      }
      txt.textContent = msg;
      box.classList.remove("hidden");
    }

    function redrawTempShape() {
      if (!digitizingState) return;
      digitizingState.shapeLayer.clearLayers();
      const pts = digitizingState.vertices;

      if (pts.length >= 2) {
        if (digitizingState.geomType.toLowerCase().includes("polygon") && pts.length >= 3) {
          L.polygon(pts, { color: "#10b981", weight: 2, dashArray: "5,5", fillOpacity: 0.15 }).addTo(digitizingState.shapeLayer);
        } else {
          L.polyline(pts, { color: "#10b981", weight: 3, dashArray: "5,5" }).addTo(digitizingState.shapeLayer);
        }
      }
      updateLiveMeasure();
    }

    function rebuildTempHandles() {
      if (!digitizingState) return;
      digitizingState.handleLayer.clearLayers();
      digitizingState.vertices.forEach((p, i) => {
        const handle = L.marker(p, {
          draggable: true,
          icon: L.divIcon({ className: "", html: '<div class="vertex-handle"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }),
          zIndexOffset: 500
        }).addTo(digitizingState.handleLayer);
        handle.on("drag", (ev) => {
          digitizingState.vertices[i] = [ev.latlng.lat, ev.latlng.lng];
          redrawTempShape();
        });
      });
    }

    function undoLastVertex() {
      if (!digitizingState) return;
      if (digitizingState.vertices.length === 0) {
        showToast("Aucun sommet à annuler", "warning");
        return;
      }
      digitizingState.vertices.pop();
      redrawTempShape();
      rebuildTempHandles();
      showToast("Dernier sommet annulé", "info");
    }

    function finishDigitizing() {
      if (!digitizingState) return;
      const pts = digitizingState.vertices;
      const gType = digitizingState.geomType.toLowerCase();
      const targetLayer = digitizingState.layerName;

      if (gType.includes("line")) {
        if (pts.length < 2) {
          showToast("Un câble/ligne nécessite au moins 2 points", "warning");
          return;
        }
        const coords = pts.map(p => [p[1], p[0]]);
        cancelDigitizing();
        openFeatureForm(targetLayer, null, { type: "LineString", coordinates: coords }, {});
      } else if (gType.includes("polygon")) {
        if (pts.length < 3) {
          showToast("Une zone/polygone nécessite au moins 3 points", "warning");
          return;
        }
        const ring = pts.map(p => [p[1], p[0]]);
        ring.push(ring[0]);
        cancelDigitizing();
        openFeatureForm(targetLayer, null, { type: "Polygon", coordinates: [ring] }, {});
      }
    }

    function cancelDigitizing() {
      if (digitizingState) {
        if (digitizingState.shapeLayer) map.removeLayer(digitizingState.shapeLayer);
        if (digitizingState.handleLayer) map.removeLayer(digitizingState.handleLayer);
      }
      digitizingState = null;
      trackingState = null;
      updateTrackButtonUI();
      document.getElementById("digitize-banner").classList.add("hidden");
    }

    // =========================================================================
    // 8. DYNAMIC MULTIMEDIA FORM BUILDER (Texte, Nombre, Liste, Photo, Vidéo, Audio, Date)
    // =========================================================================
    function openFeatureForm(layerName, featureIndex, geometry, existingProps = {}) {
      const lMeta = currentProject.schema.layers[layerName];
      activeFormContext = {
        layerName,
        featureIndex,
        geometry,
        props: Object.assign({}, existingProps),
        mediaDrafts: {}
      };

      document.getElementById("form-modal-title").textContent =
        featureIndex === null ? `Nouveau : ${layerName}` : `Modifier : ${layerName}`;
      document.getElementById("form-modal-subtitle").textContent =
        `Géométrie : ${geometry.type}`;

      const delBtn = document.getElementById("btn-delete-feature");
      if (featureIndex !== null) {
        delBtn.classList.remove("hidden");
      } else {
        delBtn.classList.add("hidden");
      }

      const formEl = document.getElementById("dynamic-feature-form");
      formEl.innerHTML = "";

      (lMeta.fields || []).forEach(field => {
        const wrapper = document.createElement("div");
        wrapper.className = "space-y-1.5";

        const label = document.createElement("label");
        label.className = "block text-xs font-bold text-slate-700 uppercase tracking-wide";
        label.textContent = `${field.name} (${field.type})`;
        wrapper.appendChild(label);

        const currentVal = existingProps[field.name] ?? "";

        if (field.type === "Nombre") {
          const input = document.createElement("input");
          input.type = "number";
          input.step = "any";
          input.name = field.name;
          input.value = currentVal;
          input.className = "w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 focus:border-slate-900 focus:outline-none";
          wrapper.appendChild(input);

        } else if (field.type === "Liste de choix") {
          const select = document.createElement("select");
          select.name = field.name;
          select.className = "w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 bg-white focus:border-slate-900 focus:outline-none";
          const emptyOpt = document.createElement("option");
          emptyOpt.value = "";
          emptyOpt.textContent = "-- Sélectionner --";
          select.appendChild(emptyOpt);

          (field.choices || []).forEach(choice => {
            const opt = document.createElement("option");
            opt.value = choice;
            opt.textContent = choice;
            if (String(currentVal) === String(choice)) opt.selected = true;
            select.appendChild(opt);
          });
          wrapper.appendChild(select);

        } else if (field.type === "Date") {
          const input = document.createElement("input");
          input.type = "datetime-local";
          input.name = field.name;
          input.value = currentVal || new Date().toISOString().slice(0, 16);
          input.className = "w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 focus:border-slate-900 focus:outline-none";
          wrapper.appendChild(input);

        } else if (field.type === "Photo") {
          wrapper.appendChild(buildPhotoWidget(field.name, currentVal));

        } else if (field.type === "Vidéo") {
          wrapper.appendChild(buildVideoWidget(field.name, currentVal));

        } else if (field.type === "Audio") {
          wrapper.appendChild(buildAudioWidget(field.name, currentVal));

        } else {
          const input = document.createElement("input");
          input.type = "text";
          input.name = field.name;
          input.value = currentVal;
          input.placeholder = `Saisir ${field.name}...`;
          input.className = "w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 focus:border-slate-900 focus:outline-none";
          wrapper.appendChild(input);
        }

        formEl.appendChild(wrapper);
      });

      document.getElementById("feature-form-modal").classList.remove("hidden");
    }

    function buildPhotoWidget(fieldName, existingPath) {
      const box = document.createElement("div");
      box.className = "p-3 rounded-2xl bg-slate-50 border border-dashed border-slate-300 space-y-2";

      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = "image/*";
      fileInput.setAttribute("capture", "environment");
      fileInput.className = "hidden";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "w-full py-2.5 px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs flex items-center justify-center gap-2";
      btn.innerHTML = `<i class="ph-bold ph-camera text-base"></i> Prendre une Photo / Galerie`;
      btn.onclick = () => fileInput.click();

      const preview = document.createElement("img");
      preview.className = "hidden w-full max-h-44 object-cover rounded-xl border border-slate-200";

      const pathLabel = document.createElement("p");
      pathLabel.className = "text-[11px] text-slate-500 truncate";
      pathLabel.textContent = existingPath ? `Fichier : ${existingPath}` : "Aucune photo capturée";

      fileInput.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const ext = file.name.split(".").pop() || "jpg";
        const filename = `IMG_${Date.now()}.${ext}`;
        const relPath = `media/${filename}`;

        activeFormContext.mediaDrafts[fieldName] = {
          filename,
          relPath,
          blob: file,
          mimeType: file.type || "image/jpeg"
        };

        preview.src = URL.createObjectURL(file);
        preview.classList.remove("hidden");
        pathLabel.textContent = `Prêt : ${relPath}`;
      };

      box.append(fileInput, btn, preview, pathLabel);
      return box;
    }

    function buildVideoWidget(fieldName, existingPath) {
      const box = document.createElement("div");
      box.className = "p-3 rounded-2xl bg-slate-50 border border-dashed border-slate-300 space-y-2";

      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = "video/*";
      fileInput.setAttribute("capture", "environment");
      fileInput.className = "hidden";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "w-full py-2.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center justify-center gap-2";
      btn.innerHTML = `<i class="ph-bold ph-video-camera text-base"></i> Enregistrer une Vidéo`;
      btn.onclick = () => fileInput.click();

      const videoPreview = document.createElement("video");
      videoPreview.controls = true;
      videoPreview.className = "hidden w-full max-h-44 rounded-xl bg-black";

      const pathLabel = document.createElement("p");
      pathLabel.className = "text-[11px] text-slate-500 truncate";
      pathLabel.textContent = existingPath ? `Fichier : ${existingPath}` : "Aucune vidéo enregistrée";

      fileInput.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const ext = file.name.split(".").pop() || "mp4";
        const filename = `VID_${Date.now()}.${ext}`;
        const relPath = `media/${filename}`;

        activeFormContext.mediaDrafts[fieldName] = {
          filename,
          relPath,
          blob: file,
          mimeType: file.type || "video/mp4"
        };

        videoPreview.src = URL.createObjectURL(file);
        videoPreview.classList.remove("hidden");
        pathLabel.textContent = `Prêt : ${relPath}`;
      };

      box.append(fileInput, btn, videoPreview, pathLabel);
      return box;
    }

    function buildAudioWidget(fieldName, existingPath) {
      const box = document.createElement("div");
      box.className = "p-3 rounded-2xl bg-slate-50 border border-dashed border-slate-300 space-y-2";

      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = "audio/*";
      fileInput.setAttribute("capture", "microphone");
      fileInput.className = "hidden";

      const row = document.createElement("div");
      row.className = "flex items-center gap-2";

      const recBtn = document.createElement("button");
      recBtn.type = "button";
      recBtn.className = "flex-1 py-2.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center justify-center gap-2";
      recBtn.innerHTML = `<i class="ph-bold ph-microphone text-base"></i> Enregistrer Note Vocale`;

      const fileBtn = document.createElement("button");
      fileBtn.type = "button";
      fileBtn.className = "py-2.5 px-3 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs";
      fileBtn.innerHTML = `<i class="ph-bold ph-upload-simple text-base"></i>`;
      fileBtn.title = "Choisir un fichier audio";
      fileBtn.onclick = () => fileInput.click();

      const audioPreview = document.createElement("audio");
      audioPreview.controls = true;
      audioPreview.className = "hidden w-full h-9";

      const pathLabel = document.createElement("p");
      pathLabel.className = "text-[11px] text-slate-500 truncate";
      pathLabel.textContent = existingPath ? `Fichier : ${existingPath}` : "Aucun enregistrement audio";

      fileInput.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const ext = file.name.split(".").pop() || "m4a";
        const filename = `AUD_${Date.now()}.${ext}`;
        const relPath = `media/${filename}`;

        activeFormContext.mediaDrafts[fieldName] = {
          filename,
          relPath,
          blob: file,
          mimeType: file.type || "audio/mp4"
        };

        audioPreview.src = URL.createObjectURL(file);
        audioPreview.classList.remove("hidden");
        pathLabel.textContent = `Prêt : ${relPath}`;
      };

      recBtn.onclick = async () => {
        if (activeAudioRecorder && activeAudioRecorder.state === "recording") {
          activeAudioRecorder.stop();
          recBtn.innerHTML = `<i class="ph-bold ph-microphone text-base"></i> Réenregistrer`;
          recBtn.classList.replace("bg-slate-900", "bg-rose-600");
          return;
        }

        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          activeAudioChunks = [];
          activeAudioRecorder = new MediaRecorder(stream);

          activeAudioRecorder.ondataavailable = (ev) => {
            if (ev.data.size > 0) activeAudioChunks.push(ev.data);
          };

          activeAudioRecorder.onstop = () => {
            const blob = new Blob(activeAudioChunks, { type: "audio/webm" });
            const filename = `AUD_${Date.now()}.webm`;
            const relPath = `media/${filename}`;

            activeFormContext.mediaDrafts[fieldName] = {
              filename,
              relPath,
              blob,
              mimeType: "audio/webm"
            };

            audioPreview.src = URL.createObjectURL(blob);
            audioPreview.classList.remove("hidden");
            pathLabel.textContent = `Prêt : ${relPath}`;
            stream.getTracks().forEach(t => t.stop());
          };

          activeAudioRecorder.start();
          recBtn.innerHTML = `<i class="ph-bold ph-stop-circle text-base animate-pulse"></i> Arrêter`;
          recBtn.classList.replace("bg-rose-600", "bg-slate-900");
        } catch (_) {
          fileInput.click();
        }
      };

      row.append(recBtn, fileBtn);
      box.append(fileInput, row, audioPreview, pathLabel);
      return box;
    }

    function saveFeatureForm(event) {
      event.preventDefault();
      if (!activeFormContext || !currentProject) return;

      const formEl = document.getElementById("dynamic-feature-form");
      const formData = new FormData(formEl);
      const updatedProps = Object.assign({}, activeFormContext.props);

      const lMeta = currentProject.schema.layers[activeFormContext.layerName];
      (lMeta.fields || []).forEach(f => {
        if (["Photo", "Vidéo", "Audio"].includes(f.type)) {
          const draft = activeFormContext.mediaDrafts[f.name];
          if (draft) {
            updatedProps[f.name] = draft.relPath;
            pendingMediaFiles.push(draft);
          }
        } else {
          const val = formData.get(f.name);
          updatedProps[f.name] = f.type === "Nombre" && val !== "" ? Number(val) : val;
        }
      });

      const targetCollection = currentProject.layersData[activeFormContext.layerName];
      if (activeFormContext.featureIndex === null) {
        targetCollection.features.push({
          type: "Feature",
          properties: updatedProps,
          geometry: activeFormContext.geometry
        });
      } else {
        targetCollection.features[activeFormContext.featureIndex].properties = updatedProps;
      }

      renderSingleLayer(activeFormContext.layerName);
      incrementUnsyncedCount();
      closeFeatureFormModal();
      showToast("Entité enregistrée ! Cliquez sur Sync pour envoyer.", "check");
    }

    function deleteCurrentFeature() {
      if (!activeFormContext || activeFormContext.featureIndex === null) return;
      currentProject.layersData[activeFormContext.layerName].features.splice(activeFormContext.featureIndex, 1);
      renderSingleLayer(activeFormContext.layerName);
      incrementUnsyncedCount();
      closeFeatureFormModal();
      showToast("Entité supprimée", "warning");
    }

    function closeFeatureFormModal() {
      document.getElementById("feature-form-modal").classList.add("hidden");
      activeFormContext = null;
    }

    // =========================================================================
    // 8-bis. MODE CONSULTATION / MODE ÉDITION QGIS (attributs & actions entité)
    // =========================================================================
    function showReadonlyAttributes(layerName, feature) {
      const lMeta = currentProject.schema.layers[layerName] || {};
      const props = feature.properties || {};
      const geomType = feature.geometry ? feature.geometry.type : "—";

      document.getElementById("readonly-layer-name").textContent = `${layerName} (${geomType})`;
      const list = document.getElementById("readonly-attrs-list");
      list.innerHTML = "";

      const fields = lMeta.fields || [];
      const keys = fields.length > 0 ? fields.map(f => f.name) : Object.keys(props);
      let hasRow = false;
      keys.forEach(k => {
        const v = props[k];
        if (v === undefined || v === null || v === "") return;
        hasRow = true;
        const row = document.createElement("div");
        row.className = "flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-800/80 border border-slate-700";
        const isMedia = String(v).startsWith("media/");
        row.innerHTML = `
          <span class="text-[11px] font-bold text-slate-400 uppercase tracking-wide shrink-0">${escHtml(k)}</span>
          <span class="text-sm font-semibold text-white text-right break-all">${isMedia ? "📎 " : ""}${escHtml(String(v))}</span>
        `;
        list.appendChild(row);
      });
      if (!hasRow) {
        list.innerHTML = '<p class="text-xs text-slate-500 text-center py-4">Aucun attribut renseigné sur cette entité.</p>';
      }
      document.getElementById("readonly-modal").classList.remove("hidden");
    }

    function closeReadonlyModal() {
      document.getElementById("readonly-modal").classList.add("hidden");
    }

    let actionSheetContext = null; // { layerName, feature, idx }

    function openFeatureActionSheet(layerName, feature, idx) {
      actionSheetContext = { layerName, feature, idx };
      document.getElementById("feature-action-modal").classList.remove("hidden");
    }

    function closeFeatureActionModal() {
      document.getElementById("feature-action-modal").classList.add("hidden");
      actionSheetContext = null;
    }

    function featureActionGeometry() {
      const ctx = actionSheetContext;
      closeFeatureActionModal();
      if (ctx) startVertexEdit(ctx.layerName, ctx.feature);
    }

    function featureActionAttributes() {
      const ctx = actionSheetContext;
      closeFeatureActionModal();
      if (ctx) openFeatureForm(ctx.layerName, ctx.idx, ctx.feature.geometry, ctx.feature.properties || {});
    }

    function incrementUnsyncedCount() {
      unsyncedOperationsCount += 1;
      const badge = document.getElementById("pending-badge");
      badge.textContent = unsyncedOperationsCount;
      badge.classList.remove("hidden");
    }

    function resetUnsyncedCount() {
      unsyncedOperationsCount = 0;
      document.getElementById("pending-badge").classList.add("hidden");
    }

    // =========================================================================
    // 9. TWO-WAY SYNC TO GOOGLE DRIVE (Media Upload + GeoJSON Update)
    // =========================================================================
    async function syncToGoogleDrive() {
      if (!currentProject) {
        showToast("Aucun projet actif à synchroniser", "warning");
        return;
      }

      if (isDemoMode || !accessToken) {
        const firstLayer = Object.keys(currentProject.layersData)[0];
        const blob = new Blob([JSON.stringify(currentProject.layersData[firstLayer], null, 2)], { type: "application/geo+json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${firstLayer}_terrain.geojson`;
        a.click();
        resetUnsyncedCount();
        showToast("Mode Démo : GeoJSON terrain téléchargé localement ✔", "check");
        return;
      }

      const syncBtn = document.getElementById("btn-sync-drive");
      syncBtn.disabled = true;
      showToast("Synchronisation vers Google Drive en cours...", "cloud");

      try {
        if (pendingMediaFiles.length > 0) {
          const mediaFolderId = await getOrCreateDriveSubfolder("media", currentProject.id);
          for (const item of pendingMediaFiles) {
            await uploadBlobToDrive(item.filename, item.blob, item.mimeType, mediaFolderId);
          }
          pendingMediaFiles = [];
        }

        for (const [layerName, lMeta] of Object.entries(currentProject.schema.layers || {})) {
          const gjName = lMeta.geojson_file;
          const gjContent = JSON.stringify(currentProject.layersData[layerName], null, 2);
          const gjBlob = new Blob([gjContent], { type: "application/geo+json" });
          const existingId = currentProject.fileIdsMap[gjName];

          if (existingId) {
            await updateExistingDriveFile(existingId, gjBlob, "application/geo+json");
          } else {
            const newId = await uploadBlobToDrive(gjName, gjBlob, "application/geo+json", currentProject.id);
            currentProject.fileIdsMap[gjName] = newId;
          }
        }

        resetUnsyncedCount();
        showToast("Synchronisation Drive réussie ! Prêt pour QGIS ✔", "check");
      } catch (err) {
        showToast(`Erreur Sync : ${err.message}`, "warning");
      } finally {
        syncBtn.disabled = false;
      }
    }

    async function getOrCreateDriveSubfolder(name, parentId) {
      const q = encodeURIComponent(`name='${name}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`);
      const res = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`);
      const data = await res.json();
      if (data.files && data.files.length > 0) return data.files[0].id;

      const createRes = await driveFetch("https://www.googleapis.com/drive/v3/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          mimeType: "application/vnd.google-apps.folder",
          parents: [parentId]
        })
      });
      const created = await createRes.json();
      return created.id;
    }

    async function uploadBlobToDrive(filename, blob, mimeType, parentId) {
      const metadata = { name: filename, parents: [parentId] };
      const form = new FormData();
      form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
      form.append("file", blob);

      const res = await driveFetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
        method: "POST",
        body: form
      });
      const data = await res.json();
      return data.id;
    }

    async function updateExistingDriveFile(fileId, blob, mimeType) {
      await driveFetch(`https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`, {
        method: "PATCH",
        headers: { "Content-Type": mimeType },
        body: blob
      });
    }

    // =========================================================================
    // 10. UI TOAST HELPER
    // =========================================================================
    let toastTimeout = null;
    function showToast(msg, type = "info") {
      const toast = document.getElementById("toast");
      const icon = document.getElementById("toast-icon");
      document.getElementById("toast-msg").textContent = msg;

      const iconMap = {
        check: "ph-bold ph-check-circle text-emerald-400 text-base",
        warning: "ph-bold ph-warning-circle text-amber-400 text-base",
        cloud: "ph-bold ph-cloud-arrow-up text-sky-400 text-base",
        crosshair: "ph-bold ph-crosshair text-sky-400 text-base",
        globe: "ph-bold ph-globe text-indigo-400 text-base",
        info: "ph-bold ph-info text-sky-400 text-base"
      };
      icon.className = iconMap[type] || iconMap.info;

      toast.classList.remove("hidden");
      clearTimeout(toastTimeout);
      toastTimeout = setTimeout(() => toast.classList.add("hidden"), 3200);
    }

    // =========================================================================
    // 11. PWA LIFECYCLE (install prompt, offline status, service worker)
    // =========================================================================
    let deferredInstallPrompt = null;

    function installApp() {
      if (!deferredInstallPrompt) {
        showToast("Installation non disponible : utilisez « Ajouter à l'écran d'accueil »", "warning");
        return;
      }
      deferredInstallPrompt.prompt();
      deferredInstallPrompt.userChoice.then((choice) => {
        if (choice.outcome === "accepted") {
          showToast("Installation de l'application...", "check");
        }
        deferredInstallPrompt = null;
        document.getElementById("btn-install-app").classList.add("hidden");
      });
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      document.getElementById("btn-install-app").classList.remove("hidden");
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      document.getElementById("btn-install-app").classList.add("hidden");
      showToast("Application installée ✔", "check");
    });

    function updateOnlineStatus() {
      const pill = document.getElementById("offline-pill");
      if (pill) pill.classList.toggle("hidden", navigator.onLine);
    }

    window.addEventListener("online", () => {
      updateOnlineStatus();
      showToast("Connexion rétablie — synchronisation Drive disponible", "check");
    });

    window.addEventListener("offline", () => {
      updateOnlineStatus();
      showToast("Mode hors-ligne : la saisie continue, la sync reprendra plus tard", "warning");
    });

    // iOS Safari does not support beforeinstallprompt: show manual instructions.
    if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !window.matchMedia("(display-mode: standalone)").matches) {
      const iosHint = document.getElementById("ios-install-hint");
      if (iosHint) iosHint.classList.remove("hidden");
    }

    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch((err) => {
          console.warn("SW registration failed:", err);
        });
      });
    }

    // PWA shortcut: ./?demo=1 opens the offline demo project directly.
    window.addEventListener("DOMContentLoaded", () => {
      updateOnlineStatus();
      if (new URLSearchParams(window.location.search).get("demo") === "1") {
        setTimeout(() => { loadDemoProject(); }, 250);
      }
    });
