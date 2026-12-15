/**
 * =========================================================================
 *  TRACE DYNAMIQUE — paramètres en dur
 * =========================================================================
 *
 * Trace verte des dernières secondes de déplacement du véhicule suivi en
 * supervision. Visualisation temps réel UNIQUEMENT : cache Redis temporaire,
 * jamais enregistrée dans `positions`, les trajets ni les rapports.
 */

/** Durée maximale de la trace : 30 secondes. */
export const LIVE_TRAIL_SECONDS = 30

/**
 * Durée de vie du cache d'un véhicule : un véhicule qui n'émet plus voit sa
 * trace disparaître toute seule (rien ne reste dans Redis).
 */
export const LIVE_TRAIL_TTL_SECONDS = 2 * LIVE_TRAIL_SECONDS

/**
 * Avance tolérée de l'horloge du boîtier sur celle du serveur : au-delà, la
 * position n'entre pas dans la trace (elle y resterait indéfiniment).
 */
export const LIVE_TRAIL_MAX_FUTURE_SECONDS = 5
