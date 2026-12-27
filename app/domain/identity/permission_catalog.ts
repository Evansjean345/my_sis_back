/**
 * =========================================================================
 *  CATALOGUE DES PERMISSIONS — rôles personnalisés (CRUD par ressource)
 * =========================================================================
 *
 * Un rôle PERSONNALISÉ (non système, propre à une organisation) reçoit des
 * permissions choisies dans ce catalogue, au format `ressource:action` :
 *
 *   ressources : véhicules, trackers, utilisateurs, géofences, politiques,
 *                alertes, incidents, rapports, commandes, journal d'audit ;
 *   actions    : read (consulter), create, update, delete.
 *
 * Les rôles système gardent leurs permissions historiques (`vehicle:*`,
 * `vehicle:write`, `command:immobilize`…). Les deux formes coexistent grâce
 * aux IMPLICATIONS ci-dessous, appliquées par `covers()` (role_policy) :
 *
 *   `ressource:write`      ⇒ create, update, delete (rôles historiques)
 *   `command:create`       ⇒ `command:immobilize` (couper / rétablir un moteur)
 *   `command:immobilize`   ⇒ `command:read` (journal des commandes)
 *
 * Les commandes SENSIBLES (`command:sensitive` : mot de passe, APN, sortie
 * brute) restent hors catalogue : réservées au super administrateur.
 *
 * Fonctions pures, sans dépendance.
 */

export const PERMISSION_RESOURCES = [
  'vehicle',
  'device',
  'user',
  'geofence',
  'policy',
  'alert',
  'incident',
  'report',
  'command',
  'audit',
] as const
export type PermissionResource = (typeof PERMISSION_RESOURCES)[number]

export const PERMISSION_ACTIONS = ['read', 'create', 'update', 'delete'] as const
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number]

/** Actions proposées par ressource : le journal d'audit ne se lit qu'en lecture. */
export const RESOURCE_ACTIONS: Readonly<Record<PermissionResource, readonly PermissionAction[]>> = {
  vehicle: PERMISSION_ACTIONS,
  device: PERMISSION_ACTIONS,
  user: PERMISSION_ACTIONS,
  geofence: PERMISSION_ACTIONS,
  policy: PERMISSION_ACTIONS,
  alert: PERMISSION_ACTIONS,
  incident: PERMISSION_ACTIONS,
  report: PERMISSION_ACTIONS,
  command: PERMISSION_ACTIONS,
  audit: ['read'],
}

export const PERMISSION_RESOURCE_LABELS: Readonly<Record<PermissionResource, string>> = {
  vehicle: 'Véhicules',
  device: 'Trackers',
  user: 'Utilisateurs',
  geofence: 'Géofences',
  policy: 'Politiques',
  alert: 'Alertes',
  incident: 'Incidents',
  report: 'Rapports',
  command: 'Commandes',
  audit: "Journal d'audit",
}

export const PERMISSION_ACTION_LABELS: Readonly<Record<PermissionAction, string>> = {
  read: 'Consulter',
  create: 'Créer',
  update: 'Modifier',
  delete: 'Supprimer',
}

/** Ce que couvre chaque ressource, pour l'aide à l'écran de création d'un rôle. */
export const PERMISSION_RESOURCE_HINTS: Readonly<Record<PermissionResource, string>> = {
  vehicle: 'Véhicules, flottes, conducteurs, supervision et trajets',
  device: 'Boîtiers GPS, groupes de trackers et canaux flespi',
  user: 'Comptes utilisateurs et rôles personnalisés',
  geofence: "Zones géographiques et points d'intérêt",
  policy: 'Règles, contrôle de vitesse et calendriers d’utilisation',
  alert: 'Centre des alertes et événements',
  incident: 'Dossiers d’incident',
  report: "Rapports d'événements : consulter = aperçu, créer = export Excel ou PDF",
  command: 'Commandes des boîtiers : consulter = journal, créer = coupure et rétablissement moteur',
  audit: "Journal d'audit (lecture seule)",
}

