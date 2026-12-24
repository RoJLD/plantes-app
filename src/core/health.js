// @ts-check (the shared core is type-checked, see care.js)
// The health record (SPEC.md §5.12, wi-plantes-health-record): a catalogue of the common ailments of houseplants, each
// with its symptoms, causes, remedies and prevention, like a doctor's reference, and the rules of an episode (a plant
// ill from one day to the day it is healed, re-checked in between). Written once in the app and reviewed, so the
// record works offline and without Claude; the diagnosis by photo points into it when it is on. Plain ES module: the
// page reads the same catalogue and suggestions offline.

import { addDays, daysBetween } from "./days.js";

/** @typedef {"ravageur" | "maladie" | "culture"} AilmentKind a pest, a disease, or a care mistake */
/**
 * An ailment of the catalogue.
 * @typedef {object} Ailment
 * @property {string} id stable: episodes keep it
 * @property {string} nom
 * @property {AilmentKind} genre
 * @property {string[]} symptomes the symptoms' ids (SYMPTOMS) it shows, the most telling first
 * @property {string} signes what to look for to tell it, in a sentence
 * @property {string} causes
 * @property {string[]} remedes the steps, in order
 * @property {string} prevention
 * @property {number} revoirJours days before the first re-check
 * @property {boolean} isoler whether it spreads to the plants nearby (keep the plant apart)
 */
/**
 * An episode as the rules read it.
 * @typedef {object} EpisodeState
 * @property {"en cours" | "guérie"} statut
 * @property {string} debut the local day it started
 * @property {string | null} fin the local day it was healed
 * @property {string | null} revoir the local day of the next re-check
 */
/**
 * A plant's health, in its view.
 * @typedef {object} PlantHealth
 * @property {number} enCours its episodes not healed
 * @property {number} aRevoir those whose re-check day has come
 * @property {string | null} revoir the next re-check day of the episodes in progress
 * @property {string[]} maux the names of the episodes in progress
 */

export const KINDS = /** @type {const} */ (["ravageur", "maladie", "culture"]);
/** @type {Record<AilmentKind, string>} */
export const KIND_LABEL = { ravageur: "Ravageur", maladie: "Maladie", culture: "Erreur de culture" };
export const STATUSES = /** @type {const} */ (["en cours", "guérie"]);

/** A re-check is 1 to 60 days away; an ailment out of the catalogue is re-checked after a week. */
export const RECHECK_MIN = 1;
export const RECHECK_MAX = 60;
export const RECHECK_DEFAULT = 7;

/** The symptoms one can see, in the words of someone who looks at their plant. */
/** @type {Record<string, string>} */
export const SYMPTOMS = {
  feuilles_jaunes: "Feuilles qui jaunissent",
  feuilles_molles: "Feuilles molles ou qui pendent",
  chute: "Feuilles qui tombent",
  bords_secs: "Bouts ou bords des feuilles bruns et secs",
  taches_brunes: "Taches brunes ou noires sur les feuilles",
  taches_claires: "Feuilles piquetées, décolorées ou argentées",
  feuilles_enroulees: "Feuilles enroulées ou déformées",
  brulure: "Plaques sèches, blanches ou brunes, côté fenêtre",
  poudre_blanche: "Poudre blanche sur les feuilles",
  duvet_gris: "Duvet gris sur les feuilles, les fleurs ou la tige",
  collant: "Feuilles collantes ou couvertes d'un dépôt noir",
  toile: "Fines toiles sous les feuilles ou aux aisselles",
  coton: "Amas blancs cotonneux aux aisselles ou sous les feuilles",
  carapaces: "Petites bosses brunes collées aux tiges et aux nervures",
  insectes_groupes: "Petits insectes verts ou noirs groupés sur les jeunes pousses",
  mouches_blanches: "Petites mouches blanches qui s'envolent quand on touche la plante",
  moucherons: "Moucherons noirs qui volent autour du pot",
  tige_molle: "Tige ou collet mou et noirci",
  odeur: "Terre qui sent le moisi ou le pourri",
  terre_seche: "Terre très sèche, décollée des bords du pot",
  croute_blanche: "Croûte blanche sur la terre ou le bord du pot",
  etiolement: "Tiges longues et grêles, feuilles pâles, penchée vers la fenêtre",
  croissance_lente: "Plus de nouvelles feuilles, ou des feuilles plus petites",
  racines_dehors: "Racines qui sortent par le trou de drainage",
};

