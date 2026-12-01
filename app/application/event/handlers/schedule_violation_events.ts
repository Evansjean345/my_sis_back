import type { ScheduleViolationSink } from '#application/scheduling/ports'
import type { RecordEvents } from '#application/event/use_cases/record_events'
import { scheduleViolationEvent } from '#domain/event/event_policy'

/**
 * « Conduite hors horaires autorisés » : branché sur le moteur des plages
 * horaires (`sisbm:schedules:enforce`). Une occurrence par minute au plus ;
 * l'alerte ouverte du véhicule les regroupe. Au mieux : ne lève jamais.
 */
export class ScheduleViolationEvents implements ScheduleViolationSink {
  constructor(
    private readonly recorder: RecordEvents,
    private readonly onError: (err: unknown, vehicleId: string) => void = () => {}
  ) {}

  async onViolation(input: Parameters<ScheduleViolationSink['onViolation']>[0]): Promise<void> {
    try {
      await this.recorder.execute({ events: [scheduleViolationEvent(input)] })
    } catch (err) {
      this.onError(err, input.vehicleId)
    }
  }
}
