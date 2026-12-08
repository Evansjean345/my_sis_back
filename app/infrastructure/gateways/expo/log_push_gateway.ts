import { randomUUID } from 'node:crypto'
import logger from '@adonisjs/core/services/logger'
import type { OutgoingPush, PushGateway, PushGatewayResult } from '#application/notification/ports'

/**
 * Passerelle push de DÉVELOPPEMENT (`PUSH_PROVIDER=log`) : la notification
 * est écrite dans la console, rien n'est envoyé. Refusée en production.
 */
export class LogPushGateway implements PushGateway {
  readonly provider = 'log'

  constructor(private readonly inProduction: boolean) {}

  async send(push: OutgoingPush): Promise<PushGatewayResult> {
    if (this.inProduction) {
      return {
        ok: false,
        errorCode: 'E_PUSH_LOG_DRIVER_IN_PRODUCTION',
        errorMessage: 'PUSH_PROVIDER=log est interdit en production',
        retryable: false,
      }
    }
    logger.info(`[push:log] → ${push.to.slice(0, 22)}… | ${push.title}\n${push.body}`)
    return { ok: true, providerMessageId: `LOG-${randomUUID()}` }
  }
}
