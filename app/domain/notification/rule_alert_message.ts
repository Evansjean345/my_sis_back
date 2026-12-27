import { gsm7 } from '#domain/notification/alert_channel_policy'

/**
 * =========================================================================
 *  ALERTE DE CONDUITE — contenu des e-mails et SMS (fonctions pures)
 * =========================================================================
 *
 * E-mail :
 *     SISBM CORE – ALERTE DE CONDUITE
 *     · Nom de l'alerte      : <nom de la règle>
 *     · Référence            : AL-2026-0412
 *     · Niveau de criticité  : <gravité>
 *     · Nature de l'événement: Excès de vitesse
 *     · Profil concerné      : Contrôle de vitesse : Poids lourd (90 km/h)
 *     · Client · Immatriculation · Conducteur
 *     · Date et heure        : 12/12/2026 à 23:12
 *     · Localisation
 *
 * SMS (300 caractères au plus, GSM-7) :
 *     SISBM CORE - ALERTE - AL-2026-0412 Excès de vitesse Poids lourd (90 km/h)
 *     AA-386-KA Koné Ibrahim; 12/12/2026 à 23:12
 */

// ---------------------------------------------------------------------------
// Profils (paramétrages de la fonctionnalité concernée)
// ---------------------------------------------------------------------------

export type ProfileKind = 'horaire' | 'zone' | 'vitesse'

/** Profil sélectionné dans la règle et concerné par l'événement. */
export interface SelectedProfile {
  kind: ProfileKind
  /** Nom du profil : « Poids lourd », « Zone Plateau », « Horaires bureau ». */
  name: string
  /** Paramètre lisible : « 90 km/h », « rayon 2 km », « Lun-Ven 08:00-18:00 ». */
  parameter?: string | null
}

/** Fonctionnalité d'où vient le profil (libellé de l'e-mail). */
export const LIBELLE_FONCTIONNALITE: Readonly<Record<ProfileKind, string>> = {
  horaire: 'Gestion horaire',
  zone: 'Zone géographique',
  vitesse: 'Contrôle de vitesse',
}

/** « Poids lourd (90 km/h) » ; sans paramètre : « Poids lourd ». */
export function profileLabel(p: SelectedProfile): string {
  return p.parameter ? `${p.name} (${p.parameter})` : p.name
}

/** Ligne « Profil concerné » de l'e-mail : « Contrôle de vitesse : Poids lourd (90 km/h) ». */
export function profilsPourEmail(profiles: readonly SelectedProfile[]): string | null {
  if (profiles.length === 0) return null
  return profiles.map((p) => `${LIBELLE_FONCTIONNALITE[p.kind]} : ${profileLabel(p)}`).join(' ; ')
}

/** Profil du SMS, sans le libellé de la fonctionnalité : « Poids lourd (90 km/h) ». */
export function profilsPourSms(profiles: readonly SelectedProfile[]): string {
  return profiles.map(profileLabel).join(', ')
}

/** Paramètre d'une zone : « rayon 2 km », « rayon 500 m » (cercle) ; rien pour un polygone. */
export function zoneParameter(shape: { shapeType: string; radiusM: number | null }): string | null {
  if (shape.shapeType !== 'circle' || !shape.radiusM || shape.radiusM <= 0) return null
  if (shape.radiusM >= 1000) {
    const km = Math.round(shape.radiusM / 100) / 10
    return `rayon ${String(km).replace('.', ',')} km`
  }
  return `rayon ${Math.round(shape.radiusM)} m`
}

const JOURS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'] as const
/** Semaine affichée du lundi au dimanche (`day_of_week` : 0 = dimanche). */
const ORDRE_SEMAINE = [1, 2, 3, 4, 5, 6, 0] as const

/**
 * Résumé des créneaux d'un calendrier : jours consécutifs aux mêmes horaires
 * regroupés. `[{1..5, 08:00-18:00}]` → « Lun-Ven 08:00-18:00 » ;
 * avec un samedi matin → « Lun-Ven 08:00-18:00, Sam 08:00-12:00 ».
 */
export function scheduleSummary(
  windows: readonly { dayOfWeek: number; start: string; end: string }[]
): string | null {
  if (windows.length === 0) return null
  const hhmm = (t: string) => t.slice(0, 5)
  const parJour = new Map<number, string>()
  for (const d of ORDRE_SEMAINE) {
    const creneaux = windows
      .filter((w) => w.dayOfWeek === d)
      .map((w) => `${hhmm(w.start)}-${hhmm(w.end)}`)
      .sort()
    if (creneaux.length > 0) parJour.set(d, creneaux.join(' / '))
  }

  const groupes: { de: number; a: number; horaires: string }[] = []
  for (const [index, d] of ORDRE_SEMAINE.entries()) {
    const horaires = parJour.get(d)
    if (!horaires) continue
    const dernier = groupes.at(-1)
    const precedent = index > 0 ? ORDRE_SEMAINE[index - 1] : null
    if (dernier && dernier.a === precedent && dernier.horaires === horaires) dernier.a = d
    else groupes.push({ de: d, a: d, horaires })
  }
  return groupes
    .map((g) => `${g.de === g.a ? JOURS[g.de] : `${JOURS[g.de]}-${JOURS[g.a]}`} ${g.horaires}`)
    .join(', ')
}