/** Catalogue sérialisable, servi au tableau de bord (`GET /roles/catalog`). */
export function permissionCatalog() {
  return PERMISSION_RESOURCES.map((resource) => ({
    resource,
    label: PERMISSION_RESOURCE_LABELS[resource],
    hint: PERMISSION_RESOURCE_HINTS[resource],
    actions: RESOURCE_ACTIONS[resource].map((action) => ({
      action,
      permission: `${resource}:${action}`,
      label: PERMISSION_ACTION_LABELS[action],
    })),
  }))
}

/** Toutes les permissions du catalogue (`vehicle:read`, `vehicle:create`…). */
export const CATALOG_PERMISSIONS: readonly string[] = PERMISSION_RESOURCES.flatMap((r) =>
  RESOURCE_ACTIONS[r].map((a) => `${r}:${a}`)
)

/**
 * Normalise les permissions d'un rôle personnalisé.
 *
 *   - refuse tout ce qui n'est pas au catalogue (joker `*`, `ressource:*`,
 *     `command:sensitive`, `organization:*`… restent réservés aux rôles système) ;
 *   - ajoute la LECTURE d'une ressource dès qu'une autre action y est cochée
 *     (modifier un véhicule sans pouvoir le voir n'a pas de sens) ;
 *   - dédoublonne et trie dans l'ordre du catalogue.
 */
export function normalizeCustomPermissions(
  input: readonly string[]
): { ok: true; permissions: string[] } | { ok: false; invalid: string[] } {
  const demandees = new Set(input.map((p) => p.trim()).filter(Boolean))
  const invalid = [...demandees].filter((p) => !CATALOG_PERMISSIONS.includes(p))
  if (invalid.length > 0) return { ok: false, invalid }
  for (const p of [...demandees]) {
    const [resource] = p.split(':')
    demandees.add(`${resource}:read`)
  }
  return { ok: true, permissions: CATALOG_PERMISSIONS.filter((p) => demandees.has(p)) }
}

/* ------------------------------------------------------------ implications */

const WRITE_ACTIONS = ['create', 'update', 'delete'] as const

/**
 * Permissions détenues, complétées de celles qu'elles impliquent (voir l'en-tête).
 * Les jokers `*` et `ressource:*` sont traités par `covers()`.
 */
export function expandPermissions(granted: readonly string[]): Set<string> {
  const out = new Set(granted)
  for (const p of granted) {
    const [resource, action] = p.split(':')
    if (action === 'write') for (const a of WRITE_ACTIONS) out.add(`${resource}:${a}`)
  }
  if (out.has('command:create')) out.add('command:immobilize')
  if (out.has('command:immobilize')) out.add('command:read')
  return out
}

/* ------------------------------------------------ action d'une requête HTTP */

/**
 * Action d'écriture visée par une requête, d'après sa méthode et son motif de
 * route (`/vehicles/:id/archive`) :
 *
 *   DELETE            → delete
 *   PUT / PATCH       → update
 *   POST sans `:id`   → create   (POST /vehicles)
 *   POST avec `:id`   → update   (POST /vehicles/:id/archive, /groups/:id/members)
 */
export function writeActionOf(
  method: string,
  routePattern: string
): Exclude<PermissionAction, 'read'> {
  const m = method.toUpperCase()
  if (m === 'DELETE') return 'delete'
  if (m === 'PUT' || m === 'PATCH') return 'update'
  // Création dans une organisation désignée (`/organizations/:id/users`).
  if (/\/organizations\/:[^/]+\/[^/:]+$/.test(routePattern)) return 'create'
  // POST sur un élément (`/:id/toggle`, `/:id/vehicles`…) : il est modifié.
  return /\/:[^/]+/.test(routePattern) ? 'update' : 'create'
}

/* ------------------------------------- périmètre plateforme : routes /admin */

