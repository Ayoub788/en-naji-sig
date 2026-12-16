    // =========================================================================
    // 9-bis. MODE ÉDITION QGIS — bascule Consultation ⇄ Édition (curseur réticule)
    // =========================================================================
    function toggleEditionMode() {
      if (!currentProject) {
        showToast("Ouvrez d'abord un projet (Gmail ou Démo)", "warning");
        openAuthModal();
        return;
      }

      editModeActive = !editModeActive;
      const mapEl = document.getElementById("map");

      if (editModeActive) {
        // Activation : nettoyage des sessions en cours + curseur de dessin QGIS
        cancelDigitizing();
        cancelShapeDraw();
        endVertexEdit();
        mapEl.classList.add("edit-cursor");
        updateEditionButtonUI();
        chooseEditLayer();
        showToast("Mode Édition activé — choisissez la couche puis dessinez", "check");
      } else {
        // Désactivation : retour en consultation (lecture seule)
        activeEditLayer = null;
        cancelDigitizing();
        cancelShapeDraw();
        endVertexEdit();
        mapEl.classList.remove("edit-cursor");
        updateEditionButtonUI();
        showToast("Mode consultation : consultation seule de la carte", "info");
      }
    }

    // Choix de la couche à éditer (comme dans QGIS : sélection de la couche active)
    function chooseEditLayer() {
      if (!currentProject || !editModeActive) return;
      const layerNames = Object.keys(currentProject.schema.layers || {});

      if (layerNames.length === 1) {
        activeEditLayer = layerNames[0];
        updateEditionButtonUI();
        return;
      }

      document.getElementById("layer-picker-title").textContent = "Édition : couche à éditer";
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
          <i class="ph-bold ph-pencil-simple text-lg text-amber-400"></i>
        `;
        btn.onclick = () => {
          closeLayerPickerModal();
          activeEditLayer = name;
          updateEditionButtonUI();
          showToast(`Couche d'édition : ${name} — « Ajouter Entité » dessinera dessus`, "info");
        };
        listEl.appendChild(btn);
      });
      document.getElementById("layer-picker-modal").classList.remove("hidden");
    }

    function updateEditionButtonUI() {
      const btn = document.getElementById("btn-toggle-edition");
      const caret = document.getElementById("btn-pick-edit-layer");
      const label = document.getElementById("edition-label");
      const icon = document.getElementById("edition-icon");
      if (!btn) return;

      if (editModeActive) {
        btn.classList.remove("bg-slate-800", "text-slate-200", "hover:bg-slate-700");
        btn.classList.add("bg-amber-500", "text-slate-950");
        caret.classList.remove("hidden");
        label.textContent = activeEditLayer ? `Édition : ${activeEditLayer}` : "Édition active";
        icon.className = "ph-bold ph-pencil-simple text-base text-slate-950";
      } else {
        btn.classList.add("bg-slate-800", "text-slate-200", "hover:bg-slate-700");
        btn.classList.remove("bg-amber-500", "text-slate-950");
        caret.classList.add("hidden");
        label.textContent = "Activer Édition";
        icon.className = "ph-bold ph-pencil-simple text-base text-amber-400";
      }
    }

    function startVertexEdit(layerName, feature) {
      endVertexEdit();
      const idx = currentProject.layersData[layerName].features.indexOf(feature);
      if (idx < 0 || !feature.geometry) return;
      editSession = {
        layerName,
        feature,
        featureIndex: idx,
        coords: [],
        handleLayer: L.layerGroup().addTo(map),
        outline: null,
        outlineIsPolygon: false
      };
      buildEditHandles();
      showToast("Édition : déplacez les sommets (auto-enregistré)", "check");
    }

    function buildEditHandles() {
      const g = editSession.feature.geometry;
      let coords = [];
      if (g.type === "Point") coords = [[g.coordinates[1], g.coordinates[0]]];
      else if (g.type === "LineString") coords = g.coordinates.map(c => [c[1], c[0]]);
      else if (g.type === "Polygon") coords = (g.coordinates[0] || []).map(c => [c[1], c[0]]);
      editSession.coords = coords.map(c => [c[0], c[1]]);
      editSession.outlineIsPolygon = g.type === "Polygon";

      if (editSession.outline) { map.removeLayer(editSession.outline); editSession.outline = null; }
      if (g.type !== "Point" && editSession.coords.length >= 2) {
        const outlinePts = editSession.outlineIsPolygon
          ? editSession.coords.concat([editSession.coords[0]])
          : editSession.coords;
        editSession.outline = L.polyline(outlinePts, { color: "#f59e0b", weight: 2, dashArray: "5,5" }).addTo(map);
      }

      editSession.handleLayer.clearLayers();
      editSession.coords.forEach((c, i) => {
        const m = L.marker(c, {
          draggable: true,
          icon: L.divIcon({ className: "", html: '<div class="vertex-handle-edit"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }),
          zIndexOffset: 800
        }).addTo(editSession.handleLayer);
        m.on("drag", (ev) => {
          editSession.coords[i] = [ev.latlng.lat, ev.latlng.lng];
          if (editSession.outline) {
            const pts = editSession.outlineIsPolygon
              ? editSession.coords.concat([editSession.coords[0]])
              : editSession.coords;
            editSession.outline.setLatLngs(pts);
          }
        });
        m.on("dragend", () => applyEditCoordsToFeature(true));
      });
    }

    function applyEditCoordsToFeature(rerender) {
      const g = editSession.feature.geometry;
      const cs = editSession.coords.map(c => [c[1], c[0]]);
      if (g.type === "Point") {
        g.coordinates = cs[0];
      } else if (g.type === "LineString") {
        g.coordinates = cs;
      } else if (g.type === "Polygon") {
        cs[cs.length - 1] = cs[0];
        g.coordinates = [cs];
      }
      if (rerender) {
        renderSingleLayer(editSession.layerName);
        incrementUnsyncedCount();
        buildEditHandles();
        showToast("Géométrie modifiée — pensez à Sync", "check");
      }
    }

    function endVertexEdit() {
      if (editSession) {
        map.removeLayer(editSession.handleLayer);
        if (editSession.outline) map.removeLayer(editSession.outline);
      }
      editSession = null;
    }

    // =========================================================================
    // 9-ter. DESSIN PRO — Mode Parcours GPS (trace automatique)
    // =========================================================================
    function handleTrackButton() {
      if (trackingState) {
        stopGPSTracking();
        return;
      }
      if (!currentProject) {
        showToast("Ouvrez d'abord un projet (Gmail ou Démo)", "warning");
        openAuthModal();
        return;
      }
      if (!editModeActive) {
        showToast("Mode consultation — activez « Activer Édition » pour tracer un parcours", "warning");
        return;
      }
      const candidates = Object.entries(currentProject.schema.layers || {})
        .filter(([, meta]) => /line|polygon|polygone/i.test(meta.geometry || ""));
      if (candidates.length === 0) {
        showToast("Le parcours GPS nécessite une couche Ligne ou Polygon", "warning");
        return;
      }
      const sel = document.getElementById("track-target-layer");
      sel.innerHTML = "";
      candidates.forEach(([name]) => {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = `${name} (${currentProject.schema.layers[name].geometry})`;
        sel.appendChild(opt);
      });
      document.getElementById("track-modal").classList.remove("hidden");
    }

    function closeTrackModal() {
      document.getElementById("track-modal").classList.add("hidden");
    }

    function confirmTrackStart() {
      const layerName = document.getElementById("track-target-layer").value;
      const minDistM = Number(document.getElementById("track-interval").value) || 5;
      closeTrackModal();
      if (digitizingState) cancelDigitizing();
      trackingState = { layerName, minDistM, lastVertex: null };
      beginDigitizing(layerName);
      if (digitizingState) {
        digitizingState.tracking = true;
        document.getElementById("digitize-hint").textContent = "Parcours GPS actif — bougez, les sommets s'ajoutent tout seuls";
      }
      if (!gpsWatchId) toggleGPS();
      updateTrackButtonUI();
      showToast(`Parcours GPS démarré (1 sommet / ${minDistM} m)`, "crosshair");
    }

    function handleGPSUpdateForTracking() {
      if (!trackingState || !digitizingState || !userLocation) return;
      const last = trackingState.lastVertex;
      if (last) {
        const d = haversineM(last[0], last[1], userLocation.lat, userLocation.lng);
        if (d < trackingState.minDistM) return;
      }
      trackingState.lastVertex = [userLocation.lat, userLocation.lng];
      digitizingState.vertices.push([userLocation.lat, userLocation.lng]);
      redrawTempShape();
      rebuildTempHandles();
    }

    function stopGPSTracking() {
      trackingState = null;
      updateTrackButtonUI();
      if (digitizingState) {
        document.getElementById("digitize-hint").textContent = "Parcours arrêté — complétez à la main puis « Terminer »";
      }
      showToast("Parcours GPS arrêté — terminez la saisie puis « Terminer »", "info");
    }

    function updateTrackButtonUI() {
      const btn = document.getElementById("btn-gps-track");
      if (!btn) return;
      if (trackingState) btn.classList.add("ring-2", "ring-lime-400");
      else btn.classList.remove("ring-2", "ring-lime-400");
    }

    // =========================================================================
    // 9-quater. DESSIN PRO — Formes rapides (Cercle, Rectangle, Buffer)
    // =========================================================================
    function openShapesModal() {
      if (!currentProject) {
        showToast("Ouvrez d'abord un projet (Gmail ou Démo)", "warning");
        openAuthModal();
        return;
      }
      if (!editModeActive) {
        showToast("Mode consultation — activez « Activer Édition » pour dessiner des formes", "warning");
        return;
      }
      const polygonLayers = Object.entries(currentProject.schema.layers || {})
        .filter(([, meta]) => (meta.geometry || "").toLowerCase().includes("polygon"))
        .map(([name]) => name);
      if (polygonLayers.length === 0) {
        showToast("Aucune couche Polygon dans ce projet pour recevoir la forme", "warning");
        return;
      }
      const sel = document.getElementById("shapes-target-layer");
      sel.innerHTML = "";
      polygonLayers.forEach(name => {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = name;
        sel.appendChild(opt);
      });
      document.getElementById("shapes-modal").classList.remove("hidden");
    }

    function closeShapesModal() {
      document.getElementById("shapes-modal").classList.add("hidden");
    }

    function startShapeDraw(mode) {
      const layerName = document.getElementById("shapes-target-layer").value;
      closeShapesModal();
      if (digitizingState) cancelDigitizing();
      shapeDrawState = { mode, layerName, step: 0, firstCorner: null, tempLayer: L.layerGroup().addTo(map) };
      const banner = document.getElementById("digitize-banner");
      banner.classList.remove("hidden");
      document.getElementById("digitize-title").textContent =
        mode === "circle" ? "Cercle : touchez le CENTRE" :
        mode === "rect" ? "Rectangle : touchez le 1er coin" :
        "Buffer : touchez un objet existant ou un point";
      document.getElementById("digitize-hint").textContent =
        mode === "circle" ? "Le rayon vous sera demandé en mètres" :
        mode === "rect" ? "Puis touchez le coin opposé" :
        "Le rayon du décalage vous sera demandé en mètres";
      document.getElementById("btn-digitize-finish").classList.add("hidden");
      document.getElementById("btn-digitize-undo").classList.add("hidden");
      document.getElementById("digitize-measure").classList.add("hidden");
    }

    function circleRingLatLngs(centerLat, centerLng, radiusM, segments = 64) {
      const R = 6371000;
      const delta = radiusM / R;
      const phi1 = centerLat * Math.PI / 180;
      const lambda1 = centerLng * Math.PI / 180;
      const ring = [];
      for (let i = 0; i <= segments; i++) {
        const theta = (i / segments) * 2 * Math.PI;
        const phi2 = Math.asin(Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta));
        const lambda2 = lambda1 + Math.atan2(Math.sin(theta) * Math.sin(delta) * Math.cos(phi1), Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2));
        ring.push([phi2 * 180 / Math.PI, lambda2 * 180 / Math.PI]);
      }
      return ring;
    }

    function askRadiusM(defaultVal) {
      const v = prompt("Rayon en mètres :", String(defaultVal));
      if (v === null) return null;
      const n = Number(String(v).replace(",", "."));
      if (!isFinite(n) || n <= 0) {
        showToast("Rayon invalide", "warning");
        return null;
      }
      return n;
    }

    function cancelShapeDraw() {
      if (shapeDrawState && shapeDrawState.tempLayer) map.removeLayer(shapeDrawState.tempLayer);
      shapeDrawState = null;
      document.getElementById("digitize-banner").classList.add("hidden");
    }

    function handleShapeDrawClick(lat, lng) {
      if (!shapeDrawState) return;
      const st = shapeDrawState;

      if (st.mode === "circle") {
        if (st.step === 0) {
          const r = askRadiusM(50);
          if (r === null) return;
          const ring = circleRingLatLngs(lat, lng, r);
          const layerName = st.layerName;
          cancelShapeDraw();
          deliverShapeGeometry(layerName, ring);
        }
      } else if (st.mode === "rect") {
        if (st.step === 0) {
          st.firstCorner = [lat, lng];
          st.step = 1;
          L.circleMarker([lat, lng], { radius: 6, color: "#8b5cf6", fillColor: "#ffffff", fillOpacity: 1, weight: 2 }).addTo(st.tempLayer);
          document.getElementById("digitize-title").textContent = "Rectangle : touchez le coin OPPOSÉ";
        } else {
          const [la1, ln1] = st.firstCorner;
          const ring = [[la1, ln1], [la1, lng], [lat, lng], [lat, ln1], [la1, ln1]];
          const layerName = st.layerName;
          cancelShapeDraw();
          deliverShapeGeometry(layerName, ring);
        }
      } else if (st.mode === "buffer") {
        const r = askRadiusM(20);
        if (r === null) return;
        const ring = circleRingLatLngs(lat, lng, r);
        const layerName = st.layerName;
        cancelShapeDraw();
        deliverShapeGeometry(layerName, ring);
      }
    }

    function deliverShapeGeometry(layerName, ringLatLngs) {
      const ring = ringLatLngs.map(c => [c[1], c[0]]);
      if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push(ring[0]);
      openFeatureForm(layerName, null, { type: "Polygon", coordinates: [ring] }, {});
    }

    // =========================================================================
    // 9-quinquies. SYMBOLOGIE PRO — Panneau de style & symbologie catégorisée
    // =========================================================================
    let currentStyleLayer = null;
    let currentCatLayer = null;
    const CATEGORY_PALETTE = ["#e63946", "#f77f00", "#fcbf49", "#2a9d8f", "#264653", "#10b981", "#3b82f6", "#8b5cf6", "#ec4899", "#64748b"];

    function openStylePanel(layerName) {
      currentStyleLayer = layerName;
      const cfg = getLayerStyleCfg(layerName);
      document.getElementById("style-layer-name").textContent = `Couche : ${layerName}`;
      document.getElementById("style-color").value = cfg.color;
      document.getElementById("style-point-icon").value = cfg.pointIcon;
      document.getElementById("style-icon-size").value = cfg.iconSize;
      document.getElementById("style-weight").value = cfg.weight;
      document.getElementById("style-weight-val").textContent = cfg.weight;
      document.getElementById("style-line-style").value =
        cfg.arrow ? "arrow" : (cfg.dashArray === "8,6" ? "dashed" : cfg.dashArray ? "dotted" : "solid");
      document.getElementById("style-fill-opacity").value = Math.round(cfg.fillOpacity * 100);
      document.getElementById("style-opacity-val").textContent = `${Math.round(cfg.fillOpacity * 100)}%`;

      const fieldSel = document.getElementById("style-label-field");
      fieldSel.innerHTML = "";
      const optAuto = document.createElement("option");
      optAuto.value = "";
      optAuto.textContent = "Automatique (1re valeur)";
      fieldSel.appendChild(optAuto);
      const lMeta = currentProject.schema.layers[layerName] || {};
      (lMeta.fields || []).forEach(f => {
        const opt = document.createElement("option");
        opt.value = f.name;
        opt.textContent = f.name;
        if (cfg.labelField === f.name) opt.selected = true;
        fieldSel.appendChild(opt);
      });
      document.getElementById("style-label-size").value = cfg.labelSize;
      document.getElementById("style-label-bg").value = cfg.labelBg;
      document.getElementById("style-modal").classList.remove("hidden");
    }

    function closeStyleModal() {
      document.getElementById("style-modal").classList.add("hidden");
    }

    function resetLayerStyle() {
      if (!currentStyleLayer || !currentProject) return;
      delete currentProject.styles[currentStyleLayer];
      getLayerStyleCfg(currentStyleLayer);
      renderSingleLayer(currentStyleLayer);
      refreshLayersDrawerUI();
      openStylePanel(currentStyleLayer);
      showToast("Style réinitialisé", "info");
    }

    function saveLayerStyle() {
      if (!currentStyleLayer || !currentProject) return;
      const cfg = getLayerStyleCfg(currentStyleLayer);
      cfg.color = document.getElementById("style-color").value;
      cfg.pointIcon = document.getElementById("style-point-icon").value;
      cfg.iconSize = document.getElementById("style-icon-size").value;
      cfg.weight = Number(document.getElementById("style-weight").value) || 3;
      const lineStyle = document.getElementById("style-line-style").value;
      cfg.dashArray = lineStyle === "dashed" ? "8,6" : lineStyle === "dotted" ? "2,7" : "";
      cfg.arrow = lineStyle === "arrow";
      cfg.fillOpacity = Number(document.getElementById("style-fill-opacity").value) / 100;
      cfg.labelField = document.getElementById("style-label-field").value;
      cfg.labelSize = document.getElementById("style-label-size").value;
      cfg.labelBg = document.getElementById("style-label-bg").value;
      renderSingleLayer(currentStyleLayer);
      refreshLayersDrawerUI();
      closeStyleModal();
      showToast(`Style appliqué à ${currentStyleLayer} ✓`, "check");
    }

    function openCategoriesFromStyle() {
      if (!currentStyleLayer) return;
      closeStyleModal();
      openCategoriesModal(currentStyleLayer);
    }

    function openCategoriesModal(layerName) {
      currentCatLayer = layerName;
      const sel = document.getElementById("cat-field-select");
      sel.innerHTML = "";
      const lMeta = currentProject.schema.layers[layerName] || {};
      const fields = (lMeta.fields || []).filter(f => !["Photo", "Vidéo", "Audio"].includes(f.type));
      if (fields.length === 0) {
        showToast("Aucun champ attributaire disponible sur cette couche", "warning");
        return;
      }
      fields.forEach(f => {
        const opt = document.createElement("option");
        opt.value = f.name;
        opt.textContent = `${f.name} (${f.type})`;
        sel.appendChild(opt);
      });
      const cfg = getLayerStyleCfg(layerName);
      if (cfg.categories && cfg.categories.field) sel.value = cfg.categories.field;
      rebuildCategoryValues();
      document.getElementById("categories-modal").classList.remove("hidden");
    }

    function closeCategoriesModal() {
      document.getElementById("categories-modal").classList.add("hidden");
      currentCatLayer = null;
    }

    function rebuildCategoryValues() {
      const field = document.getElementById("cat-field-select").value;
      const listEl = document.getElementById("cat-values-list");
      listEl.innerHTML = "";
      if (!currentCatLayer || !field) return;

      const col = currentProject.layersData[currentCatLayer] || { features: [] };
      const values = [];
      col.features.forEach(f => {
        const v = (f.properties || {})[field];
        if (v === undefined || v === null || v === "") return;
        const s = String(v);
        if (!values.includes(s)) values.push(s);
      });

      const cfg = getLayerStyleCfg(currentCatLayer);
      const prevColors = (cfg.categories && cfg.categories.field === field) ? cfg.categories.colors : {};

      if (values.length === 0) {
        listEl.innerHTML = '<p class="text-xs text-slate-500 text-center py-3">Aucune valeur trouvée dans les entités existantes.</p>';
        return;
      }

      values.forEach((v, i) => {
        const row = document.createElement("div");
        row.className = "flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-50 border border-slate-200";
        const label = document.createElement("span");
        label.className = "text-xs font-bold text-slate-700 truncate";
        label.textContent = v;
        const colorInput = document.createElement("input");
        colorInput.type = "color";
        colorInput.className = "w-10 h-8 rounded-lg border border-slate-300 cursor-pointer shrink-0";
        colorInput.dataset.catValue = v;
        colorInput.value = prevColors[v] || CATEGORY_PALETTE[i % CATEGORY_PALETTE.length];
        row.append(label, colorInput);
        listEl.appendChild(row);
      });
    }

    function applyCategories() {
      if (!currentCatLayer) return;
      const field = document.getElementById("cat-field-select").value;
      const colors = {};
      document.querySelectorAll("#cat-values-list input[type=color]").forEach(inp => {
        colors[inp.dataset.catValue] = inp.value;
      });
      const cfg = getLayerStyleCfg(currentCatLayer);
      cfg.categories = { field, colors };
      renderSingleLayer(currentCatLayer);
      refreshLayersDrawerUI();
      closeCategoriesModal();
      showToast(`Symbologie catégorisée (${field}) appliquée ✓`, "check");
    }

    function disableCategories() {
      if (!currentCatLayer) return;
      const cfg = getLayerStyleCfg(currentCatLayer);
      cfg.categories = null;
      renderSingleLayer(currentCatLayer);
      refreshLayersDrawerUI();
      closeCategoriesModal();
      showToast("Symbologie catégorisée désactivée", "info");
    }
