#!/usr/bin/env node
/**
 * =========================================================================
 *  npm run dev:workers — TOUS LES PROCESSUS DE FOND EN LOCAL
 * =========================================================================
 *
 * Lance, dans un seul terminal, les workers que Docker fait tourner en
 * production (docker/docker-compose.yml), chacun avec un préfixe de couleur :
 *
 *   ingest         sisbm:ingest                      trames flespi (MQTT)
 *   outbox         sisbm:outbox:dispatch --watch     SMS, e-mails, notifications
 *   schedules      sisbm:schedules:enforce --watch   plages horaires + sync commandes flespi
 *   events         sisbm:events:scan --watch         hors ligne, abonnements, coupures en attente
 *   subscriptions  sisbm:subscriptions:deadlines --watch
 *   partitions     sisbm:partitions:ensure --watch
 *   geocoder       sisbm:geocode:addresses --watch   seulement si NOMINATIM_URL est défini
 *
 * L'API se lance à part : `npm run dev`.
 *
 *   npm run dev:workers
 *   npm run dev:workers -- --only=outbox,events
 *   npm run dev:workers -- --except=geocoder
 *   npm run dev:workers -- --with-ingest     # voir « ingest » ci-dessous
 *
 * INGEST — exclu par défaut. `sisbm:ingest` ouvre une session MQTT
 * PERSISTANTE attachée à FLESPI_MQTT_CLIENT_ID. Avec le même jeton flespi et le
 * même identifiant que la production, le poste de développement prend la
 * session du serveur : les trames se répartissent entre les deux et la
 * production en perd. Il est lancé automatiquement seulement si
 * FLESPI_MQTT_CLIENT_ID est défini et différent de « sisbm-core » ; sinon
 * `--with-ingest` force le lancement.
 *
 * Un worker qui s'arrête est relancé après 5 s, sauf s'il s'arrête dans les
 * 15 premières secondes (erreur de configuration : on affiche et on n'insiste
 * pas). Ctrl+C arrête tout proprement (SIGTERM, puis SIGKILL après 30 s).
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

const args = process.argv.slice(2)
const liste = (nom) =>
  args
    .find((a) => a.startsWith(`--${nom}=`))
    ?.split('=')[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
const only = liste('only')
const except = liste('except') ?? []
const withIngest = args.includes('--with-ingest')

if (existsSync('.env')) {
  try {
    process.loadEnvFile('.env')
  } catch {
    // .env illisible : les commandes le liront elles-mêmes et signaleront l'erreur.
  }
}

const clientMqtt = process.env.FLESPI_MQTT_CLIENT_ID
const ingestSur = Boolean(clientMqtt && clientMqtt !== 'sisbm-core')

const WORKERS = [
  {
    nom: 'ingest',
    cmd: ['sisbm:ingest'],
    actif: withIngest || ingestSur || Boolean(only?.includes('ingest')),
    pourquoi:
      'exclu : même session MQTT que la production (définir FLESPI_MQTT_CLIENT_ID ≠ sisbm-core, ou --with-ingest)',
  },
  { nom: 'outbox', cmd: ['sisbm:outbox:dispatch', '--watch'] },
  { nom: 'schedules', cmd: ['sisbm:schedules:enforce', '--watch'] },
  { nom: 'events', cmd: ['sisbm:events:scan', '--watch'] },
  { nom: 'subscriptions', cmd: ['sisbm:subscriptions:deadlines', '--watch'] },
  { nom: 'partitions', cmd: ['sisbm:partitions:ensure', '--watch'] },
  {
    nom: 'geocoder',
    cmd: ['sisbm:geocode:addresses', '--watch'],
    actif: Boolean(process.env.NOMINATIM_URL),
    pourquoi: 'exclu : NOMINATIM_URL non défini',
  },
]

const COULEURS = [36, 33, 35, 32, 34, 91, 96]
const largeur = Math.max(...WORKERS.map((w) => w.nom.length))
const prefixe = (w, i) => `\x1b[${COULEURS[i % COULEURS.length]}m${w.nom.padEnd(largeur)} │\x1b[0m `

const choisis = WORKERS.map((w, i) => ({ ...w, i })).filter((w) => {
  if (only) return only.includes(w.nom)
  if (except.includes(w.nom)) return false
  if (w.actif === false) {
    console.log(`${prefixe(w, w.i)}${w.pourquoi}`)
    return false
  }
  return true
})

const inconnus = [...(only ?? []), ...except].filter((n) => !WORKERS.some((w) => w.nom === n))
if (inconnus.length) {
  console.error(
    `worker(s) inconnu(s) : ${inconnus.join(', ')} — connus : ${WORKERS.map((w) => w.nom).join(', ')}`
  )
  process.exit(1)
}
if (choisis.length === 0) {
  console.error('aucun worker à lancer')
  process.exit(1)
}

let arret = false
const enCours = new Map()

const relayer = (flux, sortie, pre) => {
  let reste = ''
  flux.setEncoding('utf8')
  flux.on('data', (morceau) => {
    const lignes = (reste + morceau).split('\n')
    reste = lignes.pop() ?? ''
    for (const l of lignes) sortie.write(`${pre}${l}\n`)
  })
  flux.on('end', () => {
    if (reste) sortie.write(`${pre}${reste}\n`)
  })
}

function lancer(w) {
  const pre = prefixe(w, w.i)
  const debut = Date.now()
  const enfant = spawn(process.execPath, ['ace', ...w.cmd], {
    env: { ...process.env, FORCE_COLOR: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  enCours.set(w.nom, enfant)
  relayer(enfant.stdout, process.stdout, pre)
  relayer(enfant.stderr, process.stderr, pre)
  enfant.on('exit', (code, signal) => {
    enCours.delete(w.nom)
    if (arret) return
    const duree = Date.now() - debut
    const raison = signal ? `signal ${signal}` : `code ${code}`
    if (duree < 15_000) {
      console.log(`${pre}\x1b[31marrêté au démarrage (${raison}) — corriger puis relancer\x1b[0m`)
      return
    }
    console.log(`${pre}\x1b[33marrêté (${raison}) — relance dans 5 s\x1b[0m`)
    setTimeout(() => !arret && lancer(w), 5000)
  })
}

console.log(`workers : ${choisis.map((w) => w.nom).join(', ')} — Ctrl+C pour tout arrêter\n`)
for (const w of choisis) lancer(w)

const toutArreter = () => {
  if (arret) return
  arret = true
  console.log('\narrêt des workers…')
  for (const enfant of enCours.values()) enfant.kill('SIGTERM')
  const forcer = setTimeout(() => {
    for (const enfant of enCours.values()) enfant.kill('SIGKILL')
    process.exit(1)
  }, 30_000)
  const attendre = setInterval(() => {
    if (enCours.size === 0) {
      clearInterval(attendre)
      clearTimeout(forcer)
      process.exit(0)
    }
  }, 200)
}
process.on('SIGINT', toutArreter)
process.on('SIGTERM', toutArreter)
