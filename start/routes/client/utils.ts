import router from '@adonisjs/core/services/router'
const CommandController = () =>
  import('#presentation/http/controllers/fleet/device_command_controller')
const OrganizationController = () =>
  import('#presentation/http/controllers/identity/organization_controller')
const GeocodingController = () =>
  import('#presentation/http/controllers/telemetry/geocoding_controller')

// ---- organisation de l'acteur et indicateurs du tableau de bord client
export const getUtilsRoutes = () => {
  router
    .group(() => {
      router.get('/commands/stats', [CommandController, 'stats' as never])
      router.get('/commands', [CommandController, 'index' as never])
      router.get('/stats/activity', [OrganizationController, 'dailyActivity' as never])
      router.get('/overview', [OrganizationController, 'overview' as never])
      // adresse d'un point (Nominatim auto-hébergé, migration 053)
      router.get('/geocoding/reverse', [GeocodingController, 'reverse'])
    })
    .where('id', router.matchers.uuid())
}
