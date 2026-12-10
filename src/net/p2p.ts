// Conexão direta entre navegadores (WebRTC). Os jogadores se acham por servidores públicos de
// mensagens e depois conversam direto, sem servidor do jogo e sem conta. Em redes muito fechadas
// (algumas empresas, escolas e dados móveis) a ligação direta pode não sair.
import { joinRoom } from 'trystero';
import type { Wire } from './room';

// ?relay=wss://... troca os servidores de encontro (para testes)
const relay = new URLSearchParams(location.search).get('relay');
const CFG = relay ? { appId: 'kolapso-online-1', relayConfig: { urls: [relay] } } : { appId: 'kolapso-online-1' };

export function p2pWire(name: string): Wire {
  const room = joinRoom(CFG, name);
  const act = room.makeAction<Record<string, any>>('p');
  return {
    send(m, to) { void act.send(m, to ? { target: to } : undefined).catch(() => {}); },
    listen(h) {
      act.onMessage((d, c) => h.msg(d, c.peerId));
      room.onPeerJoin((c) => h.join(c.peerId));
      room.onPeerLeave((c) => h.leave(c.peerId));
    },
    close() { void room.leave().catch(() => {}); },
  };
}
