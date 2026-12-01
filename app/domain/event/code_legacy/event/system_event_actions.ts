import type { EventCode } from '#domain/event/code_legacy/event/event_codes'

/**
 * ÉVÉNEMENTS SYSTÈME — correspondance avec le journal d'audit.
 *
 * Chaque action tracée dans `audit_logs` (par `LucidAuditLogger`) dont le motif
 * figure ici produit l'événement système correspondant. `*` remplace un
 * segment quelconque de l'action (`rules.*.updated` vaut pour
 * `rules.rule.updated`, `rules.site.updated`…).
 *
 * La connexion, l'échec de connexion, la déconnexion, la modification des
 * droits et la suppression d'un compte ne sont pas tracés dans l'audit : ils
 * sont émis directement par les contrôleurs concernés.
 */
/*
correspondance action d'audit → évènement système
*/
export const SYSTEM_EVENT_ACTIONS: ReadonlyArray<readonly [pattern: string, event: EventCode]> = [
  // création d'un compte (utilisateur ou client)
  ['identity.user.created', 'account_created'],
  ['identity.organization.created', 'account_created'],
  // modification des paramètres : moteur de règles (zones, sites, vitesse, règles) et calendriers
  ['rules.*.created', 'settings_modified'],
  ['rules.*.updated', 'settings_modified'],
  ['rules.*.activated', 'settings_modified'],
  ['rules.*.deactivated', 'settings_modified'],
  ['scheduling.usage_schedule.*', 'settings_modified'],
  // exécution ou demande d'une commande distante
  ['security.immobilization.requested', 'remote_command_requested'],
  ['security.engine_restore.requested', 'remote_command_requested'],
  // incidents
  ['incident.opened', 'incident_declared'],
  ['incident.in_progress', 'incident_qualified'],
  ['incident.resolved', 'incident_closed'],
  ['incident.closed', 'incident_closed'],
  // fonctions à venir : l'action est réservée, l'événement suivra
  ['report.created', 'report_created'],
  ['billing.invoice.generated', 'invoice_generated'],
  ['billing.subscription.expired', 'subscription_expired'],
]
