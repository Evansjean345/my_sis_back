import type { Clock } from '#application/ports'
import type {
  NotificationJournal,
  PushGateway,
  PushTokenRepository,
} from '#application/notification/ports'
import type { PushMessage } from '#domain/notification/code_legacy/alert/alert_channels'
import { isExpoPushToken } from '#domain/notification/alert_channel_policy'

export interface PushRequest {
  organizationId: string
  recipientUserId: string | null
  /** Jeton Expo de l'appareil. */
  to: string
  message: PushMessage
  dedupKey: string | null
  payload?: Record<string, unknown>
  alertId?: string | null
}

export type PushOutcome =
  | { status: 'sent'; notificationId: string; providerMessageId: string }
  | { status: 'duplicate' }
  | {
      status: 'failed'
      notificationId: string | null
      errorCode: string
      errorMessage: string
      retryable: boolean
    }

export type PushWarning = (message: string, meta: Record<string, unknown>) => void

/**
 * =========================================================================
 *  SERVICE APPLICATIF — Envoyer une notification push (Expo)
 * =========================================================================
 *
 * Pendant de `SmsSender` / `EmailSender` pour le canal `push` : même journal
 * (`notifications`, `channel = 'push'`), même idempotence (`dedup_key`).
 *
 *   ① ligne `notifications` (queued) ;
 *   ② appel Expo, HORS transaction ;
 *   ③ `sent` + identifiant du ticket Expo, ou `failed` + motif. Un jeton que
 *      Expo ne connaît plus (`DeviceNotRegistered`) est oublié.
 */
export class PushSender {
  constructor(
    private readonly gateway: PushGateway,
    private readonly journal: NotificationJournal,
    private readonly tokens: PushTokenRepository,
    private readonly clock: Clock,
    private readonly warn: PushWarning = () => {}
  ) {}

  get provider(): string {
    return this.gateway.provider
  }

  async send(req: PushRequest): Promise<PushOutcome> {
    if (!isExpoPushToken(req.to)) {
      return {
        status: 'failed',
        notificationId: null,
        errorCode: 'E_PUSH_INVALID_TOKEN',
        errorMessage: 'Jeton Expo invalide',
        retryable: false,
      }
    }

    // ---- ① réservation
    const reservation = await this.journal.reserve({
      channel: 'push',
      subject: req.message.title,
      organizationId: req.organizationId,
      recipientUserId: req.recipientUserId,
      recipientAddress: req.to,
      templateCode: req.message.templateCode,
      body: req.message.body,
      segments: 1,
      provider: this.gateway.provider,
      dedupKey: req.dedupKey,
      payload: { ...req.payload, data: req.message.data },
      alertId: req.alertId ?? null,
    })
    if (!reservation) return { status: 'duplicate' }

    // ---- ② prestataire
    let result: Awaited<ReturnType<PushGateway['send']>>
    try {
      result = await this.gateway.send({
        to: req.to,
        title: req.message.title,
        body: req.message.body,
        data: req.message.data,
      })
    } catch (err) {
      result = {
        ok: false,
        errorCode: 'E_PUSH_GATEWAY_EXCEPTION',
        errorMessage: (err as Error).message,
        retryable: false,
      }
    }

    // ---- ③ issue
    const now = this.clock.now()
    if (result.ok) {
      await this.journal.markSent(reservation.notificationId, {
        providerMessageId: result.providerMessageId,
        segments: 1,
        at: now,
      })
      return {
        status: 'sent',
        notificationId: reservation.notificationId,
        providerMessageId: result.providerMessageId,
      }
    }

    await this.journal.markFailed(reservation.notificationId, {
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      at: now,
    })
    if (result.deviceNotRegistered) await this.tokens.forget(req.to)
    this.warn('[push] envoi refusé par la passerelle', {
      provider: this.gateway.provider,
      templateCode: req.message.templateCode,
      errorCode: result.errorCode,
    })
    return {
      status: 'failed',
      notificationId: reservation.notificationId,
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      retryable: result.retryable,
    }
  }
}