/** @type {Ailment[]} */
export const AILMENTS = [
  {
    id: "cochenilles-farineuses",
    nom: "Cochenilles farineuses",
    genre: "ravageur",
    symptomes: ["coton", "collant", "feuilles_jaunes", "croissance_lente", "chute"],
    signes: "De petits amas blancs comme du coton aux aisselles des feuilles, sous les feuilles et parfois sur les racines.",
    causes: "Arrivées avec une plante achetée ou un terreau ; elles aiment l'air chaud et sec.",
    remedes: [
      "Isoler la plante des autres.",
      "Ôter chaque amas avec un coton-tige trempé dans de l'alcool à 70°.",
      "Pulvériser ensuite du savon noir dilué (1 cuillère à soupe par litre d'eau), dessus et dessous les feuilles.",
      "Recommencer chaque semaine pendant un mois : les œufs éclosent après le premier traitement.",
    ],
    prevention: "Inspecter et isoler deux semaines chaque nouvelle plante.",
    revoirJours: 7,
    isoler: true,
  },
  {
    id: "cochenilles-bouclier",
    nom: "Cochenilles à bouclier",
    genre: "ravageur",
    symptomes: ["carapaces", "collant", "feuilles_jaunes", "croissance_lente"],
    signes: "De petites bosses brunes, ovales, qui ne bougent pas, collées aux tiges et le long des nervures.",
    causes: "Arrivées avec une plante ; l'air sec et le manque d'inspection les laissent s'installer.",
    remedes: [
      "Isoler la plante.",
      "Gratter les carapaces avec l'ongle ou une vieille brosse à dents, puis essuyer avec un coton imbibé d'alcool.",
      "Pulvériser du savon noir dilué, ou de l'huile de neem, chaque semaine pendant un mois.",
    ],
    prevention: "Passer un chiffon humide sur les feuilles de temps en temps : on les voit tôt.",
    revoirJours: 7,
    isoler: true,
  },
  {
    id: "araignees-rouges",
    nom: "Araignées rouges (tétranyques)",
    genre: "ravageur",
    symptomes: ["toile", "taches_claires", "feuilles_jaunes", "chute", "bords_secs"],
    signes: "Des feuilles piquetées de points clairs, ternes ou argentées, et de fines toiles sous les feuilles.",
    causes: "L'air chaud et sec, surtout près d'un radiateur en hiver.",
    remedes: [
      "Isoler la plante.",
      "Doucher le feuillage à l'eau tiède, surtout le dessous des feuilles.",
      "Pulvériser du savon noir dilué tous les 4 à 5 jours pendant trois semaines.",
      "Remonter l'humidité de l'air autour (soucoupe de billes d'argile mouillées, plantes groupées).",
    ],
    prevention: "Éloigner les plantes des radiateurs et brumiser les espèces qui aiment l'air humide.",
    revoirJours: 5,
    isoler: true,
  },
  {
    id: "thrips",
    nom: "Thrips",
    genre: "ravageur",
    symptomes: ["taches_claires", "feuilles_enroulees", "taches_brunes", "croissance_lente"],
    signes: "Des plages argentées parsemées de points noirs, et de minuscules insectes allongés qui filent quand on souffle.",
    causes: "Arrivés de l'extérieur ou d'une autre plante ; l'air sec les favorise.",
    remedes: [
      "Isoler la plante.",
      "Doucher le feuillage, puis essuyer chaque feuille dessus et dessous.",
      "Pulvériser du savon noir dilué ou de l'huile de neem chaque semaine pendant un mois.",
      "Un piège jaune ou bleu englué près de la plante montre s'ils reviennent.",
    ],
    prevention: "Inspecter le dessous des feuilles à l'arrosage, isoler les nouvelles plantes.",
    revoirJours: 7,
    isoler: true,
  },
  {
    id: "pucerons",
    nom: "Pucerons",
    genre: "ravageur",
    symptomes: ["insectes_groupes", "collant", "feuilles_enroulees", "croissance_lente"],
    signes: "De petits insectes verts, noirs ou blancs groupés sur les pousses tendres et les boutons, des feuilles collantes.",
    causes: "Entrés par une fenêtre ouverte ou avec une plante, surtout au printemps.",
    remedes: [
      "Les chasser d'un jet d'eau ou les essuyer à la main.",
      "Pulvériser du savon noir dilué, deux ou trois fois à quelques jours d'écart.",
    ],
    prevention: "Ne pas trop donner d'engrais azoté : les pousses trop tendres les attirent.",
    revoirJours: 5,
    isoler: true,
  },
  {
    id: "aleurodes",
    nom: "Aleurodes (mouches blanches)",
    genre: "ravageur",
    symptomes: ["mouches_blanches", "collant", "feuilles_jaunes"],
    signes: "De minuscules mouches blanches qui s'envolent en nuage quand on touche la plante, des larves sous les feuilles.",
    causes: "L'air chaud et confiné ; elles viennent souvent d'une plante achetée.",
    remedes: [
      "Isoler la plante.",
      "Poser un piège jaune englué près d'elle.",
      "Pulvériser du savon noir dilué sous les feuilles chaque semaine pendant un mois.",
    ],
    prevention: "Aérer la pièce, inspecter les nouvelles plantes.",
    revoirJours: 7,
    isoler: true,
  },
  {
    id: "sciarides",
    nom: "Moucherons des terreaux (sciarides)",
    genre: "ravageur",
    symptomes: ["moucherons", "feuilles_jaunes", "croissance_lente"],
    signes: "De petits moucherons noirs qui volent autour du pot et courent sur la terre ; leurs larves vivent dans le terreau humide.",
    causes: "Un terreau qui reste humide en surface.",
    remedes: [
      "Laisser sécher les 3 premiers centimètres de terre entre deux arrosages.",
      "Poser un piège jaune englué planté dans le pot.",
      "Couvrir la terre d'une fine couche de sable ou de billes d'argile ; arroser par la soucoupe.",
    ],
    prevention: "Arroser à la demande (la vérification de Plantes) plutôt qu'à heure fixe.",
    revoirJours: 7,
    isoler: false,
  },
  {
    id: "oidium",
    nom: "Oïdium (blanc)",
    genre: "maladie",
    symptomes: ["poudre_blanche", "feuilles_jaunes", "feuilles_enroulees"],
    signes: "Un feutrage blanc comme de la farine sur les feuilles, qui s'essuie du doigt puis revient.",
    causes: "Un champignon : l'air confiné, des nuits fraîches et des journées chaudes, des feuilles serrées.",
    remedes: [
      "Isoler la plante et couper les feuilles les plus touchées (à la poubelle, pas au compost).",
      "Pulvériser une cuillère à café de bicarbonate de soude dans un litre d'eau, avec une goutte de savon, chaque semaine.",
      "Aérer la pièce et espacer les plantes.",
    ],
    prevention: "De l'air autour des plantes, l'arrosage sur la terre et pas sur les feuilles.",
    revoirJours: 7,
    isoler: true,
  },
  {
    id: "botrytis",
    nom: "Pourriture grise (botrytis)",
    genre: "maladie",
    symptomes: ["duvet_gris", "taches_brunes", "tige_molle"],
    signes: "Un duvet gris sur des parties molles et brunes, souvent sur les fleurs fanées et les feuilles abîmées.",
    causes: "Un champignon des atmosphères humides et confinées, qui entre par les tissus abîmés.",
    remedes: [
      "Couper toutes les parties touchées avec un outil propre, et les jeter.",
      "Ôter les fleurs fanées et les feuilles mortes tombées sur la terre.",
      "Aérer, espacer les arrosages et ne plus mouiller le feuillage.",
    ],
    prevention: "Nettoyer les fleurs fanées et ne pas laisser d'eau stagner sur les feuilles.",
    revoirJours: 5,
    isoler: true,
  },
  {
    id: "taches-foliaires",
    nom: "Taches des feuilles (champignon ou bactérie)",
    genre: "maladie",
    symptomes: ["taches_brunes", "feuilles_jaunes", "chute"],
    signes: "Des taches brunes ou noires, souvent cerclées de jaune, qui s'agrandissent d'une semaine à l'autre.",
    causes: "Un champignon ou une bactérie, favorisés par l'eau sur les feuilles et l'air confiné.",
    remedes: [
      "Isoler la plante et couper les feuilles tachées avec un outil propre.",
      "Arroser seulement la terre, le matin, et ne plus brumiser.",
      "Aérer ; si les taches gagnent encore, un fongicide à base de cuivre en suivant sa notice.",
    ],
    prevention: "Pas d'eau sur les feuilles le soir, de l'air autour des plantes.",
    revoirJours: 7,
    isoler: true,
  },
  {
    id: "pourriture-racines",
    nom: "Pourriture des racines ou du collet",
    genre: "maladie",
    symptomes: ["tige_molle", "odeur", "feuilles_molles", "feuilles_jaunes", "chute"],
    signes: "Une plante qui flétrit alors que la terre est humide, un collet mou et noir, des racines brunes et molles qui sentent mauvais.",
    causes: "Trop d'eau, un pot sans drainage ou une soucoupe pleine : les racines s'asphyxient et un champignon s'installe.",
    remedes: [
      "Dépoter et rincer les racines ; couper toutes celles qui sont brunes et molles avec un outil propre.",
      "Rempoter dans un terreau neuf et drainant, dans un pot propre percé, sans arroser pendant quelques jours.",
      "Si le collet est pourri, bouturer une partie saine : c'est souvent la seule façon de la sauver.",
      "Ensuite, arroser seulement quand Plantes le demande et vider la soucoupe.",
    ],
    prevention: "Un pot percé, une soucoupe vidée, un arrosage à la demande.",
    revoirJours: 7,
    isoler: false,
  },
  {
    id: "exces-eau",
    nom: "Excès d'arrosage",
    genre: "culture",
    symptomes: ["feuilles_jaunes", "feuilles_molles", "odeur", "moucherons", "chute"],
    signes: "Des feuilles du bas qui jaunissent et tombent, une terre toujours humide, parfois des moucherons.",
    causes: "Des arrosages trop rapprochés, trop d'eau à la fois, ou un pot qui ne s'égoutte pas.",
    remedes: [
      "Ne plus arroser avant que la terre ait séché sur quelques centimètres ; répondre « Encore humide » à la vérification.",
      "Vider la soucoupe ou le cache-pot après chaque arrosage.",
      "Si la terre sent mauvais ou si la tige mollit, voir « Pourriture des racines ».",
    ],
    prevention: "Les réponses aux vérifications de Plantes allongent l'intervalle quand la terre reste humide.",
    revoirJours: 7,
    isoler: false,
  },
  {
    id: "manque-eau",
    nom: "Manque d'eau",
    genre: "culture",
    symptomes: ["feuilles_molles", "terre_seche", "bords_secs", "feuilles_enroulees", "chute"],
    signes: "Une plante qui pend, une terre sèche qui se décolle du pot, des bords de feuilles qui sèchent.",
    causes: "Des arrosages trop espacés, un petit pot, la chaleur ou un radiateur proche.",
    remedes: [
      "Faire tremper le pot 20 minutes dans une bassine d'eau, puis le laisser s'égoutter.",
      "Couper les parties sèches.",
      "Répondre « Trop sec » à la vérification : Plantes rapproche les suivantes.",
    ],
    prevention: "Répondre à chaque vérification ; une plante qui boit tous les 3 jours est peut-être à l'étroit.",
    revoirJours: 3,
    isoler: false,
  },
  {
    id: "air-sec",
    nom: "Air trop sec",
    genre: "culture",
    symptomes: ["bords_secs", "taches_claires", "feuilles_enroulees"],
    signes: "Des pointes de feuilles brunes et sèches alors que l'arrosage est régulier, surtout en hiver.",
    causes: "Le chauffage : l'air d'un logement chauffé est souvent sous 40 % d'humidité.",
    remedes: [
      "Éloigner la plante des radiateurs.",
      "Poser le pot sur une soucoupe de billes d'argile mouillées (le fond du pot hors de l'eau), grouper les plantes.",
      "Couper les pointes sèches en suivant la forme de la feuille.",
    ],
    prevention: "Grouper les plantes tropicales loin des sources de chaleur.",
    revoirJours: 14,
    isoler: false,
  },
  {
    id: "coup-de-soleil",
    nom: "Coup de soleil",
    genre: "culture",
    symptomes: ["brulure", "taches_brunes", "taches_claires"],
    signes: "Des plaques sèches, blanchies ou brunes, sur les feuilles tournées vers la fenêtre.",
    causes: "Le soleil direct derrière une vitre, surtout l'été ou après un changement de place.",
    remedes: [
      "Reculer la plante de la fenêtre ou tamiser par un voilage.",
      "Laisser les feuilles marquées : elles ne reverdiront pas, mais nourrissent encore la plante ; ôter celles qui sont sèches.",
    ],
    prevention: "Habituer peu à peu une plante à plus de lumière.",
    revoirJours: 14,
    isoler: false,
  },
  {
    id: "manque-lumiere",
    nom: "Manque de lumière",
    genre: "culture",
    symptomes: ["etiolement", "croissance_lente", "feuilles_jaunes", "chute"],
    signes: "Des tiges qui s'allongent vers la fenêtre, des feuilles petites et pâles, les feuilles du bas qui tombent.",
    causes: "Une place trop sombre pour l'espèce, ou l'hiver.",
    remedes: [
      "Rapprocher la plante d'une fenêtre (sans soleil brûlant pour les espèces d'ombre) ou ajouter une lampe de culture.",
      "Tourner le pot d'un quart de tour chaque semaine.",
      "Arroser moins : une plante à l'ombre boit moins.",
    ],
    prevention: "Choisir la place selon la lumière de l'espèce (la fiche de la plante).",
    revoirJours: 21,
    isoler: false,
  },
  {
    id: "carence",
    nom: "Carence (manque d'engrais)",
    genre: "culture",
    symptomes: ["feuilles_jaunes", "croissance_lente", "taches_claires"],
    signes: "Des feuilles qui pâlissent ou jaunissent entre les nervures, une plante qui ne pousse plus au printemps.",
    causes: "Un terreau épuisé : plus d'un an sans engrais ni rempotage.",
    remedes: [
      "D'avril à septembre, un engrais pour plantes vertes dilué à la dose de la notice, toutes les deux à quatre semaines.",
      "Rempoter si la terre a plus de deux ou trois ans.",
    ],
    prevention: "De l'engrais pendant la saison de pousse, pas en hiver.",
    revoirJours: 21,
    isoler: false,
  },
  {
    id: "exces-engrais",
    nom: "Excès d'engrais ou de calcaire",
    genre: "culture",
    symptomes: ["croute_blanche", "bords_secs", "feuilles_jaunes"],
    signes: "Une croûte blanche sur la terre ou le bord du pot, des bouts de feuilles brûlés.",
    causes: "Trop d'engrais, ou une eau très calcaire qui laisse ses sels dans le terreau.",
    remedes: [
      "Gratter la croûte et la couche de terre du dessus.",
      "Rincer le terreau : faire couler une grande quantité d'eau à travers le pot, puis bien égoutter.",
      "Suspendre l'engrais un mois ; arroser à l'eau de pluie ou filtrée.",
    ],
    prevention: "L'engrais à la dose de la notice, jamais sur une terre sèche.",
    revoirJours: 14,
    isoler: false,
  },
  {
    id: "a-l-etroit",
    nom: "À l'étroit dans son pot",
    genre: "culture",
    symptomes: ["racines_dehors", "terre_seche", "croissance_lente", "feuilles_jaunes"],
    signes: "Des racines qui sortent par le trou ou tournent en rond, une terre qui sèche en deux jours.",
    causes: "Le pot est devenu trop petit pour la plante.",
    remedes: [
      "Rempoter dans un pot 2 à 4 cm plus large, de préférence au printemps (« Croissance et pot » sur la fiche).",
      "En attendant, arroser plus souvent, par trempage.",
    ],
    prevention: "Suivre le conseil de rempotage de la fiche.",
    revoirJours: 30,
    isoler: false,
  },
  {
    id: "choc",
    nom: "Choc (froid, courant d'air, déménagement)",
    genre: "culture",
    symptomes: ["chute", "feuilles_molles", "feuilles_jaunes", "taches_brunes"],
    signes: "Des feuilles qui tombent d'un coup, encore vertes ou jaunies, après un changement de place ou une nuit froide.",
    causes: "Un coup de froid (une fenêtre ouverte en hiver, sous 10 °C), un courant d'air, un changement de lumière.",
    remedes: [
      "Mettre la plante à l'abri des courants d'air et du froid, puis ne plus la déplacer.",
      "Arroser normalement, sans engrais, et attendre : elle refait des feuilles en quelques semaines.",
    ],
    prevention: "Pas de plante tropicale contre une vitre froide ni sur le passage d'une porte en hiver.",
    revoirJours: 14,
    isoler: false,
  },
];

