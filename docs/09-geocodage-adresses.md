# SISBM CORE — Adresses lisibles (géocodage inverse, sans flespi)

Transformer une position GPS en adresse (« Boulevard Latrille, Deux Plateaux,
Cocody, Abidjan ») avec un serveur **Nominatim auto-hébergé**, limité à la
Côte d'Ivoire. Le plugin flespi `nominatim-reverse-geocoding` n'est **pas**
utilisé : il géocode chaque trame (coût, latence) et, pointé sur
`nominatim.openstreetmap.org`, enfreint la charte d'usage de ce service
(1 requête/s, usage flotte interdit, blocage d'IP).

## Ce qui est géocodé

On ne géocode **pas** la table `positions` ligne par ligne : seulement ce qui
est affiché à l'utilisateur.

| Cible | Colonne | Quand |
|---|---|---|
| Dernière position d'un véhicule | `vehicle_last_positions.address` (+ `address_location`) | Jamais géocodée, ou véhicule déplacé de plus de `GEOCODING_REFRESH_METERS` (100 m) |
| Fin de trajet | `trips.end_address` | Trajet `closed`, depuis `GEOCODING_BACKFILL_DAYS` (30 j) |
| Début de trajet | `trips.start_address` | Idem |
| Événement (excès de vitesse, zone, POI…) | `events.address` | Événement localisé, depuis 30 j |

Ordre de traitement : dernière position → fin de trajet → début de trajet →
événement ; les plus récents d'abord.

## Architecture

```
domain/geocoding/address_policy.ts           libellé, coordonnées valides, clé de cache
application/geocoding/ports.ts                ReverseGeocoder, AddressTargetRepository
application/geocoding/use_cases/
    fill_missing_addresses.ts                 un passage de remplissage
infrastructure/geocoding/
    nominatim_reverse_geocoder.ts             HTTP /reverse (jsonv2, zoom 18, fr)
    cached_reverse_geocoder.ts                cache Redis par point arrondi (~11 m)
infrastructure/persistence/repositories/
    address_target_repository.ts              cibles en attente + écriture
commands/geocode_addresses.ts                 sisbm:geocode:addresses [--watch] [--kind]
presentation/http/controllers/telemetry/
    geocoding_controller.ts                   GET /geocoding/reverse
```

- **Cache Redis** : `sisbm:geocode:<langue>:<lat,lon arrondis à 4 décimales>`,
  30 jours si trouvée, 1 jour si introuvable. Un véhicule qui revient au même
  dépôt ne déclenche plus de requête.
- **Introuvable** : la colonne reçoit `''` (déjà traité, rien à afficher) ; les
  lecteurs renvoient `null` (`NULLIF`).
- **Serveur indisponible** (import en cours, arrêt, délai dépassé) : rien n'est
  écrit, le passage s'arrête après 3 échecs consécutifs et reprend au suivant.
- **Dernière position** : l'adresse n'est renvoyée par l'API que si le véhicule
  est à moins de `GEOCODING_DISPLAY_MAX_METERS` (250 m) du point géocodé ;
  sinon `address: null` jusqu'au passage suivant (jamais d'adresse périmée).

## Mise en route

```bash
# 1. Mot de passe interne du serveur d'adresses dans .env
NOMINATIM_DB_PASSWORD=<à choisir>

# 2. Démarrer Nominatim — premier démarrage : import de l'extrait (20 à 60 min)
npm run docker:up:adresses
docker logs -f sisbm_nominatim        # attendre la fin de l'import

# 3. Migration (colonnes events.address, vehicle_last_positions.address_location)
node ace migration:run

# 4. Lancer le worker
docker compose --env-file .env -f docker/docker-compose.yml up -d geocoder
```

Hors Docker (développement), publier le port 8080 de `nominatim` puis :

```bash
NOMINATIM_URL=http://localhost:8080 node ace sisbm:geocode:addresses          # un passage
NOMINATIM_URL=http://localhost:8080 node ace sisbm:geocode:addresses --watch  # en continu
node ace sisbm:geocode:addresses --kind=trip_end                              # un seul type
```

Sans `NOMINATIM_URL`, la commande s'arrête avec un message et la route renvoie
503 `E_GEOCODING_DISABLED` : le reste de la plateforme fonctionne normalement.

## Variables d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `NOMINATIM_URL` | *(vide = désactivé)* | `http://nominatim:8080` dans Docker |
| `NOMINATIM_LANGUAGE` | `fr` | Langue des libellés |
| `NOMINATIM_TIMEOUT_MS` | `5000` | Délai par requête |
| `GEOCODING_CACHE_PRECISION` | `4` | Décimales de la clé de cache (4 ≈ 11 m) |
| `GEOCODING_CACHE_TTL_SECONDS` | `2592000` | Durée du cache (30 j) |
| `GEOCODING_INTERVAL_SECONDS` | `30` | Pause entre deux passages (`--watch`) |
| `GEOCODING_BATCH_SIZE` | `200` | Cibles max par type et par passage |
| `GEOCODING_BACKFILL_DAYS` | `30` | Ancienneté max des trajets/événements rattrapés |
| `GEOCODING_REFRESH_METERS` | `100` | Déplacement qui déclenche un nouveau géocodage |
| `GEOCODING_DISPLAY_MAX_METERS` | `250` | Distance max pour afficher l'adresse de la dernière position |
| `NOMINATIM_DB_PASSWORD` | *(requis par Compose)* | Mot de passe PostgreSQL interne de Nominatim |
| `NOMINATIM_PBF_URL` / `NOMINATIM_REPLICATION_URL` | extrait Côte d'Ivoire Geofabrik | Changer de pays |
| `NOMINATIM_UPDATE_MODE` | `continuous` | `once`, `catch-up`, ou `none` pour figer |

## API

`GET /api/v1/geocoding/reverse?lat=5.355&lon=-3.99` (client) et
`GET /api/v1/admin/geocoding/reverse?…` (admin) — permission `viewVehicles`.

```json
{ "data": { "label": "Boulevard Latrille, Cocody, Abidjan",
            "components": { "road": "Boulevard Latrille", "suburb": "Cocody", "city": "Abidjan", "country_code": "ci" },
            "latitude": 5.355, "longitude": -3.99 } }
```

Erreurs : 404 `E_ADDRESS_NOT_FOUND`, 503 `E_GEOCODER_UNAVAILABLE`,
503 `E_GEOCODING_DISABLED`, 422 coordonnées invalides.

Champs ajoutés aux réponses existantes : `lastPosition.address` (véhicule),
`address` (événements) ; `startAddress` / `endAddress` des trajets sont
désormais remplis.

## Plugin flespi

Le détacher des boîtiers puis le supprimer (flespi.io → Plugins →
`nominatim-reverse-geocoding` → onglet *Devices*). Il n'est plus lu par le
backend.

## Limites

- **Couverture OSM** : beaucoup de rues d'Abidjan et de l'intérieur n'ont pas
  de nom dans OpenStreetMap. Le libellé commence alors au quartier ou à la
  commune (« Yopougon, Abidjan »). Les zones et POI SISBM restent la référence
  pour les sites des clients.
- Trajets et événements de plus de 30 jours : non rattrapés (augmenter
  `GEOCODING_BACKFILL_DAYS` ponctuellement si besoin).
- Une seule instance du worker agit à la fois (verrou Redis) : inutile d'en
  lancer plusieurs.
