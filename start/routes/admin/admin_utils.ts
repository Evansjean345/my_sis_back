import router from '@adonisjs/core/services/router'
const OrganizationController = () =>
  import('#presentation/http/controllers/identity/organization_controller')
const CommandController = () =>
  import('#presentation/http/controllers/fleet/device_command_controller')
const AuditLogController = () => import('#presentation/http/controllers/audit/audit_log_controller')
const GeocodingController = () =>
  import('#presentation/http/controllers/telemetry/geocoding_controller')

export const adminUtilRoutes = () => {
  router
    .group(() => {
      router.get('/overview', [OrganizationController, 'overviewAll'])
      router.get('/stats/activity', [OrganizationController, 'activityAll'])
      // adresse d'un point (Nominatim auto-hébergé, migration 053)
      router.get('/geocoding/reverse', [GeocodingController, 'reverse'])
      // ---- commandes : lecture
      router.get('/commands/stats', [CommandController, 'statsAll'])
      router.get('/commands', [CommandController, 'indexAll'])

      // ---- journal d'audit (toutes organisations, ou ?organizationId=)
      router.get('/audit-logs', [AuditLogController, 'index'])
      router.get('/audit-logs/actions', [AuditLogController, 'actions'])
    })
    .where('id', router.matchers.uuid())
    .where('memberId', router.matchers.uuid())
}
