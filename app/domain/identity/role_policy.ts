/**
 * =========================================================================
 *  POLITIQUE D'ATTRIBUTION DES RÔLES — règles pures, sans I/O
 * =========================================================================
 *
 * Le RBAC est plat : `roles.permissions text[]`, format `ressource:action`,
 * jokers `ressource:*` et `*` (cf. docs/03 §6).
 *
 * Deux règles, et seulement deux :
 *
 *  ① CLOISONNEMENT — un rôle attribuable est soit un rôle système (global),
 *    soit un rôle propre à l'organisation CIBLE. Jamais celui d'un autre client.
 *
 *  ② NON-ESCALADE — on ne peut accorder que ce que l'on détient. Toute
 *    habilitation du rôle attribué doit être couverte par celles de l'acteur.
 *    Conséquence : seul un détenteur de `*` peut créer un `super_admin`.
 *
 *  ③ JOKER PLATEFORME — le joker `*` (super_admin) n'existe que dans
 *    l'organisation plateforme (SISBM) : aucun rôle qui le porte n'est
 *    attribuable ailleurs, et il est ignoré s'il y apparaît quand même.
 *
 * Aucune dépendance : ces règles se testent en quelques microsecondes.
 */
import {
  DISTRIBUTOR_PROVISIONABLE_ROLES,
  ORGANIZATION_OWNER_ROLES,
  PLATFORM_WILDCARD,
  SYSTEM_ROLES_BY_KIND,
  type OrganizationKind,
  type SystemRoleCode,
} from '#domain/identity/code_legacy/roles'
import {
  expandPermissions,
  PLATFORM_ORGANIZATION_READ,
  PLATFORM_REACH,
} from '#domain/identity/permission_catalog'

//1 - interface ou contrat

/*
NB : mettre les jokers dans un dossier code_legacy
PLATFORM WILDCAR et ORGANIZATION_OWNER_ROLE
*/

/*
Politique d'attribution des roles  NB : retenir les fichiers ou les jokers et les wildcards se retrouvent
*/
export interface AssignableRole {
  readonly id: string
  readonly code: string
  readonly organizationId: string | null
  readonly permissions: readonly string[]
}

//2 - permissions
/** Joker absolu : réservé à l'exploitant de la plateforme. */
/*
Joker du superAdmin
*/
/** Code du rôle attribué au premier compte d'une organisation nouvellement créée. */
/*
Joker de l'admin
*/
// Constantes déplacées dans code_legacy/roles.ts (rôle propriétaire : `end_client`
// depuis la migration 040) ; ré-exportées ici pour les imports existants.
export { ORGANIZATION_OWNER_ROLE, PLATFORM_WILDCARD } from '#domain/identity/code_legacy/roles'

/**
 * Vrai si `granted` couvre l'habilitation `required`.
 *
 *   covers(['*'], 'vehicle:read')          → true
 *   covers(['vehicle:*'], 'vehicle:read')  → true
 *   covers(['vehicle:*'], 'vehicle:*')     → true
 *   covers(['vehicle:read'], 'vehicle:*')  → false  (le joker vaut plus que l'action)
 *   covers(['vehicle:*'], '*')             → false
 */
//3 - Gestions des permissions
/*
Fonction de gestion des permissions
action et gestion read create - update - delete
*/
export function covers(granted: readonly string[], required: string): boolean {
  if (granted.includes(PLATFORM_WILDCARD)) return true
  if (required === PLATFORM_WILDCARD) return false
  if (granted.includes(required)) return true

  const [resource, action] = required.split(':')
  if (granted.includes(`${resource}:*`)) return true

  // Implications du catalogue (permission_catalog) : `x:write` ⇒ create /
  // update / delete, `command:create` ⇒ `command:immobilize` ⇒ `command:read`.
  const etendues = expandPermissions(granted)
  if (etendues.has(required)) return true
  // Exigence historique `x:write` : couverte par les trois actions d'écriture.
  return (
    action === 'write' &&
    ['create', 'update', 'delete'].every((a) => etendues.has(`${resource}:${a}`))
  )
}

/** Habilitations du rôle que l'acteur ne détient pas. Vide = attribution permise. */
//4 - permissions manquantes
export function missingPermissions(
  actorPermissions: readonly string[],
  role: AssignableRole
): string[] {
  return role.permissions.filter((p) => !covers(actorPermissions, p))
}

