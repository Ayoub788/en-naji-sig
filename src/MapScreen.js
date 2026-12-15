// MapScreen — écran principal. Équivalent React Native de l'app HTML (Leaflet).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import MapView, { Circle, Marker, Polygon, Polyline, UrlTile } from 'react-native-maps';
import * as Location from 'expo-location';

import { BASEMAPS, BASEMAP_ORDER, COLORS, DEFAULT_REGION, GEOM_LABELS } from '../constants';
import { buildDemoProject } from '../demoProject';
import {
  featureCollectionCoords,
  lngLatToMapCoords,
  mapCoordsToLngLat,
  regionFromCoords,
} from '../utils/geo';
import { getActiveProjectId, setActiveProjectId, listLocalProjects, saveLocalProject } from '../storage';

import LayersDrawer from '../components/LayersDrawer';
import LayerPickerModal from '../components/LayerPickerModal';
import FeatureFormModal from '../components/FeatureFormModal';
import ProjectsModal from '../components/ProjectsModal';
import Toast from '../components/Toast';
import IconBtn from '../components/IconBtn';

export default function MapScreen() {
  const mapRef = useRef(null);

  // ---- état principal (miroir des variables globales du HTML) ----
  const [loading, setLoading] = useState(true);
  const [project, setProject] = useState(null); // { id, name, isDemo, schema, layersData }
  const [layersVisible, setLayersVisible] = useState({});
  const [basemapIdx, setBasemapIdx] = useState(0);
  const [region, setRegion] = useState(DEFAULT_REGION);

  // GPS
  const [gpsWatching, setGpsWatching] = useState(false);
  const [gpsLocation, setGpsLocation] = useState(null); // { latitude, longitude, accuracy }
  const locationSubscription = useRef(null);

  // Digitizing
  const [digitizing, setDigitizing] = useState(null); // { layerName, geomType, vertices: [{lat,lng}] }

  // Modals
  const [showLayersDrawer, setShowLayersDrawer] = useState(false);
  const [showLayerPicker, setShowLayerPicker] = useState(false);
  const [showProjects, setShowProjects] = useState(false);
  const [activeForm, setActiveForm] = useState(null); // { layerName, featureIndex, geometry }

  // Divers
  const [unsyncedCount, setUnsyncedCount] = useState(0);
  const [toast, setToast] = useState(null); // { message, type }

  const basemap = BASEMAPS[BASEMAP_ORDER[basemapIdx]];

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type, id: Date.now() });
  }, []);

  // ---- chargement initial : projet actif ou démo ----
  useEffect(() => {
    (async () => {
      try {
        const activeId = await getActiveProjectId();
        if (activeId) {
          const projects = await listLocalProjects();
          const p = projects.find((x) => x.id === activeId);
          if (p) mountProject(p);
        }
        if (!project) mountProject(buildDemoProject());
      } catch (e) {
        console.warn(e);
        mountProject(buildDemoProject());
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function mountProject(p) {
    setProject(p);
    const vis = {};
    (p.schema?.layer_order || []).forEach((name) => {
      vis[name] = true;
    });
    setLayersVisible(vis);
    setUnsyncedCount(0);
    setDigitizing(null);
    // zoom sur l'étendue du projet (zoomToProjectExtent)
    const allCoords = (p.schema?.layer_order || []).flatMap((name) =>
      featureCollectionCoords(p.layersData?.[name])
    );
    const r = regionFromCoords(allCoords);
    if (r && mapRef.current) {
      mapRef.current.animateToRegion(r, 600);
      setRegion(r);
    }
  }

  function persistProject(next) {
    setProject(next);
    saveLocalProject(next);
  }

  // ---- basemap (cycleBasemap) ----
  function cycleBasemap() {
    const nextIdx = (basemapIdx + 1) % BASEMAP_ORDER.length;
    setBasemapIdx(nextIdx);
    showToast(`Fond de carte : ${BASEMAPS[BASEMAP_ORDER[nextIdx]].label}`, 'globe');
  }

  // ---- GPS (toggleGPS) ----
  async function toggleGPS() {
    if (gpsWatching) {
      locationSubscription.current?.remove();
      locationSubscription.current = null;
      setGpsWatching(false);
      setGpsLocation(null);
      showToast('GPS désactivé', 'warning');
      return;
    }
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      showToast('Permission localisation refusée', 'error');
      return;
    }
    setGpsWatching(true);
    showToast('GPS activé — recherche du signal...', 'location');
    locationSubscription.current = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.High, timeInterval: 2000, distanceInterval: 2 },
      (pos) => {
        setGpsLocation({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
      }
    );
  }

  // ---- zoom sur position GPS ----
  function zoomToGPS() {
    if (!gpsLocation) {
      showToast('Activez d\'abord le GPS', 'warning');
      return;
    }
    mapRef.current?.animateToRegion({ ...gpsLocation, latitudeDelta: 0.002, longitudeDelta: 0.002 }, 500);
  }

  // ---- démarrer la numérisation (startNewFeatureFlow) ----
  function startNewFeature(layerName) {
    const layer = project.schema.layers[layerName];
    setShowLayerPicker(false);
    setDigitizing({
      layerName,
      geomType: layer.geometry,
      vertices: [],
    });
    showToast(`Numérisation ${GEOM_LABELS[layer.geometry] || layer.geometry} sur « ${layerName} » — touchez la carte`, 'edit');
  }

  // toucher la carte pendant la numérisation (handleMapTapForDigitizing)
  function handleMapPress(e) {
    if (!digitizing) return;
    const { latitude, longitude } = e.nativeEvent.coordinate;
    setDigitizing((d) => ({ ...d, vertices: [...d.vertices, { latitude, longitude }] }));
  }

  // addVertexFromGPS
  function addVertexFromGPS() {
    if (!digitizing) return;
    if (!gpsLocation) {
      showToast('GPS non prêt — activez le GPS et attendez le fix', 'warning');
      return;
    }
    setDigitizing((d) => ({
      ...d,
      vertices: [...d.vertices, { latitude: gpsLocation.latitude, longitude: gpsLocation.longitude }],
    }));
  }

  // cancelDigitizing
  function cancelDigitizing() {
    setDigitizing(null);
    showToast('Numérisation annulée', 'warning');
  }

  // finishDigitizing -> ouvre le formulaire de l'entité
  function finishDigitizing() {
    if (!digitizing) return;
    const minLen = digitizing.geomType === 'Point' ? 1 : digitizing.geomType === 'LineString' ? 2 : 3;
    if (digitizing.vertices.length < minLen) {
      showToast(`Il faut au moins ${minLen} sommet(s) pour un ${GEOM_LABELS[digitizing.geomType]}`, 'warning');
      return;
    }
    const coords = mapCoordsToLngLat(digitizing.vertices);
    const geometry =
      digitizing.geomType === 'Point'
        ? { type: 'Point', coordinates: coords[0] }
        : digitizing.geomType === 'LineString'
        ? { type: 'LineString', coordinates: coords }
        : { type: 'Polygon', coordinates: [[...coords, coords[0]]] }; // fermer le polygone

    setActiveForm({
      layerName: digitizing.layerName,
      featureIndex: null, // nouvelle entité
      geometry,
    });
  }

  // saveFeatureForm (appelé par le modal après validation)
  function handleFormSave({ layerName, properties, geometry }) {
    const next = JSON.parse(JSON.stringify(project));
    if (!next.layersData[layerName]) next.layersData[layerName] = { type: 'FeatureCollection', features: [] };
    next.layersData[layerName].features.push({ type: 'Feature', properties, geometry });
    persistProject(next);
    setActiveForm(null);
    setDigitizing(null);
    setUnsyncedCount((c) => c + 1);
    showToast('Entité enregistrée ✔', 'check');
  }

  // deleteCurrentFeature
  function handleFormDelete() {
    if (!activeForm || activeForm.featureIndex == null) return;
    const next = JSON.parse(JSON.stringify(project));
    next.layersData[activeForm.layerName].features.splice(activeForm.featureIndex, 1);
    persistProject(next);
    setActiveForm(null);
    setDigitizing(null);
    setUnsyncedCount((c) => c + 1);
    showToast('Entité supprimée', 'warning');
  }

  // zoomToProjectExtent
  function zoomToProjectExtent() {
    if (!project) return;
    const allCoords = (project.schema?.layer_order || []).flatMap((name) =>
      featureCollectionCoords(project.layersData?.[name])
    );
    const r = regionFromCoords(allCoords);
    if (r) mapRef.current?.animateToRegion(r, 600);
    else showToast('Aucune entité à afficher', 'warning');
  }

  // ---- rendu des couches (renderSingleLayer) ----
  const renderLayers = useMemo(() => {
    if (!project) return null;
    return (project.schema?.layer_order || []).map((layerName) => {
      if (!layersVisible[layerName]) return null;
      const meta = project.schema.layers[layerName];
      const fc = project.layersData?.[layerName];
      if (!fc) return null;
      return (
        <React.Fragment key={layerName}>
          {fc.features.map((feature, idx) => {
            const g = feature.geometry;
            if (!g) return null;
            const onPress = () =>
              setActiveForm({ layerName, featureIndex: idx, geometry: g });
            if (g.type === 'Point' || g.type === 'MultiPoint') {
              const pts = g.type === 'Point' ? [g.coordinates] : g.coordinates;
              return pts.map(([lng, lat], i) => (
                <Marker
                  key={`${layerName}_${idx}_${i}`}
                  coordinate={{ latitude: lat, longitude: lng }}
                  onPress={onPress}
                  anchor={{ x: 0.5, y: 0.5 }}
                >
                  <View style={[styles.pointMarker, { backgroundColor: meta.color }]} />
                </Marker>
              ));
            }
            if (g.type === 'LineString' || g.type === 'MultiLineString') {
              const lines = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
              return lines.map((line, i) => (
                <Polyline
                  key={`${layerName}_${idx}_${i}`}
                  coordinates={lngLatToMapCoords(line)}
                  strokeColor={meta.color}
                  strokeWidth={3}
                  tappable
                  onPress={onPress}
                />
              ));
            }
            if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
              const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
              return polys.map((poly, i) =>
                poly.map((ring, j) => (
                  <Polygon
                    key={`${layerName}_${idx}_${i}_${j}`}
                    coordinates={lngLatToMapCoords(ring)}
                    strokeColor={meta.color}
                    fillColor={`${meta.color}44`}
                    strokeWidth={2}
                    tappable
                    onPress={onPress}
                  />
                ))
              );
            }
            return null;
          })}
        </React.Fragment>
      );
    });
  }, [project, layersVisible]);

  // ---- écran de chargement ----
  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color={COLORS.accent} />
        <Text style={{ color: COLORS.textSecondary, marginTop: 12 }}>Chargement EN_NAJI SIG...</Text>
      </View>
    );
  }

  const modeBadge = project?.isDemo ? 'DÉMO' : project?.cloud ? 'CLOUD' : 'LOCAL';
  const modeColor = project?.isDemo ? COLORS.accentYellow : project?.cloud ? COLORS.accentGreen : COLORS.accent;

  return (
    <View style={styles.container}>
      {/* ===== CARTE ===== */}
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={region}
        onPress={handleMapPress}
        toolbarEnabled={false}
        showsUserLocation={false}
        showsCompass={false}
        rotateEnabled={false}
        pitchEnabled={false}
      >
        <UrlTile
          urlTemplate={basemap.urlTemplate}
          maximumZ={basemap.maximumZ}
          flipY={false}
          zIndex={-1}
        />
        {renderLayers}

        {/* Marqueur GPS + cercle de précision (gpsMarker / gpsCircle) */}
        {gpsLocation && (
          <>
            <Circle
              center={gpsLocation}
              radius={Math.max(gpsLocation.accuracy || 10, 5)}
              strokeColor="rgba(14,165,233,0.6)"
              fillColor="rgba(14,165,233,0.15)"
            />
            <Marker coordinate={gpsLocation} anchor={{ x: 0.5, y: 0.5 }}>
              <View style={styles.gpsMarkerOuter}>
                <View style={styles.gpsMarkerInner} />
              </View>
            </Marker>
          </>
        )}

        {/* Géométrie en cours de numérisation (redrawTempGeometry) */}
        {digitizing && digitizing.vertices.length > 0 && (
          <>
            {digitizing.geomType === 'Point' ? null : (
              <Polyline
                coordinates={[
                  ...digitizing.vertices,
                  ...(digitizing.geomType === 'Polygon' && digitizing.vertices.length > 2
                    ? [digitizing.vertices[0]]
                    : []),
                ]}
                strokeColor={COLORS.accent}
                strokeWidth={3}
                lineDashPattern={[6, 4]}
              />
            )}
            {digitizing.vertices.map((v, i) => (
              <Marker key={`vtx_${i}`} coordinate={v} anchor={{ x: 0.5, y: 0.5 }}>
                <View style={styles.vertexDot} />
              </Marker>
            ))}
          </>
        )}
      </MapView>

      {/* ===== HEADER (barre supérieure) ===== */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.logoBox}>
            <Text style={styles.logoText}>✦</Text>
          </View>
          <View>
            <Text style={styles.headerTitle} numberOfLines={1}>
              EN_NAJI SIG
            </Text>
            <View style={styles.badgeRow}>
              <View style={[styles.badge, { backgroundColor: modeColor }]}>
                <Text style={styles.badgeText}>{modeBadge}</Text>
              </View>
              <Text style={styles.headerProject} numberOfLines={1}>
                {project?.name || ''}
              </Text>
            </View>
          </View>
        </View>
        <View style={styles.headerRight}>
          <IconBtn label=" couches" onPress={() => setShowLayersDrawer(true)} />
          <IconBtn label=" projets" onPress={() => setShowProjects(true)} />
          {unsyncedCount > 0 && (
            <View style={styles.unsyncedBadge}>
              <Text style={styles.unsyncedText}>{unsyncedCount}</Text>
            </View>
          )}
        </View>
      </View>

      {/* ===== BANNIÈRE NUMÉRISATION ===== */}
      {digitizing && (
        <View style={styles.digitizeBanner}>
          <Text style={styles.digitizeText}>
            Numérisation « {digitizing.layerName} » ({GEOM_LABELS[digitizing.geomType]}) —{' '}
            {digitizing.vertices.length} sommet(s)
          </Text>
          <View style={styles.digitizeActions}>
            <Pressable style={[styles.digBtn, { backgroundColor: COLORS.accentGreen }]} onPress={finishDigitizing}>
              <Text style={styles.digBtnText}>Terminer</Text>
            </Pressable>
            <Pressable style={[styles.digBtn, { backgroundColor: COLORS.cardLight }]} onPress={addVertexFromGPS}>
              <Text style={styles.digBtnText}>+ GPS</Text>
            </Pressable>
            <Pressable style={[styles.digBtn, { backgroundColor: COLORS.accentRed }]} onPress={cancelDigitizing}>
              <Text style={styles.digBtnText}>Annuler</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* ===== CONTRÔLES FLOTTANTS (côté droit) ===== */}
      <View style={styles.controls}>
        <IconBtn big label="{" onPress={cycleBasemap} />
        <IconBtn big label="⊙" active={gpsWatching} onPress={toggleGPS} />
        {gpsWatching && <IconBtn big label="⌖" onPress={zoomToGPS} />}
        {!digitizing && (
          <IconBtn big label="+" accent onPress={() => setShowLayerPicker(true)} />
        )}
        <IconBtn big label="⤢" onPress={zoomToProjectExtent} />
      </View>

      {/* ===== INFOS GPS BAS GAUCHE ===== */}
      {gpsLocation && (
        <View style={styles.gpsInfo}>
          <Text style={styles.gpsInfoText}>
            Lat {gpsLocation.latitude.toFixed(5)} · Lng {gpsLocation.longitude.toFixed(5)} · ±
            {(gpsLocation.accuracy || 0).toFixed(0)} m
          </Text>
        </View>
      )}

      {/* ===== MODALS ===== */}
      <LayersDrawer
        visible={showLayersDrawer}
        onClose={() => setShowLayersDrawer(false)}
        project={project}
        layersVisible={layersVisible}
        onToggleLayer={(name) => setLayersVisible((v) => ({ ...v, [name]: !v[name] }))}
        onZoomLayer={(name) => {
          const coords = featureCollectionCoords(project.layersData?.[name]);
          const r = regionFromCoords(coords);
          if (r) mapRef.current?.animateToRegion(r, 600);
          else showToast('Couche vide', 'warning');
        }}
        onAddFeature={(name) => startNewFeature(name)}
      />

      <LayerPickerModal
        visible={showLayerPicker}
        onClose={() => setShowLayerPicker(false)}
        project={project}
        onPick={startNewFeature}
      />

      <FeatureFormModal
        visible={!!activeForm}
        formContext={activeForm}
        project={project}
        onClose={() => {
          setActiveForm(null);
          setDigitizing(null);
        }}
        onSave={handleFormSave}
        onDelete={handleFormDelete}
        showToast={showToast}
      />

      <ProjectsModal
        visible={showProjects}
        onClose={() => setShowProjects(false)}
        currentProject={project}
        onMountProject={(p) => {
          setShowProjects(false);
          mountProject(p);
          showToast(`Projet « ${p.name} » chargé`, 'check');
        }}
        showToast={showToast}
      />

      <Toast toast={toast} onDone={() => setToast(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bgDark },
  center: { alignItems: 'center', justifyContent: 'center' },
  header: {
    position: 'absolute',
    top: Platform.OS === 'android' ? 28 : 54,
    left: 10,
    right: 10,
    zIndex: 30,
    backgroundColor: 'rgba(15,23,42,0.95)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  logoBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: COLORS.emerald,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  logoText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  headerTitle: { color: COLORS.textPrimary, fontWeight: 'bold', fontSize: 14 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  badge: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6 },
  badgeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  headerProject: { color: COLORS.textSecondary, fontSize: 10, flexShrink: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  unsyncedBadge: {
    backgroundColor: COLORS.accentYellow,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  unsyncedText: { color: '#000', fontSize: 11, fontWeight: '700' },
  digitizeBanner: {
    position: 'absolute',
    bottom: 110,
    left: 10,
    right: 10,
    zIndex: 30,
    backgroundColor: 'rgba(15,23,42,0.97)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.accent,
    padding: 10,
  },
  digitizeText: { color: COLORS.textPrimary, fontSize: 12, marginBottom: 8 },
  digitizeActions: { flexDirection: 'row', gap: 8 },
  digBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
  digBtnText: { color: '#fff', fontWeight: '600', fontSize: 12 },
  controls: {
    position: 'absolute',
    right: 10,
    top: Platform.OS === 'android' ? 100 : 126,
    zIndex: 30,
    gap: 8,
  },
  gpsInfo: {
    position: 'absolute',
    bottom: 24,
    left: 10,
    zIndex: 30,
    backgroundColor: 'rgba(15,23,42,0.9)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  gpsInfoText: { color: COLORS.textSecondary, fontSize: 10 },
  pointMarker: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2.5,
    borderColor: '#fff',
  },
  gpsMarkerOuter: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: COLORS.accent,
    borderWidth: 3,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsMarkerInner: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#fff' },
  vertexDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: COLORS.accent,
    borderWidth: 2,
    borderColor: '#fff',
  },
});
