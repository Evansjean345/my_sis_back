/**
 * RÈGLES — actions déclenchées quand une règle est vérifiée :
 *   alert     créer une alerte (valeur = gravité)
 *   notify    notifier (canaux : push + SMS / e-mail)
 *   incident  ouvrir un incident (valeur = file de traitement)
 *   command   commande boîtier, ex. coupure moteur (valeur = commande)
 */
/*
Types d'actions d'un moteur de règles
alert - notify - incident - command
le système doit alerter ?
notifier ? 
définir comme une incident !
ou lancer une commande .
*/
export const RULE_ACTION_TYPES = ['alert', 'notify', 'incident', 'command'] as const
export type RuleActionType = (typeof RULE_ACTION_TYPES)[number]

/** Actions dont le paramètre (`value`) est facultatif. */
/*
actions dont le paramètre valeur est falcutif
*/
export const ACTIONS_WITHOUT_VALUE: readonly RuleActionType[] = ['alert', 'notify']

/**
 * Actions qu'une des 7 règles peut créer : envoyer une notification (via les
 * canaux sélectionnés) ou couper le moteur. `alert` et `incident` restent au
 * référentiel pour les règles existantes, mais ne se configurent plus.
 */
/*
actions qu'une des 7 règles peut effectuer dans le système SISBM_CORE
soit notifier ou envoyer une commande
ajouter un incident après
*/
export const RULE_ENGINE_ACTION_TYPES = [
  'notify',
  'command',
] as const satisfies readonly RuleActionType[]
export type RuleEngineActionType = (typeof RULE_ENGINE_ACTION_TYPES)[number]

/** Commande boîtier d'une action `command` : coupure moteur (`device_commands.command_type`). */
/*
action le but de lancer une commande pour couper le moteur dans les 7 règles
*/
export const ENGINE_CUT_COMMAND = 'engine_cut'