//5 - porté ou étendue du rôle dans l'organisation
/** Règle ① — le rôle est-il utilisable dans l'organisation cible ? */
/*
Fonction de gestion de restriction au niveau d'une organization
*/
export function isRoleInScope(role: AssignableRole, targetOrganizationId: string): boolean {
  return role.organizationId === null || role.organizationId === targetOrganizationId
}

//6 - L'acteur ou l'utilisateur opère t'il au niveau de la plateforme
/** L'acteur opère-t-il au niveau plateforme (toutes organisations) ? */
/*
Fonction de gestion au niveau de toute la platforme
*/
export function isPlatformOperator(actorPermissions: readonly string[]): boolean {
  return actorPermissions.includes(PLATFORM_WILDCARD) || actorPermissions.includes(PLATFORM_REACH)
}

/**
 * Super administrateur : détient le joker `*`. Les routes plateforme qui ne
 * correspondent à aucune ressource du catalogue (organisations, offres,
 * souscriptions, réglages…) lui sont réservées.
 */
export function isSuperAdmin(actorPermissions: readonly string[]): boolean {
  return actorPermissions.includes(PLATFORM_WILDCARD)
}

/**
 * Permissions EFFECTIVES d'un compte, à partir de celles de son rôle et de son
 * organisation (règle ③) :
 *
 *   - le joker `*` est ignoré hors de l'organisation plateforme (une donnée
 *     ancienne ou modifiée à la main ne donne pas les pleins pouvoirs) ;
 *   - un rôle PERSONNALISÉ de l'organisation plateforme reçoit le marqueur
 *     `PLATFORM_REACH` et la lecture des organisations : l'équipe SISBM voit
 *     toutes les organisations, bornée ressource par ressource par ses
 *     permissions.
 */
export function effectivePermissions(
  rolePermissions: readonly string[],
  account: { organizationKind: OrganizationKind | null; roleIsCustom: boolean }
): string[] {
  const plateforme = account.organizationKind === 'platform'
  const permissions = rolePermissions.filter(
    (p) => p !== PLATFORM_REACH && (plateforme || p !== PLATFORM_WILDCARD)
  )
  if (plateforme && account.roleIsCustom && !permissions.includes(PLATFORM_WILDCARD)) {
    permissions.push(PLATFORM_REACH)
    if (!permissions.includes(PLATFORM_ORGANIZATION_READ))
      permissions.push(PLATFORM_ORGANIZATION_READ)
  }
  return permissions
}

//7 - Rôle propriétaire selon le type d'organisation
/** Rôle système du premier compte d'une organisation de ce type. */
export function ownerRoleOf(kind: OrganizationKind): SystemRoleCode {
  return ORGANIZATION_OWNER_ROLES[kind]
}

//8 - Rôle compatible avec le type d'organisation
/**
 * Un rôle SYSTÈME n'a de sens que dans son type d'organisation : pas de
 * distributeur chez un client final, pas de super_admin hors plateforme.
 * Un rôle propre à l'organisation reste toujours utilisable chez elle
 * (le cloisonnement ① s'en charge).
 */
export function isRoleAllowedForKind(role: AssignableRole, kind: OrganizationKind): boolean {
  // Règle ③ : le joker `*` (super_admin) n'est attribuable que chez SISBM.
  if (kind !== 'platform' && role.permissions.includes(PLATFORM_WILDCARD)) return false
  if (role.organizationId !== null) return true
  return (SYSTEM_ROLES_BY_KIND[kind] as readonly string[]).includes(role.code)
}

//9 - Ce qu'un distributeur peut attribuer chez ses clients
/**
 * Un distributeur ne détient pas les habilitations d'un client final : la
 * non-escalade lui interdirait d'en créer le premier compte. Exception
 * BORNÉE : chez un client qu'il distribue, il peut attribuer les rôles de
 * `DISTRIBUTOR_PROVISIONABLE_ROLES`, et rien d'autre.
 */
export function canDistributorProvision(role: AssignableRole): boolean {
  // Jamais le joker plateforme, quelle que soit la liste (règle ③).
  if (role.permissions.includes(PLATFORM_WILDCARD)) return false
  return (
    role.organizationId === null &&
    (DISTRIBUTOR_PROVISIONABLE_ROLES as readonly string[]).includes(role.code)
  )
}

//10 - Rattachement à un distributeur
/** Seul un client final peut dépendre d'un distributeur, et pas de lui-même. */
export function canHaveDistributor(kind: OrganizationKind): boolean {
  return kind === 'end_client'
}
