import type { Clock } from '#application/ports'

/**
 * Le temps est une dépendance, pas un fait global.
 *
 * Sans ce port, aucune règle temporelle — expiration d'une commande, fenêtre
 * horaire, cooldown d'une politique — ne serait testable sans attendre.
 */
export class SystemClock implements Clock {
  now(): Date {
    return new Date()
  }
}
