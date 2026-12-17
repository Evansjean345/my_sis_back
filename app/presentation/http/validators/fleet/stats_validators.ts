import vine from '@vinejs/vine'

/**
 * =========================================================================
 *  SCHÉMAS DES INDICATEURS CLIENT (tableau de bord d'une organisation)
 * =========================================================================
 *
 * Mêmes filtres que leurs équivalents `/admin/*`, SANS `organizationId` :
 * côté client, l'organisation est TOUJOURS celle de l'acteur. Accepter le
 * paramètre pour l'ignorer ensuite laisserait croire qu'il filtre.
 */

const VEHICLE_STATUS = ['draft', 'active', 'maintenance', 'inactive', 'archived'] as const
/** GET /stats/activity — fenêtre des courbes (90 jours max : `positions` est partitionnée). */
export const activityWindowValidator = vine.compile(
  vine.object({
    days: vine.number().min(7).max(90).optional(),
  })
)

/**
 * GET /fleet/live — la flotte sur la carte, en UNE requête.
 *
 * `status` absent = tous les véhicules non archivés. `vehicleGroupId`
 * restreint à un groupe de l'organisation (un groupe d'un autre client
 * donne une carte vide, pas une fuite : le filtre croise l'organisation).
 */
export const liveFleetValidator = vine.compile(
  vine.object({
    status: vine.enum(VEHICLE_STATUS).optional(),
    vehicleGroupId: vine.string().uuid().optional(),
  })
)