/** @type {Map<string, Ailment>} */
const BY_ID = new Map(AILMENTS.map((a) => [a.id, a]));

/**
 * The ailment of an id, or null.
 * @param {string | null | undefined} id
 * @returns {Ailment | null}
 */
export function ailmentOf(id) {
  return (id && BY_ID.get(id)) || null;
}

/**
 * The ailments that fit the symptoms seen, the most likely first: those that share the most symptoms, then those whose
 * own symptoms are best covered (an ailment showing only what was seen comes before one that shows much more), then
 * the catalogue's order. Five at most; none when no symptom is given.
 * @param {string[]} seen symptom ids
 * @returns {{ ailment: Ailment, communs: string[], score: number }[]}
 */
export function suggestAilments(seen) {
  const set = new Set(seen.filter((s) => s in SYMPTOMS));
  if (!set.size) return [];
  return AILMENTS.map((ailment, order) => {
    const communs = ailment.symptomes.filter((s) => set.has(s));
    // the first symptom of an ailment is its most telling one: it weighs one more
    const weight = communs.length + (communs.includes(/** @type {string} */ (ailment.symptomes[0])) ? 1 : 0);
    return { ailment, communs, score: Math.round((weight / (ailment.symptomes.length + 1)) * 100) / 100, order };
  })
    .filter((x) => x.communs.length > 0)
    .sort((a, b) => b.communs.length - a.communs.length || b.score - a.score || a.order - b.order)
    .slice(0, 5)
    .map(({ ailment, communs, score }) => ({ ailment, communs, score }));
}

