# Kolapso

Jogo de voxels no navegador em que tudo quebra: prédios desabam andar por andar, pontes arrebentam e os corpos também se desfazem.

**Jogar:** https://filipesj1002.github.io/Kolapso/

## Modos

- **Titãs**: super-heróis brigando no meio da cidade. Cada soco derruba um prédio. Contra bots ou online com amigos.
- **Combate**: tiro em primeira pessoa numa cidade em ruínas, à noite. Não há barra de vida: o corpo avisa. Contra bots ou online.
- **Destruição**: mapas de cubinhos (ilha, floresta, cidade grande, ponte, Londres, Paris) para destruir com marreta, bombas, canhão, fogo, tornado, terremoto e tsunami.

## Rodar no computador

Precisa do [Node.js](https://nodejs.org) 22 ou mais novo.

```bash
npm install
npm run dev
```

Abra o endereço que aparecer (normalmente http://127.0.0.1:5173). Para montar a versão final: `npm run build` (sai na pasta `dist`).

Cada envio para a branch `main` publica o jogo sozinho no GitHub Pages.

## Feito com

TypeScript, [Three.js](https://threejs.org) e [Vite](https://vite.dev).
