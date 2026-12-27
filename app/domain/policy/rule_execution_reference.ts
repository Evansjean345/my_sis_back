import type { RuleExecutionEntry } from '#domain/policy/code_legacy/rule/rule_execution_history'

/**
 * Référence lisible d'une exécution de règle (« alerte de conduite »),
 * migration 054 : `AL-2026-0412`.
 *
 * Les exécutions antérieures à la migration n'ont pas de référence en base :
 * les lectures leur en calculent une de repli, stable, à partir de l'année de
 * déclenchement (heure d'Abidjan) et de l'identifiant.
 */
export const RULE_EXECUTION_REFERENCE_SQL = `COALESCE(e.reference, 'AL-' || to_char(e.started_at AT TIME ZONE 'Africa/Abidjan', 'YYYY') || '-' || lpad(e.id::text, 4, '0'))`

/** Ligne de l'historique des règles, avec sa référence. */
export type RuleExecutionEntryWithReference = RuleExecutionEntry & { reference: string }
