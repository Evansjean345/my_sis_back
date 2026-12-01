import type { Clock } from '#application/ports'
import type { TrackerEventStateStore, WatchdogReader } from '#application/event/ports'
import type { RecordEvents } from '#application/event/use_cases/record_events'
import type { EventThresholds } from '#domain/event/code_legacy/event/event_thresholds'
import type { DetectedEvent } from '#domain/event/code_legacy/event/event_types'
import { subscriptionExpiredEvent } from '#domain/event/event_policy'
import { detectOfflineTracker } from '#domain/event/tracker_event_policy'

export interface WatchdogReport {
  offlineTrackers: number
  expiredSubscriptions: number
  recorded: number
  alertsCreated: number
  incidentsCreated: number
}

/**
 * =========================================================================
 *  CAS D'USAGE — Surveillances périodiques (`node ace sisbm:events:scan`)
 * =========================================================================
 *
 * Ce qu'aucune trame ne peut signaler :
 *   - tracker hors ligne : aucune communication depuis la durée définie
 *     (`trackerOfflineMinutes`) — un seul événement par silence, la prochaine
 *     trame le résout ;
 *   - abonnement expiré : abonnement actif dont la date de fin est passée —
 *     un seul événement par échéance.
 */
export class ScanEventWatchdogs {
  constructor(
    private readonly reader: WatchdogReader,
    private readonly states: TrackerEventStateStore,
    private readonly recorder: RecordEvents,
    private readonly clock: Clock,
    private readonly thresholds: EventThresholds
  ) {}

  async execute(): Promise<WatchdogReport> {
    const now = this.clock.now()
    const report: WatchdogReport = {
      offlineTrackers: 0,
      expiredSubscriptions: 0,
      recorded: 0,
      alertsCreated: 0,
      incidentsCreated: 0,
    }

    // ---- Trackers silencieux.
    const limite = new Date(now.getTime() - this.thresholds.trackerOfflineMinutes * 60_000)
    for (const tracker of await this.reader.silentTrackers(limite)) {
      const previous = await this.states.load(tracker.deviceId)
      const { event, state } = detectOfflineTracker(
        tracker,
        previous,
        tracker.lastSeenAt,
        now,
        this.thresholds
      )
      if (!event) continue
      await this.enregistrer([event], report)
      await this.states.save(tracker, state)
      report.offlineTrackers += 1
    }

    // ---- Abonnements échus.
    const today = now.toISOString().slice(0, 10)
    const echus = await this.reader.expiredSubscriptions(today)
    if (echus.length > 0) {
      await this.enregistrer(
        echus.map((s) =>
          subscriptionExpiredEvent({
            subscriptionId: s.id,
            reference: s.reference,
            organizationId: s.organizationId,
            endDate: s.endDate,
            at: now,
          })
        ),
        report
      )
      report.expiredSubscriptions = echus.length
    }
    return report
  }

  private async enregistrer(events: DetectedEvent[], report: WatchdogReport) {
    const out = await this.recorder.execute({ events })
    report.recorded += out.recorded
    report.alertsCreated += out.alertsCreated
    report.incidentsCreated += out.incidentsCreated
  }
}
