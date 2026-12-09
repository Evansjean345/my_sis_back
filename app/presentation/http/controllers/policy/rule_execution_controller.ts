import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { RULE_EXECUTIONS_DEFAULT_PER_PAGE } from '#domain/policy/code_legacy/rule/rule_execution_history'
import { LucidAuditLogger } from '#infrastructure/persistence/audit_logger'
import { LucidRuleExecutionReader } from '#infrastructure/persistence/readers/rule_execution_reader'
import { LucidRuleCutStore } from '#infrastructure/persistence/repositories/rule_execution_repository'
import { authorize } from '#presentation/http/support/authorize'
import { toExecutionContext } from '#presentation/http/support/execution_context'
import { authorizePlatform } from '#presentation/http/support/platform_scope'
import { listRuleExecutionsValidator } from '#presentation/http/validators/policy/rule_engine_validators'

/**
 * =========================================================================
 *  MOTEUR DE RÈGLES — historique des exécutions (migration 042)
 * =========================================================================
 *
 *   GET  [/admin]/rules/executions            déclenchements des règles
 *        ?organizationId= (plateforme) &ruleId= &vehicleId= &status= &from= &to=
 *   POST [/admin]/rules/cuts/:id/cancel        annule une coupure en attente
 *
 * Contrôleur « pragmatique » : lecture directe par l'adaptateur, comme les
 * autres listes du moteur de règles. Droits : `viewRules` / `manageRules`.
 */
@inject()
export default class RuleExecutionController {
  constructor(
    private readonly reader: LucidRuleExecutionReader,
    private readonly cuts: LucidRuleCutStore,
    private readonly audit: LucidAuditLogger
  ) {}

  /** GET /api/v1/rules/executions — règles de MON organisation. */
  async index(ctx: HttpContext) {
    await authorize(ctx, 'viewRules')
    return this.lister(ctx, toExecutionContext(ctx).organizationId)
  }

  /** GET /api/v1/admin/rules/executions — toutes les organisations. */
  async indexAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    return this.lister(ctx, null)
  }

  /** POST /api/v1/rules/cuts/:id/cancel */
  async cancelCut(ctx: HttpContext) {
    await authorize(ctx, 'manageRules')
    return this.annuler(ctx, false)
  }

  /** POST /api/v1/admin/rules/cuts/:id/cancel */
  async cancelCutAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    return this.annuler(ctx, true)
  }

  private async lister(ctx: HttpContext, organizationId: string | null) {
    const f = await ctx.request.validateUsing(listRuleExecutionsValidator)
    const page = await this.reader.list({
      ...f,
      organizationId: organizationId ?? f.organizationId ?? null,
      page: f.page ?? 1,
      perPage: f.perPage ?? RULE_EXECUTIONS_DEFAULT_PER_PAGE,
    })
    return ctx.response.ok(page)
  }

  private async annuler(ctx: HttpContext, platform: boolean) {
    const contexte = toExecutionContext(ctx)
    const coupure = await this.reader.cutOwner(ctx.params.id)
    if (!coupure || (!platform && coupure.organizationId !== contexte.organizationId)) {
      return ctx.response.notFound({
        error: { code: 'E_NOT_FOUND', message: 'Coupure introuvable.', details: {} },
      })
    }
    const annulee = await this.cuts.resolve(ctx.params.id, {
      status: 'cancelled',
      at: new Date(),
      note: 'Coupure annulée par un opérateur avant son envoi.',
    })
    if (!annulee) {
      return ctx.response.conflict({
        error: {
          code: 'E_CUT_NOT_WAITING',
          message:
            "Cette coupure n'est plus en attente : elle a déjà été envoyée, refusée ou expirée.",
          details: { status: coupure.status },
        },
      })
    }
    await this.audit.record({
      context: { ...contexte, organizationId: coupure.organizationId },
      action: 'rules.engine_cut.cancelled',
      resourceType: 'policy_engine_cut',
      resourceId: ctx.params.id,
      before: { status: 'waiting' },
      after: { status: 'cancelled' },
    })
    return ctx.response.noContent()
  }
}
