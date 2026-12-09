import router from '@adonisjs/core/services/router'
const GeofenceController = () => import('#presentation/http/controllers/policy/geofence_controller')
const SpeedPolicyController = () =>
  import('#presentation/http/controllers/policy/speed_policy_controller')
const RuleController = () => import('#presentation/http/controllers/policy/rule_controller')
const SiteController = () => import('#presentation/http/controllers/policy/site_controller')
const RuleExecutionController = () =>
  import('#presentation/http/controllers/policy/rule_execution_controller')

/**
 * Moteur de règles de MON organisation (migration 032) : zones, politiques de
 * vitesse, règles. Lecture : `geofence:read` / `policy:read` ; écriture :
 * `geofence:write` / `policy:write` (admin). Pas de suppression : `/toggle`.
 * Sites (points d'intérêt, migration 036) : mêmes droits que les zones.
 */
export const ruleEngineRoutes = () => {
  router
    .group(() => {
      router.get('/', [GeofenceController, 'index'])
      router.post('/', [GeofenceController, 'store'])
      router.patch('/:id', [GeofenceController, 'update'])
      router.post('/:id/toggle', [GeofenceController, 'toggle'])
    })
    .prefix('/geofences')
    .where('id', router.matchers.uuid())

  // Sites (points d'intérêt) : règles « entrée de site » / « sortie de site ».
  router
    .group(() => {
      router.get('/', [SiteController, 'index'])
      router.post('/', [SiteController, 'store'])
      router.patch('/:id', [SiteController, 'update'])
      router.post('/:id/toggle', [SiteController, 'toggle'])
    })
    .prefix('/sites')
    .where('id', router.matchers.uuid())

  router
    .group(() => {
      router.get('/', [SpeedPolicyController, 'index'])
      router.post('/', [SpeedPolicyController, 'store'])
      router.patch('/:id', [SpeedPolicyController, 'update'])
      router.post('/:id/toggle', [SpeedPolicyController, 'toggle'])
    })
    .prefix('/speed-policies')
    .where('id', router.matchers.uuid())

  router
    .group(() => {
      // Exécutions des règles (migration 042) : historique, coupures en attente.
      router.get('/executions', [RuleExecutionController, 'index'])
      router.post('/cuts/:id/cancel', [RuleExecutionController, 'cancelCut'])
      router.get('/', [RuleController, 'index'])
      router.post('/', [RuleController, 'store'])
      router.patch('/:id', [RuleController, 'update'])
      router.post('/:id/toggle', [RuleController, 'toggle'])
    })
    .prefix('/rules')
    .where('id', router.matchers.uuid())
}
