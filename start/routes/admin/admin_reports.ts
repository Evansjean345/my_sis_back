import router from '@adonisjs/core/services/router'
const TripReportController = () =>
  import('#presentation/http/controllers/telemetry/trip_report_controller')
const EventReportController = () =>
  import('#presentation/http/controllers/report/event_report_controller')

/** Rapports d'activité et d'événements (tableau de bord du SuperAdmin). */
export const adminReportRoutes = () => {
  router
    .group(() => {
      router.get('/trips', [TripReportController, 'tripsAll'])
      // Rapports d'événements : standard ou personnalisé, export Excel / PDF.
      router.get('/events/options', [EventReportController, 'optionsAll'])
      router.post('/events/preview', [EventReportController, 'previewAll'])
      router.post('/events/export', [EventReportController, 'exportAll'])
    })
    .prefix('/reports')
}
