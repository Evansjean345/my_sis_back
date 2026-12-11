/**
 * RÈGLES — opérateurs de comparaison d'une condition :
 *
 *   gt       >   supérieur (greater than ; vitesse de conduite > limite du Contrôle de vitesse)
 *   gte      ≥   supérieur ou égal (ancienne règle vitesse de conduite, reprise en « > » par la migration 044)
 *   lt       <   inférieur (less than)
 *   eq       =   égal (equal ; vitesse de conduite = limite, au km/h près)
 *   neq      ≠   différent (not equal)
 *   in           à l'intérieur : dans la plage horaire ; entrée de zone (le véhicule
 *                entre dans la zone, il est à l'intérieur — migration 048)
 *   outside      à l'extérieur : hors de la plage horaire ; sortie de zone (le
 *                véhicule sort de la zone, il est à l'extérieur — migration 048)
 *
 * Opérateurs permis pour chaque champ : `RULE_OPERATORS_BY_FIELD` (rule_fields).
 */
/** Comparaisons qui ont un sens pour chaque champ. */
/*
opérateur de comparaison pour une règle
gt > great than
lt < less than
eq = egal 
neq != not equal 
in (inside)
outside (outside)
*/
/*
opérateur de règles SISBM
*/
export const RULE_OPERATORS = ['gt', 'gte', 'lt', 'eq', 'neq', 'in', 'outside'] as const
export type RuleOperator = (typeof RULE_OPERATORS)[number]
