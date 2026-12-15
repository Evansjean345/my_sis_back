import router from '@adonisjs/core/services/router'

const VehicleController = () => import('#presentation/http/controllers/fleet/vehicle_controller')

export const adminVehicleRoutes = () => {
  router
    .group(() => {
      router.get('/stats', [VehicleController, 'statsAll'])
      router.get('/', [VehicleController, 'indexAll'])
      router.post('/', [VehicleController, 'storeAll'])
      router.get('/:id', [VehicleController, 'showAll'])
      router.get('/:id/live-trail', [VehicleController, 'liveTrailAll'])
      router.patch('/:id', [VehicleController, 'updateAll'])
      // Déplacer le véhicule (et son tracker) vers une autre organisation.
      router.get('/:id/organization/preview', [VehicleController, 'previewOrganization'])
      router.put('/:id/organization', [VehicleController, 'assignOrganization'])
      router.delete('/:id', [VehicleController, 'destroyAll'])
    })
    .prefix('/vehicles')
    .where('id', router.matchers.uuid())
    .where('memberId', router.matchers.uuid())
}
