/*
=========================================================================
 MODULES DU CLIENT — ce que le formulaire d'offre coche
=========================================================================

Le tableau de bord (Offres) présente les fonctionnalités d'une offre comme
les 8 rubriques de l'Espace client. Le catalogue en base (`sub_features`)
reste plus fin : chaque sous-fonctionnalité ouvre une page du tableau de bord
client. Un module = l'ensemble de ses sous-fonctionnalités.

Les sous-fonctionnalités qui n'appartiennent à AUCUN module (alertes SMS /
e-mail, support technicien) ne sont pas présentées par le formulaire : une
offre enregistrée par modules ne les contient plus.
*/
/*
modules clients leurs fonctionnalités  et sous fonctionnalitées assosciées au catalogque
dashboard : [fleet , vehicules , vehicle_groups]
horaires : [schedules]
zones : [zones]
vitesse : [speed_alerts , speed_limiter]
regles : [rules]
conducteurs : [drivers , driver_groups]
rapports : [reports_standard , reports_custom]
incidents : [incidents]
*/
export const CLIENT_MODULES = {
  dashboard: ['fleet', 'vehicles', 'vehicle_groups'],
  horaires: ['schedules'],
  zones: ['zones'],
  vitesse: ['speed_alerts', 'speed_limiter'],
  regles: ['rules'],
  conducteurs: ['drivers', 'driver_groups'],
  rapports: ['reports_standard', 'reports_custom'],
  incidents: ['incidents'],
} as const satisfies Record<string, readonly string[]>

export type ClientModuleKey = keyof typeof CLIENT_MODULES