// ---------------------------------------------------------------------------
// Criticité
// ---------------------------------------------------------------------------

const CRITICITES: Readonly<Record<string, string>> = {
  critical: 'Critique',
  high: 'Haute',
  medium: 'Moyenne',
  low: 'Basse',
}

/** Niveau de criticité d'une règle, mêmes libellés que le tableau de bord. */
export function criticiteLabel(severity: string): string {
  return CRITICITES[severity] ?? severity
}

// ---------------------------------------------------------------------------
// Nature de l'événement
// ---------------------------------------------------------------------------

const NATURES: Readonly<Record<string, string>> = {
  overspeed: 'Excès de vitesse',
  geofence_exit: 'Sortie de zone',
  geofence_entry: 'Entrée de zone',
  site_exit: 'Sortie de site',
  site_entry: 'Entrée de site',
  schedule_violation: 'Utilisation hors horaires',
  parking_duration: 'Stationnement prolongé',
}

/** Nature de l'événement (« Excès de vitesse »…) ; repli sur le libellé de l'événement. */
export function natureOf(eventCode: string, fallback: string): string {
  return NATURES[eventCode] ?? fallback
}

// ---------------------------------------------------------------------------
// Date, lieu
// ---------------------------------------------------------------------------

/** `JJ/MM/AAAA à HH:mm`, heure d'Abidjan. */
export function formaterDateFr(iso: string | Date, timeZone = 'Africa/Abidjan'): string {
  const d = iso instanceof Date ? iso : new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso)
  const parts = new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d)
  const v = (t: string) => parts.find((p) => p.type === t)?.value ?? '00'
  return `${v('day')}/${v('month')}/${v('year')} à ${v('hour')}:${v('minute')}`
}

/** Lien OpenStreetMap centré sur le point. */
export function lienCarte(location: { lat: number; lng: number } | null): string | null {
  if (!location) return null
  const { lat, lng } = location
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`
}

/** « Rue des Jardins, Cocody » ; sans adresse : « 5.35999, -4.00826 » ; sinon null. */
export function localisationTexte(
  address: string | null,
  location: { lat: number; lng: number } | null
): string | null {
  if (address?.trim()) return address.trim()
  if (location) return `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`
  return null
}

// ---------------------------------------------------------------------------
// SMS
// ---------------------------------------------------------------------------

export const RULE_SMS_MAX = 300

/** Faits d'une alerte de conduite, prêts à être écrits. */
export interface DrivingAlertFacts {
  brand: string
  reference: string
  ruleName: string
  severityLabel: string
  nature: string
  profiles: readonly SelectedProfile[]
  organizationName: string
  vehicleRegistration: string | null
  driverName: string | null
  /** ISO 8601 ; formaté `JJ/MM/AAAA à HH:mm`. */
  occurredAt: string
  address: string | null
  location: { lat: number; lng: number } | null
}

/**
 * Lettres accentuées hors GSM-7 ramenées à leur lettre de base (« É » → « E »,
 * « á » → « a ») ; `gsm7` retire ensuite le reste. Sans cela « Église »
 * deviendrait « glise ».
 */
function versGsm7(s: string): string {
  const permis = new Set('àèéùìò')
  const ramene = [...s]
    .map((c) => {
      if (permis.has(c) || c.charCodeAt(0) < 0x80) return c
      const base = c.normalize('NFD')[0]
      return /[A-Za-z]/.test(base) ? base : c
    })
    .join('')
  return gsm7(ramene.replaceAll('≥', '>=').replaceAll('≤', '<='))
}

/**
 * SMS d'une alerte de conduite, 300 caractères au plus.
 *
 *   <marque> - ALERTE - <réf> <nature> <profil> <immat> <conducteur>; <date>
 *
 * Dégradation progressive si le texte est trop long : profil raccourci (nom
 * seul), puis profil retiré, puis conducteur retiré, puis coupe nette.
 */
export function ruleAlertSms(f: DrivingAlertFacts): string {
  const date = formaterDateFr(f.occurredAt)
  const composer = (profil: string, conducteur: boolean) =>
    versGsm7(
      [
        `${f.brand} - ALERTE - ${f.reference}`,
        f.nature,
        profil,
        f.vehicleRegistration ?? '',
        conducteur ? (f.driverName ?? '') : '',
      ]
        .filter((x) => x && x.trim())
        .join(' ') + `; ${date}`
    )

  const essais = [
    composer(profilsPourSms(f.profiles), true),
    composer(f.profiles.map((p) => p.name).join(', '), true),
    composer('', true),
    composer('', false),
  ]
  return (essais.find((t) => t.length <= RULE_SMS_MAX) ?? essais.at(-1)!).slice(0, RULE_SMS_MAX)
}

/** Titre et corps de la notification push d'une alerte de conduite. */
export function ruleAlertPush(f: DrivingAlertFacts): { title: string; body: string } {
  const vehicule = f.vehicleRegistration ? ` · ${f.vehicleRegistration}` : ''
  const profil = profilsPourSms(f.profiles)
  return {
    title: `${f.reference} — ${f.nature}${vehicule}`.slice(0, 120),
    body: [
      `${f.severityLabel} · ${f.ruleName}`,
      profil || null,
      f.driverName,
      formaterDateFr(f.occurredAt),
    ]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 240),
  }
}
