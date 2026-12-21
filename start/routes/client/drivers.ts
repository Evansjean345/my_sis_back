import router from '@adonisjs/core/services/router'
const DriverController = () => import('#presentation/http/controllers/fleet/driver_controller')
const DriverAssignmentController = () =>
  import('#presentation/http/controllers/fleet/driver_assignment_controller')

// ---- conducteurs (migration 018)
export const driverRoutes = () => {
  router
    .group(() => {
      router.get('/', [DriverController, 'index'])
      router.post('/', [DriverController, 'store'])
      router.get('/:id', [DriverController, 'show'])
      router.patch('/:id', [DriverController, 'update'])
      router.delete('/:id', [DriverController, 'destroy'])
      router.put('/:id/vehicle', [DriverController, 'assignVehicle'])
      // photo (Cloudinary, dossier `driver`) : multipart, champ `photo`
      router.put('/:id/photo', [DriverController, 'uploadPhoto'])
      router.delete('/:id/photo', [DriverController, 'deletePhoto'])
      // groupes du conducteur (vue depuis la fiche conducteur)
      router.get('/:id/groups', [DriverController, 'groups'])
      router.post('/:id/groups', [DriverController, 'attachGroups'])
      router.delete('/:id/groups/:groupId', [DriverController, 'detachGroup'])
      // activité attribuée (trajets, événements, score) et évolution mensuelle (migration 052)
      router.get('/:id/activity', [DriverAssignmentController, 'activity'])
      router.get('/:id/performance', [DriverAssignmentController, 'monthly'])
    })
    .prefix('/drivers')
    .where('id', router.matchers.uuid())
    .where('groupId', router.matchers.uuid())

  router
    .get('/vehicles/:id/drivers', [DriverController, 'vehicleDrivers'])
    .where('id', router.matchers.uuid())

  // ---- affectations datées, classement et barème du score (migration 052)
  router
    .group(() => {
      router.get('/', [DriverAssignmentController, 'index'])
      router.post('/', [DriverAssignmentController, 'store'])
      router.patch('/:id', [DriverAssignmentController, 'update'])
      router.delete('/:id', [DriverAssignmentController, 'destroy'])
    })
    .prefix('/driver-assignments')
    .where('id', router.matchers.uuid())
  router.get('/driver-performance', [DriverAssignmentController, 'ranking'])
  router.get('/driver-score-rules', [DriverAssignmentController, 'rules'])
}
