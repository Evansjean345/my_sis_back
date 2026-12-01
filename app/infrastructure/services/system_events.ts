import logger from '@adonisjs/core/services/logger'
import { RecordEvents } from '#application/event/use_cases/record_events'
import type { EventCode } from '#domain/event/code_legacy/event/event_codes'
import { systemEvent, systemEventOfAuditAction } from '#domain/event/event_policy'
import { LucidEventStore } from '#infrastructure/persistence/repositories/event_repository'
import { SystemClock } from '#infrastructure/services/clock'

/**
 * =========================================================================
 *  ÉVÉNEMENTS SYSTÈME — point d'entrée des actions de la plateforme
 * =========================================================================
 *
 * Deux portes :
 *   - `recordAuditedAction` : appelée par `LucidAuditLogger` après chaque
 *     trace d'audit ; l'action devient un événement système si elle figure
 *     dans `SYSTEM_EVENT_ACTIONS` (création de compte, paramètres, commandes,
 *     incidents…) ;
 *   - `recordSystemEvent` : appelée directement pour ce que l'audit ne trace
 *     pas (connexion, échec de connexion, déconnexion, droits, suppression).
 *
 * Au mieux : une erreur est journalisée, jamais propagée — l'action de
 * l'utilisateur a eu lieu, l'événement ne doit pas la faire échouer.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

let recorder: RecordEvents | null = null
const enregistreur = () => (recorder ??= new RecordEvents(new LucidEventStore(), new SystemClock()))

export async function recordSystemEvent(input: {
  code: EventCode
  organizationId: string | null | undefined
  actorId: string | null
  detail?: string | null
  resourceType?: string | null
  resourceId?: string | null
  vehicleId?: string | null
  payload?: Record<string, unknown>
  at?: Date
}): Promise<void> {
  if (!input.organizationId || !UUID.test(input.organizationId)) return
  try {
    await enregistreur().execute({
      events: [
        systemEvent({
          code: input.code,
          organizationId: input.organizationId,
          actorId: input.actorId && UUID.test(input.actorId) ? input.actorId : null,
          at: input.at ?? new Date(),
          detail: input.detail ?? null,
          resourceType: input.resourceType ?? null,
          resourceId: input.resourceId ?? null,
          vehicleId: input.vehicleId && UUID.test(input.vehicleId) ? input.vehicleId : null,
          payload: input.payload,
        }),
      ],
    })
  } catch (err) {
    logger.warn({ err, code: input.code }, 'Événement système non enregistré')
  }
}

export async function recordAuditedAction(entry: {
  context: { actorId: string | null; organizationId: string; requestId?: string }
  action: string
  resourceType: string
  resourceId?: string
}): Promise<void> {
  const code = systemEventOfAuditAction(entry.action)
  if (!code) return
  await recordSystemEvent({
    code,
    organizationId: entry.context.organizationId,
    actorId: entry.context.actorId,
    detail: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId ?? null,
    vehicleId: entry.resourceType === 'vehicle' ? (entry.resourceId ?? null) : null,
    payload: { action: entry.action, requestId: entry.context.requestId ?? null },
  })
}
