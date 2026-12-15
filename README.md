# EN_NAJI SIG Terrain

Application web de collecte de données terrain (GPS, photos, vidéos, audios) synchronisée avec QGIS via Google Drive.

## 🚀 Utilisation

Ouvrir simplement **https://ayoub788.github.io/en-naji-sig/** — l'application fonctionne dans le navigateur, sans installation.

## 📲 Installation en application (PWA)

Le site est une **PWA** : il peut s'installer comme une vraie application sur le téléphone ou le PC.

- **Android / Chrome** : une barre « Installer l'application » apparaît automatiquement (bouton vert *Installer* dans le menu latéral).
- **iPhone / iPad (Safari)** : bouton *Partager* → « Sur l'écran d'accueil ». Une aide s'affiche dans l'application au premier passage.
- **PC (Chrome / Edge)** : icône d'installation dans la barre d'adresse.

Une fois installée, l'application s'ouvre en plein écran (mode *standalone*), avec sa propre icône.

## 📴 Mode hors-ligne

L'application est conçue pour le travail sur le terrain, **sans réseau** :

- Le cache du *service worker* (`sw.js`) conserve l'interface, le moteur de cartes **Leaflet** (CDN, mis en cache à la première visite) et les icônes.
- Les **tuiles de cartes** consultées (Google Maps / OpenStreetMap) sont mises en cache au fur et à mesure et restent visibles hors connexion.
- La saisie (points GPS, photos, vidéos, audios) continue en hors-ligne ; la synchronisation Google Drive reprend automatiquement au retour du réseau. Un badge « hors-ligne » en bas à droite indique l'état de la connexion.
- Google Drive / OAuth reste toujours en ligne (jamais mis en cache).

## 🧭 Mode démo

Raccourci : **https://ayoub788.github.io/en-naji-sig/?demo=1** — ouvre directement le projet de démonstration `app_test_snc`, utilisable hors-ligne pour tester la saisie.

## 🗂️ Contenu du dépôt

| Fichier / dossier | Rôle |
| --- | --- |
| `index.html` | Application principale (interface + logique) |
| `en_naji_sig_terrain.html` | Version historique mono-fichier |
| `manifest.webmanifest` | Manifeste PWA (nom, icônes, thème) |
| `sw.js` | Service worker (cache app shell + tuiles cartes) |
| `icons/` | Icônes PWA (SVG : any + maskable + favicon) |
| `privacy.med` | Politique de confidentialité |

## 🔧 Développement

Pour tester en local (le service worker exige HTTPS ou localhost) :

```bash
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

Après chaque modification de `sw.js` ou des fichiers en cache, incrémenter la constante `VERSION` pour forcer la mise à jour du cache chez les utilisateurs.
