// Modo história dos Titãs: cinco capítulos curtos. Cada um tem conversa antes, uma luta
// (que também ensina um controle novo) e conversa depois. O progresso fica salvo.
import type { DuelCfg } from './duel';

/** fala: quem fala (id do herói ou '' para o narrador) e o texto */
export type Line = [string, string];
export interface Chapter {
  title: string; sub: string;
  cfg: Partial<DuelCfg> & { map: string; hero: string; mode: DuelCfg['mode'] };
  /** vidas dos adversários (o jogador usa `cfg.lives`) */
  foeLives: number;
  intro: Line[]; outro: Line[];
  /** dica de controle que aparece no começo da luta */
  tip: string;
}

export const CHAPTERS: Chapter[] = [
  {
    title: 'O Recruta', sub: 'Capítulo 1',
    cfg: { map: 'ilha', hero: 'aurora', mode: 'ffa', foes: 1, foeIds: ['corisco'], allies: 0, lives: 3, diff: 0 },
    foeLives: 1,
    intro: [
      ['', 'Uma ilha tranquila. Pela primeira vez em semanas, nada pegando fogo.'],
      ['corisco', 'Então você é a tal Sentinela? Dizem que é a mais rápida do mundo.'],
      ['aurora', 'Dizem muita coisa. Você veio conversar ou veio correr?'],
      ['corisco', 'Vim ver se você aguenta um treino de verdade. Se ganhar, eu conto o que vi na cidade ontem à noite.'],
    ],
    outro: [
      ['corisco', 'Tá bom, tá bom! Você é boa mesmo.'],
      ['aurora', 'Agora fala. O que você viu?'],
      ['corisco', 'Uma luz vermelha no céu. E a Brasa… ela não estava normal. Falava sozinha, os olhos brilhando.'],
      ['aurora', 'Então é isso que estão chamando de Kolapso.'],
    ],
    tip: 'Clique para socar · cliques rápidos viram combo · segure para carregar',
  },
  {
    title: 'Fogo nos Bulevares', sub: 'Capítulo 2',
    cfg: { map: 'paris', hero: 'aurora', mode: 'ffa', foes: 1, foeIds: ['brasa'], allies: 0, lives: 3, diff: 0 },
    foeLives: 2,
    intro: [
      ['', 'Os cafés estão vazios. As árvores dos bulevares começaram a queimar.'],
      ['brasa', 'Fica longe, Aurora! Tem alguma coisa na minha cabeça… ela quer que tudo queime!'],
      ['aurora', 'Eu sei que você está aí dentro. Vou te tirar disso, nem que seja na marra.'],
      ['brasa', 'Então vem. Mas eu não respondo pelo que essas mãos fazem.'],
    ],
    outro: [
      ['brasa', 'Ai… minha cabeça. Aurora? O que eu fiz?'],
      ['aurora', 'Nada que a gente não conserte. Você lembra de onde veio aquela voz?'],
      ['brasa', 'Da ponte. Tinha alguém enorme lá, parado, olhando para o mar. Parecia uma montanha.'],
      ['aurora', 'Colosso. Se pegaram até ele, a coisa é pior do que eu pensava.'],
    ],
    tip: 'E agarra o inimigo, carros ou um pedaço de prédio · E de novo arremessa',
  },
  {
    title: 'O Gigante da Ponte', sub: 'Capítulo 3',
    cfg: { map: 'ponte', hero: 'aurora', mode: 'teams', foes: 1, foeIds: ['colosso'], allies: 1, allyIds: ['corisco'], lives: 3, diff: 1 },
    foeLives: 2,
    intro: [
      ['', 'A ponte vermelha balança a cada passo do gigante.'],
      ['corisco', 'Eu vim junto. Não vou deixar você enfrentar aquilo sozinha.'],
      ['colosso', 'PEQUENOS. VOCÊS NÃO ENTENDEM. A CIDADE PRECISA CAIR PARA NASCER DE NOVO.'],
      ['aurora', 'Essa não é a sua voz, grandão. Corisco, pela esquerda. Eu vou por cima.'],
    ],
    outro: [
      ['colosso', 'Aurora… eu ouvi tudo, mas não conseguia parar. Ele estava dentro de mim.'],
      ['aurora', 'Ele quem?'],
      ['colosso', 'O vermelho. O que não sente dor. Ele é o coração do Kolapso. Está no centro da cidade grande.'],
      ['corisco', 'Rubro…'],
    ],
    tip: 'Q e clique direito: poderes · Shift: investida · F: voar',
  },
  {
    title: 'Sangue Quente', sub: 'Capítulo 4',
    cfg: { map: 'cidade', hero: 'aurora', mode: 'ffa', foes: 1, foeIds: ['rubro'], allies: 0, lives: 3, diff: 1 },
    foeLives: 2,
    intro: [
      ['', 'No meio dos arranha-céus, a luz vermelha pulsa como um coração.'],
      ['rubro', 'Sentinela. Veio sozinha? Que coragem bonita… e burra.'],
      ['aurora', 'Os outros já estão livres. Só falta você.'],
      ['rubro', 'Livre? Eu nunca estive tão livre. Sem dor, sem medo. Venha sentir também!'],
    ],
    outro: [
      ['rubro', 'Ha… você bate forte. Mas isso foi só o aquecimento.'],
      ['', 'A luz vermelha cresce. Colosso, confuso, caminha de volta na direção dela.'],
      ['aurora', 'Não! Ele está puxando o Colosso de novo!'],
      ['brasa', 'Aurora! Estamos chegando. Dessa vez, todo mundo junto.'],
    ],
    tip: 'Bater enche a barra dourada · cheia, aperte R para o golpe final',
  },
  {
    title: 'Kolapso', sub: 'Capítulo final',
    cfg: { map: 'cidade', hero: 'aurora', mode: 'teams', foes: 2, foeIds: ['rubro', 'colosso'], allies: 2, allyIds: ['corisco', 'brasa'], lives: 3, diff: 2 },
    foeLives: 2,
    intro: [
      ['', 'A cidade inteira treme. É agora ou nunca.'],
      ['rubro', 'Olha só, a turma toda. Vão derrubar a cidade inteira para me parar?'],
      ['aurora', 'Se for preciso, a gente reconstrói. Você, a gente traz de volta.'],
      ['corisco', 'Eu cuido do grandão!'],
      ['brasa', 'E eu esquento as coisas pra ele.'],
    ],
    outro: [
      ['', 'A luz vermelha se apaga. O silêncio volta à cidade, devagar.'],
      ['rubro', '…Aurora? Eu… a cidade… fui eu?'],
      ['aurora', 'Foi o Kolapso. Agora acabou.'],
      ['colosso', 'A gente reconstrói. Eu carrego os prédios.'],
      ['corisco', 'E eu busco o café. Bem rápido.'],
      ['', 'Fim. Obrigado por jogar Kolapso.'],
    ],
    tip: 'Equipe: seus aliados lutam junto · use tudo o que aprendeu',
  },
];

export const STORY_KEY = 'titanStory';
