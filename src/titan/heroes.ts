// Heróis do modo Titãs: personagens próprios, cada um com um jeito de lutar e de pôr a cidade abaixo.
import { DEFAULT_LOOK, type Look } from '../fps/body';

export interface Ability { name: string; desc: string; cd: number }
export interface HeroDef {
  id: string; name: string; title: string; desc: string;
  look: Look;
  /** tamanho do boneco (0,6 = uma pessoa ao lado dos carros; o gigante é 4,2) */
  scale: number;
  fly: boolean;
  walk: number; run: number; flySpd: number; boost: number; jump: number;
  vigor: number;
  /** força dos golpes (dano e empurrão) */
  str: number;
  /** quanto resiste a ser arremessado (multiplica a massa) */
  heft: number;
  /** velocidade a partir da qual atravessa paredes (0 = sempre, andando) */
  plow: number;
  punchDur: number;
  /** cor do herói na interface */
  color: string;
  /** cor do brilho dos olhos / do poder */
  glow: number;
  power: Ability; special: Ability; dash: Ability;
  stats: [number, number, number, number];
}

const look = (o: Partial<Look>): Look => ({ ...DEFAULT_LOOK, camo: 0, armor: 0, helmet: 0, mask: 0, suit: 1, ...o });

export const HEROES: HeroDef[] = [
  {
    id: 'aurora', name: 'Aurora', title: 'A Sentinela',
    desc: 'Voa mais rápido que o som, soca como um trem e enxerga em brasa: o olhar dela corta concreto.',
    look: look({ skin: 0xc68a64, hair: 0x2a1d14, top: 0xd2cec4, pants: 0xd2cec4, trim: 0xd6a12c, glove: 0xd6a12c, boot: 0xd6a12c, emblem: 0xd6a12c, eyes: 0xff6a2a, gear: 0xd6a12c }),
    scale: 0.62, fly: true, walk: 15, run: 34, flySpd: 30, boost: 95, jump: 26,
    vigor: 150, str: 1, heft: 1, plow: 30, punchDur: 0.34, color: '#f0c24a', glow: 0xff5a1f,
    power: { name: 'Olhar ardente', desc: 'Segure: dois raios saem dos olhos e cortam tudo', cd: 0 },
    special: { name: 'Estrondo', desc: 'Palma com força: onda de choque que estilhaça vidros e arremessa', cd: 8 },
    dash: { name: 'Supersônico', desc: 'Voando: dispara com estrondo sônico', cd: 0 },
    stats: [0.75, 0.85, 0.7, 0.9],
  },
  {
    id: 'colosso', name: 'Colosso', title: 'O Gigante',
    desc: 'Um homem do tamanho de um prédio. Anda através das casas, pisa e o chão treme, arranca pedaços da cidade e arremessa.',
    look: look({ skin: 0x8c5e40, hair: 0x15110e, top: 0x2f4636, pants: 0x283a2e, trim: 0xb8823a, glove: 0x3a2a1c, boot: 0x2a2018, emblem: 0xc99040, eyes: 0xffc46a, gear: 0xb8823a }),
    scale: 4.2, fly: false, walk: 12, run: 21, flySpd: 0, boost: 0, jump: 34,
    vigor: 340, str: 2.3, heft: 9, plow: 0, punchDur: 0.62, color: '#7fbf7a', glow: 0xffb04a,
    power: { name: 'Pisão', desc: 'Pisa com tudo: o chão racha e quem está perto voa', cd: 5 },
    special: { name: 'Arremesso', desc: 'Arranca um pedaço do chão ou de um prédio e atira onde você mira', cd: 6 },
    dash: { name: 'Investida', desc: 'Corre em linha reta derrubando o que estiver na frente', cd: 6 },
    stats: [1, 0.3, 1, 0.45],
  },
  {
    id: 'corisco', name: 'Corisco', title: 'O Relâmpago',
    desc: 'Rápido demais para ver. Corre atravessando paredes, distribui dezenas de socos por segundo e chama raios do céu.',
    look: look({ skin: 0x9c6844, hair: 0x1a1412, top: 0x1c2340, pants: 0x1c2340, trim: 0x46e0ff, glove: 0x46e0ff, boot: 0x10131f, emblem: 0x46e0ff, eyes: 0x8af0ff, mask: 2, maskCol: 0x10131f, gear: 0x46e0ff }),
    scale: 0.56, fly: false, walk: 24, run: 78, flySpd: 0, boost: 0, jump: 30,
    vigor: 105, str: 0.62, heft: 0.8, plow: 34, punchDur: 0.13, color: '#46e0ff', glow: 0x6fe8ff,
    power: { name: 'Rajada', desc: 'Atravessa o inimigo num risco de luz, levando tudo junto', cd: 2.6 },
    special: { name: 'Tempestade', desc: 'Raios caem em volta de onde você mira', cd: 9 },
    dash: { name: 'Supervelocidade', desc: 'Segure para correr como um raio', cd: 0 },
    stats: [0.45, 1, 0.45, 0.8],
  },
  {
    id: 'brasa', name: 'Brasa', title: 'A Fornalha',
    desc: 'Voa num rastro de fogo. Atira bolas de fogo que explodem e incendeia tudo em volta quando perde a paciência.',
    look: look({ skin: 0xe0ac84, hair: 0x8a2a10, top: 0x1c1616, pants: 0x1c1616, trim: 0xff6a1a, glove: 0x2a1c18, boot: 0x2a1c18, emblem: 0xff7a22, eyes: 0xffa030, gear: 0xff6a1a }),
    scale: 0.6, fly: true, walk: 15, run: 30, flySpd: 26, boost: 70, jump: 24,
    vigor: 120, str: 0.75, heft: 0.9, plow: 34, punchDur: 0.3, color: '#ff7a2a', glow: 0xff7a22,
    power: { name: 'Bola de fogo', desc: 'Atira uma bola de fogo que explode onde bater', cd: 0.55 },
    special: { name: 'Erupção', desc: 'Explode em chamas em volta de si', cd: 9 },
    dash: { name: 'Propulsão', desc: 'Voando: acelera num rastro de fogo', cd: 0 },
    stats: [0.6, 0.75, 0.6, 1],
  },
];
export const heroById = (id: string) => HEROES.find((h) => h.id === id) ?? HEROES[0];
