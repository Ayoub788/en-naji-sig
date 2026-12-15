// Constants — miroir de la config du fichier HTML original
export const COLORS = {
  bgDark: '#0f172a',
  bgDarker: '#020617',
  card: '#1e293b',
  cardLight: '#334155',
  border: '#334155',
  textPrimary: '#f1f5f9',
  textSecondary: '#94a3b8',
  accent: '#38bdf8',
  accentGreen: '#10b981',
  accentRed: '#ef4444',
  accentYellow: '#f59e0b',
  emerald: '#059669',
  teal: '#0d9488',
};

export const DEFAULT_REGION = {
  latitude: 35.5785,
  longitude: -5.3684,
  latitudeDelta: 0.02,
  longitudeDelta: 0.02,
};

// Fond de carte — mêmes tuiles que la version web
export const BASEMAPS = {
  hybrid: {
    key: 'hybrid',
    label: 'Google Hybride',
    urlTemplate: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    maximumZ: 21,
  },
  satellite: {
    key: 'satellite',
    label: 'Google Satellite',
    urlTemplate: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
    maximumZ: 21,
  },
  osm: {
    key: 'osm',
    label: 'OpenStreetMap',
    urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maximumZ: 19,
  },
};

export const BASEMAP_ORDER = ['hybrid', 'satellite', 'osm'];

export const GOOGLE_CLIENT_ID =
  '467796614097-uvm8pv3c1f81rgti1m3svsrdfh3hr9kp.apps.googleusercontent.com';
export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'];
export const DRIVE_ROOT_NAME = 'Naji_SIG_Projects';

// Icônes par type de géométrie (caractères simples, pas de lib d'icônes externe)
export const GEOM_LABELS = {
  Point: 'Point',
  LineString: 'Ligne',
  Polygon: 'Polygone',
};

export const FIELD_TYPES = {
  TEXT: 'Texte',
  NUMBER: 'Nombre',
  CHOICE: 'Liste de choix',
  PHOTO: 'Photo',
  VIDEO: 'Vidéo',
  AUDIO: 'Audio',
};
