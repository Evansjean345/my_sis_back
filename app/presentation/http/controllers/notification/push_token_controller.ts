import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { toExecutionContext } from '#presentation/http/support/execution_context'
import {
  registerPushTokenValidator,
  removePushTokenValidator,
} from '#presentation/http/validators/notification/notification_channel_validators'
import { LucidPushTokenRepository } from '#infrastructure/persistence/repositories/alert_channel_repositories'

/**
 * Jetons push Expo du compte connecté (migration 041) — appelés par
 * l'application mobile : à la connexion (enregistrer) et à la déconnexion
 * (retirer). Aucun droit particulier : chacun ne gère que SES appareils.
 */
@inject()
export default class PushTokenController {
  constructor(private readonly tokens: LucidPushTokenRepository) {}

  /** POST /users/me/push-tokens — { token, platform?, deviceName? } */
  async store(ctx: HttpContext) {
    const { actorId } = toExecutionContext(ctx)
    if (!actorId)
      return ctx.response.unauthorized({
        error: { code: 'E_UNAUTHORIZED', message: 'Session requise', details: {} },
      })
    const p = await ctx.request.validateUsing(registerPushTokenValidator)
    await this.tokens.register({
      userId: actorId,
      token: p.token,
      platform: p.platform ?? null,
      deviceName: p.deviceName ?? null,
    })
    return ctx.response.created({ data: { token: p.token, registered: true } })
  }

  /** DELETE /users/me/push-tokens — { token } */
  async destroy(ctx: HttpContext) {
    const { actorId } = toExecutionContext(ctx)
    if (!actorId)
      return ctx.response.unauthorized({
        error: { code: 'E_UNAUTHORIZED', message: 'Session requise', details: {} },
      })
    const { token } = await ctx.request.validateUsing(removePushTokenValidator)
    const retire = await this.tokens.remove(actorId, token)
    return retire
      ? ctx.response.noContent()
      : ctx.response.notFound({
          error: {
            code: 'E_PUSH_TOKEN_NOT_FOUND',
            message: 'Jeton inconnu pour ce compte',
            details: {},
          },
        })
  }
}
