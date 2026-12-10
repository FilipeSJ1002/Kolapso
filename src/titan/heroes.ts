// Heróis do modo Titãs: personagens próprios, cada um com um jeito de lutar e de pôr a cidade abaixo.
import { DEFAULT_LOOK, type Look } from '../fps/body';

export interface Ability { name: string; desc: string; cd: number }
export interface HeroDef {
  id: string; name: string; title: string; desc: string;
  look: Look;
  /** cor da capa (sem capa se faltar) */
  cape?: number;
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
  /** golpe final (barra cheia) */
  fin: string;
  /** chefe: mais forte que todos; dá para jogar com ele contra todos os titãs */
  boss?: boolean;
  stats: [number, number, number, number];
}

const look = (o: Partial<Look>): Look => ({ ...DEFAULT_LOOK, camo: 0, armor: 0, helmet: 0, mask: 0, suit: 1, ...o });

export const HEROES: HeroDef[] = [
  {
    id: 'aurora', fin: 'Alvorada', name: 'Aurora', title: 'A Sentinela',
    desc: 'Voa mais rápido que o som, soca como um trem e enxerga em brasa: o olhar dela corta concreto.',
    look: look({ skin: 0xc68a64, hair: 0x2a1d14, top: 0xd2cec4, pants: 0xd2cec4, trim: 0xd6a12c, glove: 0xd6a12c, boot: 0xd6a12c, emblem: 0xd6a12c, eyes: 0xff6a2a, gear: 0xd6a12c, hairStyle: 1, build: 3, sigil: 4, tiara: 1 }),
    cape: 0xb3261e,
    scale: 0.62, fly: true, walk: 15, run: 34, flySpd: 30, boost: 95, jump: 26,
    vigor: 150, str: 1, heft: 1, plow: 30, punchDur: 0.34, color: '#f0c24a', glow: 0xff5a1f,
    power: { name: 'Olhar ardente', desc: 'Segure: dois raios saem dos olhos e cortam tudo', cd: 0 },
    special: { name: 'Estrondo', desc: 'Palma com força: onda de choque que estilhaça vidros e arremessa', cd: 8 },
    dash: { name: 'Supersônico', desc: 'Voando: dispara com estrondo sônico', cd: 0 },
    stats: [0.75, 0.85, 0.7, 0.9],
  },
  {
    id: 'colosso', fin: 'Queda da Montanha', name: 'Colosso', title: 'O Gigante',
    desc: 'Um homem do tamanho de um prédio. Anda através das casas, pisa e o chão treme, arranca pedaços da cidade e arremessa.',
    look: look({ skin: 0x8c5e40, hair: 0x15110e, top: 0x2f4636, pants: 0x283a2e, trim: 0xb8823a, glove: 0x3a2a1c, boot: 0x2a2018, emblem: 0xc99040, eyes: 0xffc46a, gear: 0xb8823a, build: 1, muscle: 1, sigil: 3 }),
    scale: 4.2, fly: false, walk: 12, run: 21, flySpd: 0, boost: 0, jump: 34,
    vigor: 340, str: 2.3, heft: 9, plow: 0, punchDur: 0.62, color: '#7fbf7a', glow: 0xffb04a,
    power: { name: 'Pisão', desc: 'Pisa com tudo: o chão racha e quem está perto voa', cd: 5 },
    special: { name: 'Arremesso', desc: 'Arranca um pedaço do chão ou de um prédio e atira onde você mira', cd: 6 },
    dash: { name: 'Investida', desc: 'Corre em linha reta derrubando o que estiver na frente', cd: 6 },
    stats: [1, 0.3, 1, 0.45],
  },
  {
    id: 'corisco', fin: 'Mil Relâmpagos', name: 'Corisco', title: 'O Relâmpago',
    desc: 'Rápido demais para ver. Corre atravessando paredes, distribui dezenas de socos por segundo e chama raios do céu.',
    look: look({ skin: 0x9c6844, hair: 0x1a1412, top: 0x1c2340, pants: 0x1c2340, trim: 0x46e0ff, glove: 0x46e0ff, boot: 0x10131f, emblem: 0x46e0ff, eyes: 0x8af0ff, mask: 2, maskCol: 0x10131f, gear: 0x46e0ff, build: 1, sigil: 1 }),
    scale: 0.56, fly: false, walk: 24, run: 78, flySpd: 0, boost: 0, jump: 30,
    vigor: 105, str: 0.62, heft: 0.8, plow: 34, punchDur: 0.13, color: '#46e0ff', glow: 0x6fe8ff,
    power: { name: 'Rajada', desc: 'Atravessa o inimigo num risco de luz, levando tudo junto', cd: 2.6 },
    special: { name: 'Tempestade', desc: 'Raios caem em volta de onde você mira', cd: 9 },
    dash: { name: 'Supervelocidade', desc: 'Segure para correr como um raio', cd: 0 },
    stats: [0.45, 1, 0.45, 0.8],
  },
  {
    id: 'brasa', fin: 'Supernova', name: 'Brasa', title: 'A Fornalha',
    desc: 'Voa num rastro de fogo. Atira bolas de fogo que explodem e incendeia tudo em volta quando perde a paciência.',
    look: look({ skin: 0xe0ac84, hair: 0x8a2a10, top: 0x1c1616, pants: 0x1c1616, trim: 0xff6a1a, glove: 0x2a1c18, boot: 0x2a1c18, emblem: 0xff7a22, eyes: 0xffa030, gear: 0xff6a1a, hairStyle: 1, build: 3, sigil: 2 }),
    scale: 0.6, fly: true, walk: 15, run: 30, flySpd: 26, boost: 70, jump: 24,
    vigor: 120, str: 0.75, heft: 0.9, plow: 34, punchDur: 0.3, color: '#ff7a2a', glow: 0xff7a22,
    power: { name: 'Bola de fogo', desc: 'Atira uma bola de fogo que explode onde bater', cd: 0.55 },
    special: { name: 'Erupção', desc: 'Explode em chamas em volta de si', cd: 9 },
    dash: { name: 'Propulsão', desc: 'Voando: acelera num rastro de fogo', cd: 0 },
    stats: [0.6, 0.75, 0.6, 1],
  },
  {
    id: 'rubro', fin: 'Fúria Sem Fim', name: 'Rubro', title: 'A Fúria',
    desc: 'Um brutamontes de pele em brasa. Quanto mais apanha, mais forte bate: salta quarteirões inteiros e cai como uma bomba.',
    look: look({ skin: 0xb8382c, hair: 0x170d0a, top: 0xb8382c, pants: 0x2c313d, glove: 0xb8382c, boot: 0xb8382c, gear: 0x4a3020, eyes: 0xffd23a, suit: 0, muscle: 1, torn: 1, build: 2 }),
    scale: 1.55, fly: false, walk: 14, run: 30, flySpd: 0, boost: 0, jump: 34,
    vigor: 230, str: 1.6, heft: 3, plow: 14, punchDur: 0.42, color: '#e2483a', glow: 0xff3a1a,
    power: { name: 'Salto-bomba', desc: 'Salta até onde você mira e cai abrindo uma cratera', cd: 5 },
    special: { name: 'Fúria', desc: 'Grita, empurra quem está perto e fica mais forte, mais rápido e mais duro por 7 s', cd: 16 },
    dash: { name: 'Ombrada', desc: 'Dispara de ombro derrubando quem e o que estiver na frente', cd: 5 },
    stats: [0.9, 0.5, 0.85, 0.7],
  },
];
/** O chefe final: a cidade desabada com vontade própria. */
export const BOSSES: HeroDef[] = [
  {
    id: 'kolapso', fin: 'Colapso Total', name: 'Kolapso', title: 'O Fim da Cidade', boss: true,
    desc: 'Tudo o que caiu na cidade, montado num corpo só. Pedra negra em brasa, punhos do tamanho de carros e um anel de destroços em volta.',
    look: look({ skin: 0x16121b, top: 0x16121b, pants: 0x16121b, eyes: 0xff3a1a, suit: 0, build: 2, muscle: 1 }),
    scale: 7.8, fly: true, walk: 11, run: 20, flySpd: 17, boost: 34, jump: 30,
    vigor: 2600, str: 2.6, heft: 16, plow: 0, punchDur: 0.66, color: '#ff3a2a', glow: 0xff2a1a,
    power: { name: 'Chuva de destroços', desc: 'Pedras em brasa caem onde você mira', cd: 5 },
    special: { name: 'Onda de colapso', desc: 'Explode tudo em volta', cd: 6 },
    dash: { name: 'Gravidade', desc: 'Puxa todos para perto e explode', cd: 12 },
    stats: [1, 0.4, 1, 1],
  },
];
export const heroById = (id: string) => HEROES.find((h) => h.id === id) ?? BOSSES.find((h) => h.id === id) ?? HEROES[0];