/**
 * The first re-check of a new episode: the ailment's days, a week for one out of the catalogue.
 * @param {string | null} mal
 * @param {string} today
 * @returns {string}
 */
export function firstRecheck(mal, today) {
  return addDays(today, ailmentOf(mal)?.revoirJours ?? RECHECK_DEFAULT);
}

/**
 * Whether an episode's re-check day has come.
 * @param {EpisodeState} e
 * @param {string} today
 * @returns {boolean}
 */
export function isRecheckDue(e, today) {
  return e.statut === "en cours" && e.revoir !== null && e.revoir <= today;
}

/**
 * How long an episode lasted, or has lasted until today, in days.
 * @param {EpisodeState} e
 * @param {string} today
 * @returns {number}
 */
export function episodeDays(e, today) {
  return Math.max(0, daysBetween(e.debut, e.fin ?? today));
}

/**
 * A plant's health from its episodes: how many are in progress, how many are to re-check today, the next re-check.
 * @param {(EpisodeState & { nom: string })[]} episodes
 * @param {string} today
 * @returns {PlantHealth}
 */
export function plantHealth(episodes, today) {
  const open = episodes.filter((e) => e.statut === "en cours");
  const days = open.map((e) => e.revoir).filter((d) => d !== null).sort();
  return {
    enCours: open.length,
    aRevoir: open.filter((e) => isRecheckDue(e, today)).length,
    revoir: days[0] ?? null,
    maux: open.map((e) => e.nom),
  };
}
