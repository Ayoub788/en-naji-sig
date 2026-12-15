// Utilitaires géo — équivalent des helpers Leaflet du HTML original
export function makeGeoJSON(geometryType, coordinates, properties = {}) {
  return {
    type: 'Feature',
    properties,
    geometry: {
      type: geometryType,
      coordinates,
    },
  };
}

// Convertit [[lng, lat], ...] (GeoJSON) vers [{latitude, longitude}, ...] (react-native-maps)
export function lngLatToMapCoords(ring) {
  return ring.map(([lng, lat]) => ({ latitude: lat, longitude: lng }));
}

// Convertit [{latitude, longitude}, ...] vers [[lng, lat], ...] (GeoJSON)
export function mapCoordsToLngLat(coords) {
  return coords.map((c) => [c.longitude, c.latitude]);
}

// Centre d'un ensemble de coordonnées
export function centroidOfPoints(points) {
  if (!points || points.length === 0) return null;
  let lat = 0;
  let lng = 0;
  points.forEach((p) => {
    lat += p.latitude ?? p[1];
    lng += p.longitude ?? p[0];
  });
  const n = points.length;
  return { latitude: lat / n, longitude: lng / n };
}

// Collecte tous les points d'une FeatureCollection pour calculer l'étendue
export function featureCollectionCoords(fc) {
  const coords = [];
  (fc?.features || []).forEach((f) => {
    const g = f.geometry;
    if (!g) return;
    if (g.type === 'Point') coords.push(g.coordinates);
    else if (g.type === 'MultiPoint') coords.push(...g.coordinates);
    else if (g.type === 'LineString') coords.push(...g.coordinates);
    else if (g.type === 'MultiLineString') g.coordinates.forEach((l) => coords.push(...l));
    else if (g.type === 'Polygon') g.coordinates.forEach((r) => coords.push(...r));
    else if (g.type === 'MultiPolygon')
      g.coordinates.forEach((p) => p.forEach((r) => coords.push(...r)));
  });
  return coords.map(([lng, lat]) => ({ latitude: lat, longitude: lng }));
}

// Renvoie la region englobante (comme zoomToProjectExtent)
export function regionFromCoords(coords, padding = 0.003) {
  if (!coords || coords.length === 0) return null;
  const lats = coords.map((c) => c.latitude);
  const lngs = coords.map((c) => c.longitude);
  const minLat = Math.min(...lats) - padding;
  const maxLat = Math.max(...lats) + padding;
  const minLng = Math.min(...lngs) - padding;
  const maxLng = Math.max(...lngs) + padding;
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max(maxLat - minLat, 0.005),
    longitudeDelta: Math.max(maxLng - minLng, 0.005),
  };
}

export function generateFeatureId() {
  return `f_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
}