/**
 * Ressource du catalogue derrière chaque famille de routes `/api/v1/admin/*`.
 * Une famille ABSENTE (organisations, offres, souscriptions, SMS, e-mails,
 * réglages des notifications, passerelles flespi, statistiques…) reste
 * réservée au super administrateur (joker `*`).
 */
export const ADMIN_ROUTE_RESOURCES: Readonly<Record<string, PermissionResource>> = {
  'vehicles': 'vehicle',
  'vehicle-groups': 'vehicle',
  'drivers': 'vehicle',
  'driver-groups': 'vehicle',
  'driver-assignments': 'vehicle',
  'driver-performance': 'vehicle',
  'driver-score-rules': 'vehicle',
  'geocoding': 'vehicle',
  'devices': 'device',
  'device-groups': 'device',
  'users': 'user',
  'roles': 'user',
  'geofences': 'geofence',
  'sites': 'geofence',
  'rules': 'policy',
  'speed-policies': 'policy',
  'usage-schedules': 'policy',
  'alerts': 'alert',
  'events': 'alert',
  'incidents': 'incident',
  'reports': 'report',
  'commands': 'command',
  'audit-logs': 'audit',
}

/**
 * Permission exigée d'un membre de l'équipe SISBM (rôle personnalisé de
 * l'organisation plateforme) sur une route `/api/v1/admin/*`, ou `null` si
 * la route est réservée au super administrateur.
 */
/** Lecture des organisations, accordée à tout rôle personnalisé de la plateforme. */
export const PLATFORM_ORGANIZATION_READ = 'organization:read'

/** Routes de lecture ouvertes à toute l'équipe SISBM. */
const PLATFORM_COMMON_READS =
  /^\/api\/v1\/admin\/(overview|stats\/activity|organizations(\/stats|\/:[^/]+)?)$/

/** `/admin/organizations/:id/<segment>` → ressource du catalogue. */
const ORGANIZATION_SUB_RESOURCES: Readonly<Record<string, PermissionResource>> = {
  'users': 'user',
  'roles': 'user',
  'audit-logs': 'audit',
  'space': 'vehicle',
}

export function platformPermissionFor(method: string, routePattern: string): string | null {
  const m = method.toUpperCase()
  const lecture = m === 'GET' || m === 'HEAD'

  // Socle commun à toute l'équipe SISBM : accueil du tableau de bord et liste
  // des organisations (sélecteurs, filtres). `organization:read` est accordé
  // implicitement aux rôles personnalisés de la plateforme.
  if (lecture && PLATFORM_COMMON_READS.test(routePattern)) return PLATFORM_ORGANIZATION_READ

  const segments = routePattern.split('/api/v1/admin/')[1]?.split('/') ?? []
  let resource: PermissionResource | undefined = ADMIN_ROUTE_RESOURCES[segments[0] ?? '']
  // Sous-ressources d'une organisation : `/organizations/:id/users`…
  if (segments[0] === 'organizations' && segments[1]?.startsWith(':') && segments[2]) {
    resource = ORGANIZATION_SUB_RESOURCES[segments[2]]
  }
  if (!resource) return null
  let action: PermissionAction = lecture ? 'read' : writeActionOf(m, routePattern)

  // Commandes d'un boîtier (`/devices/:id/commands…`) : ressource « commandes ».
  // Envoyer, synchroniser = créer ; annuler une commande en file = supprimer.
  if (/\/commands(\/|$)/.test(routePattern)) resource = 'command'
  if (resource === 'command' && action === 'update') action = 'create'
  // Rapports : l'aperçu se consulte ; l'export (fichier) relève de « créer ».
  if (resource === 'report' && /\/preview$/.test(routePattern)) action = 'read'
  return `${resource}:${action}`
}

/**
 * Marqueur d'accès plateforme, AJOUTÉ par le lecteur de permissions (jamais
 * stocké dans un rôle) : membre de l'équipe SISBM avec un rôle personnalisé.
 * Il ouvre le périmètre « toutes les organisations », borné ensuite route par
 * route par `platformPermissionFor`.
 */
export const PLATFORM_REACH = 'platform:reach'
