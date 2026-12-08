import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { authorizePlatform } from '#presentation/http/support/platform_scope'
import { toExecutionContext } from '#presentation/http/support/execution_context'
import {
  testAlertChannelValidator,
  updateAlertChannelValidator,
} from '#presentation/http/validators/notification/notification_channel_validators'
import {
  TestAlertChannel,
  UpdateAlertChannel,
} from '#application/notification/use_cases/alert_channel_use_cases'
import {
  LucidAlertChannelSettings,
  LucidPushTokenRepository,
} from '#infrastructure/persistence/repositories/alert_channel_repositories'
import { LucidSmsBalanceLedger } from '#infrastructure/persistence/repositories/notification_repositories'
import { TwilioAccountGateway } from '#infrastructure/gateways/twilio/twilio_account_gateway'
import {
  ALERT_CHANNEL_PROVIDERS,
  ALERT_CHANNELS,
  type AlertChannel,
  type AlertChannelSetting,
} from '#domain/notification/code_legacy/alert/alert_channels'
import type { DomainError } from '#domain/kernel'
import sisbmConfig from '#config/sisbm'

/**
 * =========================================================================
 *  CANAUX DE NOTIFICATION DES ALERTES — `/api/v1/admin/notifications/channels`
 * =========================================================================
 *
 * Page « Configuration des notifications » du tableau de bord (migration 041) :
 * par canal (push Expo, e-mail Brevo, SMS Twilio), activation, gravité
 * minimale, destinataires de l'équipe SISBM, et option « prévenir aussi
 * l'organisation de l'alerte ». Chaque canal expose l'état de son prestataire.
 */
@inject()
export default class NotificationChannelController {
  constructor(
    private readonly settings: LucidAlertChannelSettings,
    private readonly tokens: LucidPushTokenRepository,
    private readonly ledger: LucidSmsBalanceLedger,
    private readonly twilio: TwilioAccountGateway,
    private readonly updateChannel: UpdateAlertChannel,
    private readonly testChannel: TestAlertChannel
  ) {}

  /** GET /admin/notifications/channels */
  async index(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const [reglages, appareils, solde] = await Promise.all([
      this.settings.list(),
      this.tokens.count(),
      this.ledger.read(),
    ])
    const prestataires: Record<AlertChannel, Record<string, unknown>> = {
      email: {
        name: ALERT_CHANNEL_PROVIDERS.email,
        driver: sisbmConfig.mail.provider,
        configured: sisbmConfig.mail.provider === 'brevo' && Boolean(sisbmConfig.brevo.apiKey),
        sender: { email: sisbmConfig.mail.fromEmail, name: sisbmConfig.mail.fromName },
      },
      sms: {
        name: ALERT_CHANNEL_PROVIDERS.sms,
        driver: sisbmConfig.sms.provider,
        configured: sisbmConfig.sms.provider === 'twilio' && this.twilio.configured,
        balanceCredits: solde.balanceCredits,
        isLow: solde.balanceCredits <= solde.lowBalanceThreshold,
      },
      push: {
        name: ALERT_CHANNEL_PROVIDERS.push,
        driver: sisbmConfig.push.provider,
        configured: sisbmConfig.push.provider === 'expo',
        registeredDevices: appareils,
      },
    }
    return ctx.response.ok({
      data: ALERT_CHANNELS.map((c) => {
        const r = reglages.find((s) => s.channel === c)
        return { ...(r ? exposer(r) : { channel: c, enabled: false }), provider: prestataires[c] }
      }),
    })
  }

  /** PUT /admin/notifications/channels/:channel */
  async update(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const channel = this.canal(ctx)
    if (!channel) return this.inconnu(ctx)
    const patch = await ctx.request.validateUsing(updateAlertChannelValidator)
    const r = await this.updateChannel.execute({
      context: toExecutionContext(ctx),
      channel,
      patch,
    })
    if (!r.ok) return this.echec(ctx, r.error)
    return ctx.response.ok({ data: exposer(r.value) })
  }

  /** POST /admin/notifications/channels/:channel/test — { to? } */
  async test(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const channel = this.canal(ctx)
    if (!channel) return this.inconnu(ctx)
    const { to } = await ctx.request.validateUsing(testAlertChannelValidator)
    const r = await this.testChannel.execute({ context: toExecutionContext(ctx), channel, to })
    if (!r.ok) return this.echec(ctx, r.error)
    return ctx.response.ok({ data: r.value })
  }

  private canal(ctx: HttpContext): AlertChannel | null {
    const c = String(ctx.params.channel ?? '')
    return (ALERT_CHANNELS as readonly string[]).includes(c) ? (c as AlertChannel) : null
  }

  private inconnu(ctx: HttpContext) {
    return ctx.response.notFound({
      error: {
        code: 'E_UNKNOWN_CHANNEL',
        message: 'Canal inconnu : push, email ou sms',
        details: { channel: ctx.params.channel },
      },
    })
  }

  private echec(ctx: HttpContext, error: DomainError) {
    return ctx.response.status(error.httpStatus).send({ error: error.toJSON() })
  }
}

function exposer(s: AlertChannelSetting) {
  return {
    channel: s.channel,
    enabled: s.enabled,
    minSeverity: s.minSeverity,
    recipients: s.recipients,
    notifyOrganization: s.notifyOrganization,
    updatedAt: s.updatedAt.toISOString(),
    updatedBy: s.updatedBy,
  }
}
