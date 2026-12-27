import type { HttpContext } from '@adonisjs/core/http'
import app from '@adonisjs/core/services/app'
import { ForbiddenError } from '#domain/kernel'
import { covers } from '#domain/identity/role_policy'
import { writeActionOf } from '#domain/identity/permission_catalog'
import type { PermissionReader } from '#application/ports'
import { LucidPermissionReader } from '#infrastructure/persistence/readers/permission_reader'
import type UserModel from '#infrastructure/persistence/models/user_model'

/**
 * Contrôle d'habilitation.
 *
 * Bouncer 4 n'expose plus `ctx.bouncer` ; les habilitations s'évaluent
 * explicitement. Centraliser ici donne deux avantages : un point unique de
 * décision, et une `ForbiddenError` du domaine plutôt qu'une exception de
 * framework — la réponse garde ainsi le format d'erreur unique de l'API.
 *
 * La lecture passe par un port : la présentation ne touche jamais la base.
 */

export type Permission =
  | 'immobilizeVehicles'
  | 'sendSensitiveCommands'
  | 'viewVehicles'
  | 'manageVehicles'
  | 'manageUsers'
  | 'viewDevices'
  | 'manageDevices'
  | 'viewAuditLogs'
  | 'viewOrganizations'
  | 'manageOrganizations'
  | 'viewSchedules'
  | 'manageSchedules'
  | 'viewSubscriptions'
  | 'manageSubscriptions'
  | 'viewGeofences'
  | 'manageGeofences'
  | 'viewRules'
  | 'manageRules'
  | 'viewDistributorClients'
  | 'manageDistributorClients'
  | 'viewReports'
  | 'viewUsers'
  | 'viewCommands'
  | 'exportReports'

/**
 * Matrice des rôles système : migration 046 (super_admin `*` ; end_client sans
 * trackers — ni `device:*` ni commandes sensibles, `command:immobilize` seul ;
 * distributor = mêmes habilitations que end_client + `distributor:*`).
 */
const PERMISSION_MAP: Record<Permission, string> = {
  /** Couper / rétablir un moteur (`/security/*`) : super_admin, client final et distributeur. */
  immobilizeVehicles: 'command:immobilize',
  /**
   * Commandes boîtier sensibles (mot de passe, APN, numéro admin, sortie)
   * et commande flespi brute : une erreur peut rendre le boîtier injoignable.
   * Réservées au super administrateur (le client final n'a pas accès aux
   * trackers, migration 046).
   */
  sendSensitiveCommands: 'command:sensitive',
  viewVehicles: 'vehicle:read',
  manageVehicles: 'vehicle:write',
  manageUsers: 'user:write',
  /** Trackers (boîtiers, canaux flespi) : super_admin seul depuis la migration 046. */
  viewDevices: 'device:read',
  manageDevices: 'device:write',
  /**
   * Journal d'audit : lecture seule, et cloisonnée à l'organisation de
   * l'acteur (seul le joker `*` voit le journal des autres clients).
   * Ajoutée au rôle système `admin` (aujourd'hui `end_client`) par la migration 013.
   */
  viewAuditLogs: 'audit:read',
  // Niveau PLATEFORME : aucun rôle d'organisation ne les porte, seul le
  // joker `*` (super_admin) les couvre. Un client final ne voit ni ne crée
  // d'autres organisations ; un distributeur passe par `/distributor/*`.
  viewOrganizations: 'organization:read',
  manageOrganizations: 'organization:write',
  /** Consulter les calendriers d'utilisation et l'état du moteur : quiconque voit la flotte. */
  viewSchedules: 'vehicle:read',
  /**
   * Créer, modifier et rattacher un calendrier, c'est programmer des coupures
   * moteur AUTOMATIQUES : plus engageant qu'une coupure ponctuelle. Couvert par
   * `policy:*` (end_client) et `*` (super_admin). Aucune migration de rôle.
   */
  manageSchedules: 'policy:write',
  /**
   * Souscriptions de l'organisation : le client final (`end_client`,
   * `subscription:*`) souscrit pour ses flottes ; le distributeur
   * (`subscription:*`) gère la SIENNE (changement d'offre).
   * Tout compte lit son accès par `/subscriptions/access`.
   */
  viewSubscriptions: 'subscription:read',
  manageSubscriptions: 'subscription:write',
  /** Zones géographiques (moteur de règles, migration 032). */
  viewGeofences: 'geofence:read',
  manageGeofences: 'geofence:write',
  /** Politiques de vitesse et règles : `policy:*` (end_client, super_admin). */
  viewRules: 'policy:read',
  manageRules: 'policy:write',
  /**
   * Espace distributeur (`/distributor/*`, migration 040) : ses clients finaux
   * et leurs souscriptions. Rôle système `distributor` (`distributor:*`).
   */
  viewDistributorClients: 'distributor:read',
  manageDistributorClients: 'distributor:write',
  /**
   * Rapports d'événements (export Excel / PDF) : `report:*` (end_client,
   * distributor, migration 046) et `*` (super_admin).
   */
  viewReports: 'report:read',
  /** Consulter les comptes de l'organisation (liste, fiche, rôles disponibles). */
  viewUsers: 'user:read',
  /** Journal des commandes envoyées aux boîtiers. */
  viewCommands: 'command:read',
  /** Exporter un rapport en Excel ou PDF (« créer » un fichier). `report:*` le couvre. */
  exportReports: 'report:create',
}

/** Cache par instance d'utilisateur, donc par requête. */
const cache = new WeakMap<object, string[]>()

export async function authorize(ctx: HttpContext, permission: Permission): Promise<void> {
  const granted = await permissionsOf(ctx)

  // `x:write` se précise selon la route : POST → create, PUT/PATCH (ou POST
  // sur `/:id`) → update, DELETE → delete. Un rôle personnalisé peut ainsi
  // créer sans supprimer ; `x:*` et les rôles système restent inchangés.
  const mapped = PERMISSION_MAP[permission]
  const required = mapped.endsWith(':write')
    ? `${mapped.slice(0, -':write'.length)}:${writeActionOf(ctx.request.method(), ctx.route?.pattern ?? '')}`
    : mapped
  // Même règle de couverture que la non-escalade des rôles : une seule définition.
  if (!covers(granted, required)) {
    throw new ForbiddenError("Vous n'avez pas l'habilitation requise", { required })
  }
}

/**
 * Habilitations de l'utilisateur courant (mises en cache pour la requête).
 *
 * Exposé pour les cas d'usage qui raisonnent sur les habilitations de
 * l'acteur — typiquement la règle de non-escalade à l'attribution d'un rôle.
 */
export async function permissionsOf(ctx: HttpContext): Promise<string[]> {
  const user = ctx.auth.user as UserModel | undefined
  if (!user) throw new ForbiddenError('Authentification requise')
  if (!user.isActive || user.isLocked) {
    throw new ForbiddenError('Compte inactif ou verrouillé')
  }

  let granted = cache.get(user)
  if (!granted) {
    const reader = (await app.container.make(LucidPermissionReader)) as PermissionReader
    granted = await reader.readPermissions(user.roleId, user.organizationId)
    cache.set(user, granted)
  }
  return granted
}
