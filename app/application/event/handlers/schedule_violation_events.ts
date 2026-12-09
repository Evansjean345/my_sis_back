import type { ScheduleViolationSink } from '#application/scheduling/ports'
import type { RuleEngineSink } from '#application/event/ports'
import type { RecordEvents } from '#application/event/use_cases/record_events'
import { scheduleViolationEvent } from '#domain/event/event_policy'

/**
 * « Conduite hors horaires autorisés » : branché sur le moteur des plages
 * horaires (`sisbm:schedules:enforce`). Une occurrence par minute au plus ;
 * l'alerte ouverte du véhicule les regroupe. Au mieux : ne lève jamais.
 * Les règles « circulation hors horaire » du client sont ensuite appliquées
 * (moteur de règles, migration 042).
 */
export class ScheduleViolationEvents implements ScheduleViolationSink {
  constructor(
    private readonly recorder: RecordEvents,
    private readonly onError: (err: unknown, vehicleId: string) => void = () => {},
    private readonly rules?: RuleEngineSink
  ) {}

  async onViolation(input: Parameters<ScheduleViolationSink['onViolation']>[0]): Promise<void> {
    try {
      const event = scheduleViolationEvent(input)
      const out = await this.recorder.execute({ events: [event] })
      const eventId = out.outcomes[0]?.eventId
      if (this.rules && eventId) {
        await this.rules.onEvents({ events: [{ event, eventId }], source: 'schedule' })
      }
    } catch (err) {
      this.onError(err, input.vehicleId)
    }
  }
}
