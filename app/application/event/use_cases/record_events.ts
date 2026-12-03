import type { Clock } from '#application/ports'
import type { EventStore } from '#application/event/ports'
import { AUTO_RESOLUTION_NOTE } from '#domain/event/code_legacy/event/event_alert_statuses'
import type {
  DetectedEvent,
  EventOutcome,
  EventRecovery,
} from '#domain/event/code_legacy/event/event_types'
import { eventDefinition, planEvent } from '#domain/event/event_policy'

export interface RecordEventsInput {
  events: readonly DetectedEvent[]
  recoveries?: readonly EventRecovery[]
}

export interface RecordEventsOutput {
  recorded: number
  duplicates: number
  alertsCreated: number
  alertsUpdated: number
  incidentsCreated: number
  incidentsUpdated: number
  alertsResolved: number
  outcomes: EventOutcome[]
}

/**
 * =========================================================================
 *  CAS D'USAGE — Enregistrer des événements (chaîne événement → alerte → incident)
 * =========================================================================
 *
 * Point d'entrée UNIQUE de toutes les sources (trames du boîtier, plages
 * horaires, commandes, audit, connexion, surveillances) :
 *
 *   ① l'événement est enregistré (`events`), une seule fois par `dedupKey` ;
 *   ② coché « Alerte » → alerte créée, ou alerte ouverte complétée ;
 *   ③ coché « Gestion incident » → incident ouvert, ou incident ouvert
 *     complété (alerte rattachée, ligne de suivi) ;
 *   ④ les retours à la normale résolvent les alertes ouvertes concernées.
 *
 * Aucune validation d'opérateur : tout est automatique. Les décisions sont
 * dans le domaine (`planEvent`) ; ce cas d'usage orchestre.
 */
/*
cas d'usage d'enregistrement des évènements
*/
export class RecordEvents {
  constructor(
    private readonly store: EventStore,
    private readonly clock: Clock
  ) {}

  async execute(input: RecordEventsInput): Promise<RecordEventsOutput> {
    const out: RecordEventsOutput = {
      recorded: 0,
      duplicates: 0,
      alertsCreated: 0,
      alertsUpdated: 0,
      incidentsCreated: 0,
      incidentsUpdated: 0,
      alertsResolved: 0,
      outcomes: [],
    }

    for (const event of input.events) {
      const plan = planEvent(event)
      const outcome = await this.store.persist(plan)
      out.outcomes.push(outcome)
      if (outcome.eventId === null) {
        out.duplicates += 1
        continue
      }
      out.recorded += 1
      if (outcome.alertId) outcome.alertCreated ? out.alertsCreated++ : out.alertsUpdated++
      if (outcome.incidentId)
        outcome.incidentCreated ? out.incidentsCreated++ : out.incidentsUpdated++
    }

    // Seuls les événements qui « se résolvent seuls » sont concernés.
    const recoveries = (input.recoveries ?? []).filter((r) => eventDefinition(r.code).autoResolves)
    if (recoveries.length > 0) {
      out.alertsResolved = await this.store.resolveAlerts(
        recoveries,
        AUTO_RESOLUTION_NOTE,
        this.clock.now()
      )
    }
    return out
  }
}
