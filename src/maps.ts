// Mapas: cada um tem seu gerador, horário, neblina e se tem bichinhos.
import type { World } from './world';
import { generate, type GenResult } from './gen';
import { generateTown } from './gen_town';
import { generateForest } from './gen_forest';
import { generateBridge } from './gen_bridge';
import { generateCity } from './gen_city';
import { generateLondon } from './gen_london';
import { generateParis } from './gen_paris';
import { generateTrack, generateRace } from './gen_track';
import { generateShort, generateDirt, generateEight } from './gen_circuits';

export type Mode = 'sandbox' | 'combat';

export interface MapDef {
  id: string;
  name: string;
  desc: string;
  mode: Mode;
  /** Ainda não feito: aparece no menu como "em breve". */
  soon?: boolean;
  /** ícone de linha (ui.ts) para o cartão do mapa */
  icon?: string;
  gen: (w: World, seed: number) => GenResult;
  tod: number;
  fog: [number, number];
  critters: boolean;
  /** ar do mapa: densidade da neblina/bruma (1 = normal) */
  haze?: number;
  /** noite mais fechada (0–1): menos luar e menos céu */
  dark?: number;
  /** neblina comum quando a luz volumétrica está ligada (a de perto vem do ar) */
  fogVol?: [number, number];
  /** abre direto numa corrida (pista oval com adversários) */
  race?: boolean;
}

const soon = (id: string, name: string, desc: string, icon: string): MapDef => ({ id, name, desc, icon, mode: 'sandbox', soon: true, gen: generate, tod: 0, fog: [380, 1600], critters: true });

export const MAPS: MapDef[] = [
  { id: 'ilha', name: 'Ilha', desc: 'Vila, farol, fazenda e bichinhos numa ilhinha no meio do mar', icon: 'island', mode: 'sandbox', gen: generate, tod: 0, fog: [380, 1600], critters: true },
  { id: 'floresta', name: 'Floresta', desc: 'Sequoias gigantes, cabanas de tronco, serraria e um rio manso', icon: 'forest', mode: 'sandbox', gen: generateForest, tod: 0, fog: [300, 1400], critters: true, haze: 1.7 },
  { id: 'cidade', name: 'Cidade grande', desc: 'Arranha-céus enormes para derrubar andar por andar', icon: 'city', mode: 'sandbox', gen: generateCity, tod: 0, fog: [360, 1500], critters: true, haze: 1.25 },
  { id: 'ponte', name: 'Ponte vermelha', desc: 'Uma ponte pênsil gigante sobre o mar, com barcos passando por baixo', icon: 'bridge', mode: 'sandbox', gen: generateBridge, tod: 0, fog: [420, 1700], critters: true, haze: 1.35 },
  { id: 'londres', name: 'Londres', desc: 'Torre do relógio com a hora certa, o Parlamento, a roda-gigante e ônibus de dois andares', icon: 'london', mode: 'sandbox', gen: generateLondon, tod: 0, fog: [380, 1500], critters: true, haze: 1.7 },
  { id: 'paris', name: 'Paris', desc: 'A torre de ferro, o Sena com barcos de passeio, cafés, bulevares e jardins', icon: 'paris', mode: 'sandbox', gen: generateParis, tod: 0, fog: [400, 1600], critters: true, haze: 1.45 },
  { id: 'pista', name: 'Pista', desc: 'Oval de corrida com curvas inclinadas, muro e alambrado, boxes cheios de carros e um pátio de rampas para saltar, capotar e amassar', icon: 'track', mode: 'sandbox', gen: generateTrack, tod: 0, fog: [400, 1600], critters: false, haze: 1.2 },
  { id: 'corrida', name: 'Corrida', desc: 'Doze carros no oval, largada dois a dois, 6 voltas: encosta, roda, capota, pega fogo e explode', icon: 'flag', mode: 'sandbox', gen: generateRace, race: true, tod: 0, fog: [400, 1600], critters: false, haze: 1.2 },
  { id: 'curto', name: 'Oval curto', desc: 'Pista pequena e muito inclinada: 12 carros colados, 10 voltas, bate-e-volta o tempo todo', icon: 'flag', mode: 'sandbox', gen: generateShort, race: true, tod: 0, fog: [400, 1600], critters: false, haze: 1.2 },
  { id: 'terra', name: 'Terra', desc: 'Chão batido cheio de curvas, buracos, poças de lama que escorregam e barreiras de pneu e feno', icon: 'flag', mode: 'sandbox', gen: generateDirt, race: true, tod: 0, fog: [380, 1500], critters: false, haze: 1.5 },
  { id: 'oito', name: 'Oito', desc: 'Pista em forma de oito: os carros se cruzam no meio a cada volta', icon: 'flag', mode: 'sandbox', gen: generateEight, race: true, tod: 0, fog: [400, 1600], critters: false, haze: 1.2 },
  soon('gigante', 'Gigante', 'Um gigante de voxels deitado: pele, carne e osso', 'giant'),
  { id: 'ruinas', name: 'Cidade em ruínas', desc: 'Noite fechada, neblina e tudo destrutível', icon: 'ruins', mode: 'combat', gen: generateTown, tod: 4, fog: [4, 118], critters: false, fogVol: [50, 215], dark: 1 },
];

export const mapById = (id: string) => MAPS.find((m) => m.id === id) ?? MAPS[0];
