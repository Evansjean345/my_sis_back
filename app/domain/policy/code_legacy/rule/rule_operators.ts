/**
 * RÈGLES — opérateurs de comparaison d'une condition :
 *
 *   gt       >   supérieur (greater than ; vitesse de conduite > limite du Contrôle de vitesse)
 *   gte      ≥   supérieur ou égal (ancienne règle vitesse de conduite, reprise en « > » par la migration 044)
 *   lt       <   inférieur (less than)
 *   eq       =   égal (equal ; vitesse de conduite = limite, au km/h près)
 *   neq      ≠   différent (not equal)
 *   in           dans la plage horaire (inside) ; zone : à l'intérieur de
 *                (entrée de zone)
 *   outside      hors de la plage horaire ; zone : à l'extérieur de (sortie
 *                de zone)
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
