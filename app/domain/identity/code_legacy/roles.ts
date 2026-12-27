/**
 * =========================================================================
 *  RÔLES ET TYPES D'ORGANISATION — constantes du contexte Identité
 * =========================================================================
 *
 * Trois rôles système (migration 040) :
 *
 *   super_admin  SISBM — contrôle total (joker `*`) ;
 *   end_client   client final (remplace `admin`) ;
 *   distributor  distributeur (remplace `operator`) : souscrit une offre et
 *                crée les souscriptions de SES clients finaux.
 *
 * Trois types d'organisation, un rôle propriétaire par type.
 */

/*
Joker du superAdmin : réservé à l'exploitant de la plateforme
*/
/*
permission joker : le superAdmin peut tout faire sur toutes 
les organisations et tous les comptes
*/
export const PLATFORM_WILDCARD = '*'

/*
codes des rôles système (roles.code, organization_id IS NULL)
*/
/*
roles du système : superAdmin , distributeur et client_final
*/
export const SYSTEM_ROLE_CODES = {
  superAdmin: 'super_admin',
  endClient: 'end_client',
  distributor: 'distributor',
} as const
export type SystemRoleCode = (typeof SYSTEM_ROLE_CODES)[keyof typeof SYSTEM_ROLE_CODES]

/*
anciens codes supprimés par la migration 040 → code qui les remplace
*/
export const RETIRED_ROLE_CODES = {
  admin: SYSTEM_ROLE_CODES.endClient,
  operator: SYSTEM_ROLE_CODES.distributor,
} as const

/*
types d'organisation (organizations.kind, CHECK de la migration 040)
*/
/*
types d'organisations : pltaform (distributeur) et client_final
*/
export const ORGANIZATION_KINDS = ['platform', 'distributor', 'end_client'] as const
export type OrganizationKind = (typeof ORGANIZATION_KINDS)[number]

/*
types qu'une API peut créer : l'organisation plateforme existe déjà
*/
/*
type d'organisation que l'API peut créer : distributeur et client_final
*/
export const CREATABLE_ORGANIZATION_KINDS = ['distributor', 'end_client'] as const
export type CreatableOrganizationKind = (typeof CREATABLE_ORGANIZATION_KINDS)[number]

/*
rôle attribué au premier compte d'une organisation, selon son type
*/
/*
roles attribués au premier compte d'une organisation 
*/
export const ORGANIZATION_OWNER_ROLES: Record<OrganizationKind, SystemRoleCode> = {
  platform: SYSTEM_ROLE_CODES.superAdmin,
  distributor: SYSTEM_ROLE_CODES.distributor,
  end_client: SYSTEM_ROLE_CODES.endClient,
}

/*
Joker de l'admin → rôle propriétaire d'un client final (type par défaut)
*/
export const ORGANIZATION_OWNER_ROLE = SYSTEM_ROLE_CODES.endClient

/*
rôles système utilisables dans chaque type d'organisation
(les rôles PROPRES à une organisation restent toujours utilisables chez elle)
*/
export const SYSTEM_ROLES_BY_KIND: Record<OrganizationKind, readonly SystemRoleCode[]> = {
  platform: [SYSTEM_ROLE_CODES.superAdmin],
  distributor: [SYSTEM_ROLE_CODES.distributor],
  end_client: [SYSTEM_ROLE_CODES.endClient],
}

/*
rôles qu'un distributeur peut attribuer dans les organisations de ses clients
*/
export const DISTRIBUTOR_PROVISIONABLE_ROLES: readonly SystemRoleCode[] = [
  SYSTEM_ROLE_CODES.endClient,
]

/*
populations de comptes du tableau de bord (GET /admin/users?population=)
platform     : comptes SISBM (organisation plateforme)
end_clients  : comptes des clients finaux
distributors : comptes des distributeurs
*/
export const USER_POPULATIONS = ['platform', 'end_clients', 'distributors'] as const
export type UserPopulation = (typeof USER_POPULATIONS)[number]

/*
type d'organisation de chaque population
*/
export const POPULATION_ORGANIZATION_KIND: Record<UserPopulation, OrganizationKind> = {
  platform: 'platform',
  end_clients: 'end_client',
  distributors: 'distributor',
}

/*
tris possibles de la liste des comptes → colonne SQL
*/
export const USER_SORT_COLUMNS = {
  fullName: 'full_name',
  email: 'email',
  createdAt: 'created_at',
  lastLoginAt: 'last_login_at',
  status: 'status',
} as const
export type UserSortField = keyof typeof USER_SORT_COLUMNS
export const USER_SORT_FIELDS = Object.keys(USER_SORT_COLUMNS) as UserSortField[]
