// Conquistas: pequenos marcos que aparecem como medalhinhas enquanto você destrói.
import { store } from './store';
export interface Ach { id: string; name: string; desc: string }

export const ACHS: Ach[] = [
  { id: 'primeiro', name: 'Primeiro farelo', desc: 'Quebrar o primeiro pedacinho' },
  { id: 'mil', name: 'Mil pedacinhos', desc: 'Soltar 1.000 pedacinhos' },
  { id: 'dezmil', name: 'Dez mil', desc: 'Soltar 10.000 pedacinhos' },
  { id: 'cemmil', name: 'Cem mil', desc: 'Soltar 100.000 pedacinhos' },
  { id: 'madeira', name: 'Madeira!', desc: 'Derrubar uma árvore inteira' },
  { id: 'desabou', name: 'Desabou!', desc: 'Fazer um pedaço enorme despencar' },
  { id: 'farol', name: 'Adeus, farol', desc: 'Derrubar o farol' },
  { id: 'castelo', name: 'Maré alta', desc: 'Desmanchar o castelo de areia' },
  { id: 'domino', name: 'Efeito dominó', desc: 'Derrubar quase todos os dominós da fazenda' },
  { id: 'estufa', name: 'Vidraceiro', desc: 'Quebrar metade do vidro da estufa' },
  { id: 'fogareu', name: 'Fogaréu', desc: 'Ter 600 pedacinhos pegando fogo ao mesmo tempo' },
  { id: 'enxurrada', name: 'Enxurrada', desc: 'Soltar um monte de água de uma vez' },
  { id: 'mergulho', name: 'Mergulho', desc: 'Voar para dentro da água' },
  { id: 'toupeira', name: 'Toupeira', desc: 'Juntar 2.000 pedacinhos na pá' },
  { id: 'construtor', name: 'Mestre de obras', desc: 'Colocar 300 blocos' },
  { id: 'coruja', name: 'Coruja', desc: 'Ver a ilha de noite' },
  { id: 'cinema', name: 'Cena de cinema', desc: 'Explodir algo em câmera lenta' },
  { id: 'dinossauros', name: 'Pobres dinossauros', desc: 'Chamar uma chuva de meteoros' },
  { id: 'voa', name: 'Voa, galinha!', desc: 'Lançar um bichinho pelos ares (ele cai tontinho, mas inteiro)' },
  { id: 'strike', name: 'Strike!', desc: 'Lançar 5 bichinhos de uma vez' },
  { id: 'tostado', name: 'Tostadinho', desc: 'Chamuscar um bichinho (água resolve)' },
  { id: 'trator', name: 'Trator', desc: 'Derrubar 500 pedacinhos com o caminhãozinho' },
  { id: 'rampa', name: 'Rampa!', desc: 'Voar mais de 2 segundos com o caminhãozinho' },
  { id: 'duasvezes', name: 'Duas vezes no mesmo lugar', desc: 'Fazer um raio cair duas vezes no mesmo lugar' },
  { id: 'horizonte', name: 'Horizonte de eventos', desc: 'Deixar um buraco negro engolir 3.000 pedacinhos' },
  { id: 'redemoinho', name: 'Decolagem', desc: 'Ver um tornado levantar um carro lá no alto' },
  { id: 'terremoto', name: 'Escala Richter', desc: 'Derrubar um prédio inteiro com um terremoto' },
  { id: 'maremoto', name: 'Maré alta', desc: 'Deixar um tsunami atravessar o mapa de ponta a ponta' },
  { id: 'demolidor', name: 'Demolidor', desc: 'Acertar algo com a bola de demolição bem rápido' },
  { id: 'ponte', name: 'Cabo de guerra', desc: 'Arrebentar um cabo da ponte vermelha' },
  { id: 'torre', name: 'Torre abaixo', desc: 'Cortar as duas pernas de uma torre da ponte' },
  { id: 'naufragio', name: 'Naufrágio', desc: 'Afundar um barco' },
  { id: 'predio', name: 'Implosão', desc: 'Derrubar um prédio da cidade grande' },
  { id: 'arranha', name: 'Arranha-chão', desc: 'Derrubar um arranha-céu de 20 andares ou mais' },
  { id: 'tombo', name: 'Lá vai!', desc: 'Fazer um prédio tombar de lado' },
  { id: 'cascata', name: 'Efeito cascata', desc: 'Fazer um prédio cair logo depois de outro' },
  { id: 'fantasma', name: 'Cidade fantasma', desc: 'Não deixar nenhum prédio alto de pé na cidade grande' },
  { id: 'rebobinar', name: 'De volta ao começo', desc: 'Rebobinar o mapa inteiro e ver tudo se remontar' },
  { id: 'restauro', name: 'Restaurador', desc: 'Remontar 5.000 pedacinhos com a ferramenta Restaurar' },
];

export class Achievements {
  got = new Set<string>();
  onUnlock: ((a: Ach) => void) | null = null;
  onSync: (() => void) | null = null;

  constructor() {
    const saved = store.get<string[]>('conquistas');
    if (Array.isArray(saved)) for (const id of saved) this.got.add(id);
    // conquistas de outro aparelho entram sem festa (já foram comemoradas lá)
    store.merge.push((remote) => {
      const r = remote.conquistas;
      if (!Array.isArray(r)) return;
      let add = 0;
      for (const id of r) if (typeof id === 'string' && ACHS.some((a) => a.id === id) && !this.got.has(id)) { this.got.add(id); add++; }
      if (add) { store.set('conquistas', [...this.got]); this.onSync?.(); }
    });
  }

  unlock(id: string) {
    if (this.got.has(id)) return;
    const a = ACHS.find((x) => x.id === id);
    if (!a) return;
    this.got.add(id);
    store.set('conquistas', [...this.got]);
    this.onUnlock?.(a);
  }
}
