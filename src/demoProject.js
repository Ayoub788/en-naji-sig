// Projet démo — copie conforme du loadDemoProject() du HTML original
export const DEMO_SCHEMA = {
  project_name: 'app_test_snc',
  crs: 'EPSG:4326',
  layer_order: ['CARE', 'Points_Terrain'],
  layers: {
    CARE: {
      geometry: 'Polygon',
      color: '#e63946',
      geojson_file: 'CARE.geojson',
      fields: [
        { name: 'id', type: 'Nombre', choices: [] },
        { name: 'test', type: 'Texte', choices: [] },
        { name: 'image', type: 'Photo', choices: [] },
        {
          name: 'etat_zone',
          type: 'Liste de choix',
          choices: ['Conforme', 'À inspecter', 'Urgent'],
        },
      ],
    },
    Points_Terrain: {
      geometry: 'Point',
      color: '#10b981',
      geojson_file: 'Points_Terrain.geojson',
      fields: [
        { name: 'nom_objet', type: 'Texte', choices: [] },
        { name: 'etat', type: 'Liste de choix', choices: ['Bon', 'Moyen', 'Dégradé', 'Urgent'] },
        { name: 'photo_terrain', type: 'Photo', choices: [] },
        { name: 'video_terrain', type: 'Vidéo', choices: [] },
        { name: 'note_vocale', type: 'Audio', choices: [] },
      ],
    },
  },
};

export const DEMO_GEOJSON = {
  CARE: {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          id: 1,
          test: 'ayoub naji',
          image: '',
          etat_zone: 'Conforme',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-5.3684, 35.5785],
              [-5.3660, 35.5785],
              [-5.3660, 35.5800],
              [-5.3684, 35.5800],
              [-5.3684, 35.5785],
            ],
          ],
        },
      },
    ],
  },
  Points_Terrain: {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          nom_objet: 'Poteau électrique',
          etat: 'Bon',
          photo_terrain: '',
          video_terrain: '',
          note_vocale: '',
        },
        geometry: {
          type: 'Point',
          coordinates: [-5.3672, 35.5792],
        },
      },
    ],
  },
};

export function buildDemoProject() {
  return {
    id: 'demo_app_test_snc',
    name: 'app_test_snc',
    isDemo: true,
    schema: JSON.parse(JSON.stringify(DEMO_SCHEMA)),
    layersData: JSON.parse(JSON.stringify(DEMO_GEOJSON)),
  };
}
