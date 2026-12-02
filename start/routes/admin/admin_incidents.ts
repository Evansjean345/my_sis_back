import router from '@adonisjs/core/services/router'
const IncidentController = () =>
  import('#presentation/http/controllers/incident/incident_controller')

/** Incidents — tableau de bord de l'exploitant (toutes organisations, filtre `organizationId`). */
export const adminIncidentRoutes = () => {
  router
    .group(() => {
      router.get('/', [IncidentController, 'indexAll'])
      router.post('/', [IncidentController, 'storeAll'])
      // Déclaration pour le compte d'un client (espace client du super administrateur).
      router.post('/declarations', [IncidentController, 'declareAll'])
      router.get('/:id', [IncidentController, 'showAll'])
      router.patch('/:id/status', [IncidentController, 'statusAll'])
      // Suivi du dossier : lecture et ajout d'une note.
      router.get('/:id/timeline', [IncidentController, 'timelineAll'])
      router.post('/:id/notes', [IncidentController, 'noteAll'])
    })
    .prefix('/incidents')
    .where('id', router.matchers.uuid())
}
