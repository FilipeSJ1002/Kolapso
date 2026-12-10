# Kolapso

Jogo de voxels no navegador em que tudo quebra: prédios desabam andar por andar, pontes arrebentam e os corpos também se desfazem.

**Jogar:** https://filipesj1002.github.io/Kolapso/

## Modos

- **Titãs**: super-heróis brigando no meio da cidade. Cada soco derruba um prédio. Contra bots, online com amigos, em tela dividida no mesmo computador ou no modo **Livre**, só destruindo.
- **Combate**: tiro em primeira pessoa numa cidade em ruínas, à noite. Não há barra de vida: o corpo avisa. Contra bots ou online.
- **Destruição**: mapas de cubinhos (ilha, floresta, cidade grande, ponte, Londres, Paris) para destruir com marreta, bombas, canhão, fogo, tornado, terremoto e tsunami.

## Controle

Dá para jogar tudo com controle (Xbox, PlayStation e parecidos): é só ligar e apertar um botão. Os menus andam pelo direcional, e a ajuda (**Opções › Controles**) mostra os botões de cada modo. A **tela dividida** dos Titãs usa um controle para o jogador 2; com dois controles, cada um usa o seu.

## Online

Não precisa de conta. Em **Titãs › Jogar online** ou **Combate › Jogar online**, alguém cria a sala e os outros entram pela lista ou pelo código de 5 letras. Os navegadores se ligam direto uns aos outros (WebRTC); servidores públicos só ajudam a se encontrarem. Em redes muito fechadas (algumas empresas, escolas e dados móveis) a ligação direta pode não sair.

## Rodar no computador

Precisa do [Node.js](https://nodejs.org) 22 ou mais novo.

```bash
npm install
npm run dev
```

Abra o endereço que aparecer (normalmente http://127.0.0.1:5173). Para montar a versão final: `npm run build` (sai na pasta `dist`).

Cada envio para a branch `main` publica o jogo sozinho no GitHub Pages.

## Feito com

TypeScript, [Three.js](https://threejs.org), [Vite](https://vite.dev) e [Trystero](https://github.com/dmotz/trystero).
