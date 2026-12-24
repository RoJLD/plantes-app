// The prototype's five examples (SPEC §2), seeded into a new household and marked as samples: « Effacer les exemples »
// removes them. Dates are counted back from the household's today.
import type { Light, PotMaterial } from "../core/care.js";
import type { Stage } from "../core/growth.js";

export interface Sample {
  nom: string;
  espece: string;
  latin: string;
  piece: string;
  lumiere: Light;
  pot: { d: number; mat: PotMaterial; drain: boolean };
  interval: number;
  /** Days since its last watering. */
  ago: number;
  toxique: boolean;
  conseil: string;
  calibration?: { poidsSec: number; poidsPlein: number; pesee: number };
  /** Its stage and size (SPEC §3.8): Lyra has outgrown its pot, Lianne is a young plant due its yearly repotting. */
  stade: Stage;
  hauteur: number;
  /** Days since its last repotting; none: unknown. */
  rempoteAgo?: number;
}

export const SAMPLES: readonly Sample[] = [
  {
    nom: "Gérard", espece: "Monstera", latin: "Monstera deliciosa", piece: "Salon", lumiere: "moyenne",
    pot: { d: 21, mat: "plastique", drain: true }, interval: 8, ago: 8, toxique: true,
    conseil: "Essuie ses grandes feuilles une fois par mois pour qu’elles captent mieux la lumière.",
    calibration: { poidsSec: 2900, poidsPlein: 3650, pesee: 3040 },
    stade: "adulte", hauteur: 60, rempoteAgo: 400,
  },
  {
    nom: "Lianne", espece: "Pothos", latin: "Epipremnum aureum", piece: "Cuisine", lumiere: "moyenne",
    pot: { d: 14, mat: "céramique", drain: true }, interval: 7, ago: 3, toxique: true,
    conseil: "Tolère l’oubli : les feuilles qui tombent signalent la soif.",
    stade: "jeune", hauteur: 25, rempoteAgo: 420,
  },
  {
    // The prototype marked every example toxic; calathea is not toxic to cats and dogs.
    nom: "Zébra", espece: "Calathea", latin: "Goeppertia orbifolia", piece: "Chambre", lumiere: "faible",
    pot: { d: 15, mat: "plastique", drain: true }, interval: 6, ago: 6, toxique: false,
    conseil: "Préfère une eau peu calcaire et un air humide.",
    stade: "adulte", hauteur: 35,
  },
  {
    nom: "Sabre", espece: "Sansevieria", latin: "Dracaena trifasciata", piece: "Bureau", lumiere: "faible",
    pot: { d: 17, mat: "terre cuite", drain: true }, interval: 18, ago: 12, toxique: true,
    conseil: "Attendre que la terre soit sèche sur toute la hauteur.",
    // 3.5 times its pot, under the 4 a slow species that likes a snug pot takes: no advice
    stade: "adulte", hauteur: 60, rempoteAgo: 700,
  },
  {
    nom: "Lyra", espece: "Ficus lyrata", latin: "Ficus lyrata", piece: "Salon", lumiere: "forte",
    pot: { d: 24, mat: "plastique", drain: true }, interval: 9, ago: 5, toxique: true,
    conseil: "Ne pas la déplacer : elle perd ses feuilles au changement.",
    stade: "adulte", hauteur: 95,
  },
];
