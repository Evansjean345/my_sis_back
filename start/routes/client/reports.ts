import router from '@adonisjs/core/services/router'
const EventReportController = () =>
  import('#presentation/http/controllers/report/event_report_controller')

/**
 * Rapports d'événements de l'organisation (`report:read`) : rapport standard
 * (modèle prédéfini) ou personnalisé, export Excel ou PDF.
 */
export const reportRoutes = () => {
  router
    .group(() => {
      router.get('/options', [EventReportController, 'options'])
      router.post('/preview', [EventReportController, 'preview'])
      router.post('/export', [EventReportController, 'export'])
    })
    .prefix('/reports/events')
}
