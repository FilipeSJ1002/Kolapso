// Quanto o jogo economiza em PC fraco: 0 = normal, 1 = leve, 2 = mínimo.
// A qualidade gráfica define; partículas, farelos, multidão e horizonte leem daqui.
export const perf = { lite: 0 };
/** fração do limite de partículas e farelos */
export const liteK = () => [1, 0.55, 0.3][perf.lite];
