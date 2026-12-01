import type { OutboxHandler, OutboxHandlingResult, OutboxMessage } from '#application/ports'
import type { CommandContextReader } from '#application/event/ports'
import type { RecordEvents } from '#application/event/use_cases/record_events'
import { remoteCommandFailedEvent } from '#domain/event/event_policy'

/**
 * =========================================================================
 *  OUTBOX — « Échec d'une commande distante »
 * =========================================================================
 *
 * Écoute `security.command.failed` (émis par `DeviceCommand.markFailed`) et
 * enregistre l'événement technique : alerte et incident automatiques.
 * Idempotent : un même échec rejoué n'enregistre rien de plus (clé
 * `remote_command_failed:<commande>`).
 */
export class CommandFailureEvents implements OutboxHandler {
  readonly name = 'CommandFailureEvents'
  readonly topics = ['security.command.failed'] as const

  constructor(
    private readonly commands: CommandContextReader,
    private readonly recorder: RecordEvents
  ) {}

  async handle(message: OutboxMessage): Promise<OutboxHandlingResult> {
    const p = message.payload as Record<string, unknown>
    const commandId = String(p.aggregateId ?? message.aggregateId ?? '')
    const contexte = commandId ? await this.commands.find(commandId) : null
    if (!contexte) return { status: 'done' }

    await this.recorder.execute({
      events: [
        remoteCommandFailedEvent({
          commandId,
          organizationId: contexte.organizationId,
          deviceId: contexte.deviceId,
          vehicleId: contexte.vehicleId,
          commandType: contexte.commandType,
          errorMessage: typeof p.errorMessage === 'string' ? p.errorMessage : null,
          at: typeof p.occurredAt === 'string' ? new Date(p.occurredAt) : new Date(),
        }),
      ],
    })
    return { status: 'done' }
  }
}
