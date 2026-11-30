import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { SITE_RADIUS_M } from '#domain/policy/code_legacy/rule/site_types'
import { siteProblem } from '#domain/policy/rule_policy'
import { LucidAuditLogger } from '#infrastructure/persistence/audit_logger'
import {
  findSiteDto,
  geofenceNameTaken,
  listSites,
  saveSite,
} from '#infrastructure/persistence/repositories/rule_engine_repository'
import { toExecutionContext } from '#presentation/http/support/execution_context'
import { siteValidator } from '#presentation/http/validators/policy/rule_engine_validators'
import { RuleEngineBase } from '#presentation/http/controllers/policy/rule_engine_base'

/**
 * =========================================================================
 *  SITES (POINTS D'INTÉRÊT) — `/api/v1[/admin]/sites`
 * =========================================================================
 *
 * Un site = un nom, une description facultative et un point placé sur la
 * carte (« Nouveau point d'intérêt » de l'écran Zones géographiques). Il est
 * surveillé à l'entrée et à la sortie, dans un rayon de 100 m par défaut :
 * règles « entrée de site » et « sortie de site ».
 *
 * Mêmes droits que les zones (`geofence:read` / `geofence:write`) ; le nom
 * est unique parmi les zones ET les sites du client. Pas de suppression :
 * `/toggle`.
 */
@inject()
export default class SiteController extends RuleEngineBase {
  protected readonly kind = 'site' as const
  protected readonly label = "point d'intérêt"
  protected readonly view = 'viewGeofences' as const
  protected readonly manage = 'manageGeofences' as const

  constructor(audit: LucidAuditLogger) {
    super(audit)
  }

  async index(ctx: HttpContext) {
    return this.lister(ctx, false)
  }
  async indexAll(ctx: HttpContext) {
    return this.lister(ctx, true)
  }
  async store(ctx: HttpContext) {
    return this.sauver(ctx, false)
  }
  async storeAll(ctx: HttpContext) {
    return this.sauver(ctx, true)
  }
  async update(ctx: HttpContext) {
    return this.sauver(ctx, false, ctx.params.id)
  }
  async updateAll(ctx: HttpContext) {
    return this.sauver(ctx, true, ctx.params.id)
  }
  async toggle(ctx: HttpContext) {
    return this.basculer(ctx, false)
  }
  async toggleAll(ctx: HttpContext) {
    return this.basculer(ctx, true)
  }

  // -------------------------------------------------------------------------

  private async lister(ctx: HttpContext, platform: boolean) {
    const organizationId = await this.listScope(ctx, platform)
    return ctx.response.ok({ data: await listSites(organizationId) })
  }

  private async sauver(ctx: HttpContext, platform: boolean, id?: string) {
    // Droits et périmètre AVANT la validation du corps (403 / 404 d'abord).
    const organizationId = id
      ? await this.ownedScope(ctx, platform)
      : await this.createScope(ctx, platform, ctx.request.input('organizationId'))
    if (!organizationId) return
    const champs = await ctx.request.validateUsing(siteValidator)

    const draft = {
      name: champs.name,
      position: champs.position ?? null,
      radiusM: champs.radiusM ?? SITE_RADIUS_M,
    }
    const probleme = siteProblem(draft)
    if (probleme) return this.regle(ctx, 'E_VALIDATION', probleme)
    if (await geofenceNameTaken(organizationId, draft.name, id)) return this.nomPris(ctx)

    const avant = id ? await findSiteDto(id) : null
    const siteId = await this.enregistrer(ctx, () =>
      saveSite(
        {
          organizationId,
          name: draft.name,
          description: champs.description ?? null,
          position: draft.position!,
          radiusM: draft.radiusM,
          active: champs.active ?? true,
        },
        toExecutionContext(ctx).actorId,
        id
      )
    )
    if (!siteId) return
    const site = await findSiteDto(siteId)
    await this.tracer(ctx, organizationId, siteId, id ? 'updated' : 'created', {
      before: avant ? resume(avant) : undefined,
      after: site ? resume(site) : undefined,
    })
    return id ? ctx.response.ok({ data: site }) : ctx.response.created({ data: site })
  }
}

function resume(s: NonNullable<Awaited<ReturnType<typeof findSiteDto>>>) {
  return { name: s.name, position: s.position, radiusM: s.radiusM, active: s.active }
}
