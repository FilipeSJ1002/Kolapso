// Tabela de materiais. Cada voxel guarda só um id (Uint8).
export const K_AIR = 0, K_TERRAIN = 1, K_GRANULAR = 2, K_STRUCT = 3, K_BEDROCK = 4, K_LIQUID = 5;
/** fantasma de veículo: sólido para física e mira, invisível (o carro de verdade é desenhado à parte) */
export const K_VEH = 6;
export const S_DIRT = 0, S_STONE = 1, S_WOOD = 2, S_GLASS = 3, S_LEAF = 4, S_METAL = 5, S_SAND = 6, S_WATER = 7;

interface Def {
  name: string;
  c: number;          // cor base (sRGB hex)
  v: number;          // variação de brilho por voxel
  sp?: number;        // cor de "pintinha"
  spc?: number;       // chance da pintinha
  k: number;          // tipo
  h: number;          // dureza 0..1
  s: number;          // classe de som
  keep?: number;      // chance do caco virar voxel de novo ao assentar
  glass?: boolean;
  emit?: number;
  leaf?: boolean;
  water?: boolean;
  invis?: boolean;
}

const defs: Def[] = [];
const M: Record<string, number> = {};
function def(key: string, d: Def) { M[key] = defs.length + 1; defs.push(d); }

const T = K_TERRAIN, S = K_STRUCT;
def('BEDROCK', { name: 'rocha-mãe', c: 0x3d3550, v: .10, sp: 0x4b4262, spc: .3, k: K_BEDROCK, h: 1, s: S_STONE });
def('STONE', { name: 'pedra', c: 0x8d93a8, v: .08, sp: 0x767c92, spc: .25, k: T, h: .8, s: S_STONE });
def('DEEPSTONE', { name: 'pedra funda', c: 0x6c6884, v: .08, sp: 0x5d5975, spc: .25, k: T, h: .85, s: S_STONE });
def('CLAY', { name: 'argila', c: 0xdb8550, v: .07, sp: 0xc9733f, spc: .25, k: T, h: .4, s: S_DIRT });
def('DIRT', { name: 'terra', c: 0x8e5b3b, v: .11, sp: 0x6f432b, spc: .22, k: T, h: .3, s: S_DIRT });
def('TOPSOIL', { name: 'terra preta', c: 0x5f3e2c, v: .12, sp: 0x4c3122, spc: .2, k: T, h: .3, s: S_DIRT });
def('GRASS', { name: 'grama', c: 0x7cc44c, v: .09, sp: 0x99d65c, spc: .18, k: T, h: .3, s: S_DIRT });
def('GRASS2', { name: 'grama', c: 0x62ae42, v: .09, sp: 0x86c851, spc: .15, k: T, h: .3, s: S_DIRT });
def('SAND', { name: 'areia', c: 0xf2d48c, v: .05, sp: 0xe2be6f, spc: .25, k: K_GRANULAR, h: .2, s: S_SAND });
def('STRATA_PINK', { name: 'camada rosa', c: 0xe9a2ab, v: .05, sp: 0xd98d98, spc: .2, k: T, h: .5, s: S_STONE });
def('STRATA_CREAM', { name: 'camada creme', c: 0xf4e4c4, v: .04, sp: 0xe7d3ad, spc: .2, k: T, h: .45, s: S_STONE });
def('STRATA_RUST', { name: 'camada ferrugem', c: 0xb9583c, v: .07, sp: 0xa2482f, spc: .2, k: T, h: .5, s: S_STONE });
def('GRAVEL', { name: 'cascalho', c: 0xa79d95, v: .14, sp: 0x857b74, spc: .35, k: K_GRANULAR, h: .3, s: S_STONE });
def('FLOWER_R', { name: 'flor', c: 0xff4d5e, v: .08, k: S, h: .05, s: S_LEAF, keep: 0, leaf: true });
def('FLOWER_Y', { name: 'flor', c: 0xffd23f, v: .08, k: S, h: .05, s: S_LEAF, keep: 0, leaf: true });
def('FLOWER_W', { name: 'flor', c: 0xfff4e6, v: .05, k: S, h: .05, s: S_LEAF, keep: 0, leaf: true });
def('FLOWER_B', { name: 'flor', c: 0x7391ff, v: .08, k: S, h: .05, s: S_LEAF, keep: 0, leaf: true });
def('TUFT', { name: 'capim', c: 0x8fd457, v: .12, k: S, h: .05, s: S_LEAF, keep: 0, leaf: true });
def('LOG', { name: 'tronco', c: 0x7b5337, v: .09, sp: 0x5f3f28, spc: .3, k: S, h: .5, s: S_WOOD, keep: .8 });
def('PLANK', { name: 'tábua', c: 0xcc9c64, v: .05, sp: 0xb98a53, spc: .3, k: S, h: .4, s: S_WOOD, keep: .8 });
def('WOOD_DARK', { name: 'madeira escura', c: 0x6d462b, v: .06, sp: 0x5c3a23, spc: .3, k: S, h: .45, s: S_WOOD, keep: .8 });
def('LEAF_A', { name: 'folha', c: 0x52a84a, v: .12, sp: 0x72c45a, spc: .22, k: S, h: .05, s: S_LEAF, keep: .15, leaf: true });
def('LEAF_B', { name: 'folha', c: 0x3c904b, v: .12, sp: 0x2f7a3e, spc: .22, k: S, h: .05, s: S_LEAF, keep: .15, leaf: true });
def('LEAF_AUTUMN', { name: 'folha', c: 0xf28d3d, v: .1, sp: 0xe2622f, spc: .28, k: S, h: .05, s: S_LEAF, keep: .15, leaf: true });
def('LEAF_PINK', { name: 'folha', c: 0xffb6d0, v: .07, sp: 0xff93bd, spc: .3, k: S, h: .05, s: S_LEAF, keep: .15, leaf: true });
def('LEAF_PINE', { name: 'folha', c: 0x2f7150, v: .1, sp: 0x3d8a5f, spc: .2, k: S, h: .05, s: S_LEAF, keep: .15, leaf: true });
def('BRICK', { name: 'tijolo', c: 0xc6573f, v: .07, sp: 0xab4530, spc: .22, k: S, h: .6, s: S_STONE, keep: .85 });
def('MORTAR', { name: 'reboco', c: 0xe6dccb, v: .04, k: S, h: .5, s: S_STONE, keep: .7 });
def('PLASTER_W', { name: 'parede', c: 0xf5f0e7, v: .035, k: S, h: .45, s: S_STONE, keep: .8 });
def('PLASTER_MINT', { name: 'parede', c: 0xa6e3c6, v: .035, k: S, h: .45, s: S_STONE, keep: .8 });
def('PLASTER_PEACH', { name: 'parede', c: 0xffc3a3, v: .035, k: S, h: .45, s: S_STONE, keep: .8 });
def('PLASTER_YELLOW', { name: 'parede', c: 0xffe08c, v: .035, k: S, h: .45, s: S_STONE, keep: .8 });
def('PLASTER_LAV', { name: 'parede', c: 0xc9b8ff, v: .035, k: S, h: .45, s: S_STONE, keep: .8 });
def('PLASTER_BLUE', { name: 'parede', c: 0x9ed0f5, v: .035, k: S, h: .45, s: S_STONE, keep: .8 });
def('ROOF_RED', { name: 'telha', c: 0xd8483f, v: .05, sp: 0xc23a33, spc: .2, k: S, h: .45, s: S_STONE, keep: .7 });
def('ROOF_RED2', { name: 'telha', c: 0xb33a32, v: .05, k: S, h: .45, s: S_STONE, keep: .7 });
def('ROOF_BLUE', { name: 'telha', c: 0x4d72d4, v: .05, sp: 0x4163c2, spc: .2, k: S, h: .45, s: S_STONE, keep: .7 });
def('ROOF_BLUE2', { name: 'telha', c: 0x3a59b0, v: .05, k: S, h: .45, s: S_STONE, keep: .7 });
def('ROOF_TEAL', { name: 'telha', c: 0x2fa096, v: .05, sp: 0x27907f, spc: .2, k: S, h: .45, s: S_STONE, keep: .7 });
def('ROOF_TEAL2', { name: 'telha', c: 0x23817a, v: .05, k: S, h: .45, s: S_STONE, keep: .7 });
def('GLASS', { name: 'vidro', c: 0xc4ecff, v: .03, k: S, h: .1, s: S_GLASS, keep: 0, glass: true });
def('METAL', { name: 'metal', c: 0xa0a8b3, v: .04, k: S, h: .9, s: S_METAL, keep: .9 });
def('METAL_DARK', { name: 'ferro', c: 0x4b505a, v: .05, k: S, h: .9, s: S_METAL, keep: .9 });
def('LAMP', { name: 'lâmpada', c: 0xfff0c2, v: .02, k: S, h: .1, s: S_GLASS, keep: 0, emit: 1 });
def('COBBLE', { name: 'calçada', c: 0xb7aea4, v: .1, sp: 0x958c83, spc: .35, k: T, h: .6, s: S_STONE });
def('STONEBRICK', { name: 'pedra lavrada', c: 0xcbc6bd, v: .06, sp: 0xaba59b, spc: .3, k: S, h: .7, s: S_STONE, keep: .85 });
def('RUBBER', { name: 'pneu', c: 0x2b2b30, v: .04, k: S, h: .5, s: S_METAL, keep: .9 });
def('CAR_RED', { name: 'lataria', c: 0xe4433b, v: .03, k: S, h: .7, s: S_METAL, keep: .9 });
def('CAR_YELLOW', { name: 'lataria', c: 0xffc93f, v: .03, k: S, h: .7, s: S_METAL, keep: .9 });
def('CAR_BLUE', { name: 'lataria', c: 0x4290fc, v: .03, k: S, h: .7, s: S_METAL, keep: .9 });
def('CAR_MINT', { name: 'lataria', c: 0x5fd6b2, v: .03, k: S, h: .7, s: S_METAL, keep: .9 });
def('APPLE', { name: 'maçã', c: 0xe6352f, v: .06, k: S, h: .05, s: S_LEAF, keep: .4, leaf: true });
def('WHITE', { name: 'pintura', c: 0xf8f6f2, v: .03, k: S, h: .6, s: S_STONE, keep: .85 });
def('HAY', { name: 'feno', c: 0xe9c35c, v: .1, sp: 0xd4a83d, spc: .35, k: S, h: .1, s: S_LEAF, keep: .3 });
def('PUMPKIN', { name: 'abóbora', c: 0xf58b22, v: .06, sp: 0xe0761a, spc: .3, k: S, h: .2, s: S_LEAF, keep: .3 });
def('TOY_A', { name: 'bloco', c: 0xff5a6e, v: .03, k: S, h: .4, s: S_WOOD, keep: .9 });
def('TOY_B', { name: 'bloco', c: 0x3fc1ff, v: .03, k: S, h: .4, s: S_WOOD, keep: .9 });
def('TOY_C', { name: 'bloco', c: 0xffd23f, v: .03, k: S, h: .4, s: S_WOOD, keep: .9 });
def('TOY_D', { name: 'bloco', c: 0x6ee07a, v: .03, k: S, h: .4, s: S_WOOD, keep: .9 });
def('TOY_E', { name: 'bloco', c: 0xb98cff, v: .03, k: S, h: .4, s: S_WOOD, keep: .9 });
def('WATER', { name: 'água', c: 0x4cbad8, v: .02, k: K_LIQUID, h: 0, s: S_WATER, keep: 1, water: true });
def('TOY_F', { name: 'bloco', c: 0xff9a3f, v: .03, k: S, h: .4, s: S_WOOD, keep: .9 });
// cidade em ruínas (modo combate)
def('ASPHALT', { name: 'asfalto', c: 0x3a3b40, v: .06, sp: 0x2f3035, spc: .3, k: T, h: .65, s: S_STONE });
def('ROADLINE', { name: 'faixa', c: 0xc9b65e, v: .06, k: T, h: .65, s: S_STONE });
def('SIDEWALK', { name: 'calçada', c: 0x86837d, v: .05, sp: 0x75726c, spc: .2, k: T, h: .6, s: S_STONE });
def('CONCRETE', { name: 'concreto', c: 0x9a9892, v: .06, sp: 0x888680, spc: .25, k: S, h: .75, s: S_STONE, keep: .85 });
def('CONCRETE_DARK', { name: 'concreto', c: 0x6c6b68, v: .06, sp: 0x5c5b58, spc: .25, k: S, h: .75, s: S_STONE, keep: .85 });
def('SANDBAG', { name: 'saco de areia', c: 0xa38f6b, v: .08, sp: 0x8e7d5c, spc: .3, k: S, h: .35, s: S_SAND, keep: .6 });
def('RUST', { name: 'ferrugem', c: 0x84472b, v: .1, sp: 0x693821, spc: .35, k: S, h: .8, s: S_METAL, keep: .9 });
def('CRATE', { name: 'caixote', c: 0x66663a, v: .06, sp: 0x56562f, spc: .3, k: S, h: .4, s: S_WOOD, keep: .7 });
def('WINDOW_LIT', { name: 'janela acesa', c: 0xffc46b, v: .05, k: S, h: .1, s: S_GLASS, keep: 0, emit: 0.5 });
def('MUD', { name: 'lama', c: 0x3d3127, v: .1, sp: 0x322820, spc: .3, k: T, h: .3, s: S_DIRT });
def('DEADGRASS', { name: 'mato seco', c: 0x66633f, v: .12, sp: 0x575435, spc: .3, k: T, h: .3, s: S_DIRT });
def('CAR_GREY', { name: 'lataria', c: 0x59606a, v: .04, k: S, h: .7, s: S_METAL, keep: .9 });
def('CAR_DARK', { name: 'lataria', c: 0x2f3b36, v: .04, k: S, h: .7, s: S_METAL, keep: .9 });
def('BLOOD', { name: 'sangue', c: 0x7a0c10, v: .1, k: S, h: .05, s: S_LEAF, keep: 0 });
// floresta
def('BIRCH', { name: 'bétula', c: 0xece6d8, v: .05, sp: 0x3a3430, spc: .16, k: S, h: .45, s: S_WOOD, keep: .8 });
def('REDWOOD', { name: 'sequoia', c: 0x9a5033, v: .08, sp: 0x7a3a24, spc: .32, k: S, h: .55, s: S_WOOD, keep: .8 });
def('MOSS', { name: 'musgo', c: 0x6a9a3c, v: .12, sp: 0x57862f, spc: .3, k: T, h: .2, s: S_DIRT });
def('MUSHROOM', { name: 'cogumelo', c: 0xe0402f, v: .05, sp: 0xfff3e2, spc: .3, k: S, h: .05, s: S_LEAF, keep: 0 });
def('STEM', { name: 'cogumelo', c: 0xf3ead8, v: .04, k: S, h: .05, s: S_LEAF, keep: 0 });
def('FERN', { name: 'samambaia', c: 0x4e9a3e, v: .14, sp: 0x67b34c, spc: .25, k: S, h: .05, s: S_LEAF, keep: 0, leaf: true });
// ponte vermelha (o asfalto e as faixas do tabuleiro são estrutura: caem junto com a ponte)
def('BRIDGE', { name: 'aço da ponte', c: 0xc9442f, v: .035, sp: 0xb83b28, spc: .2, k: S, h: .9, s: S_METAL, keep: .9 });
def('BRIDGE_DARK', { name: 'aço da ponte', c: 0x9c3324, v: .04, sp: 0x8a2c1f, spc: .2, k: S, h: .9, s: S_METAL, keep: .9 });
def('CABLE', { name: 'cabo de aço', c: 0xb63c2a, v: .03, k: S, h: .95, s: S_METAL, keep: .9 });
def('DECK', { name: 'asfalto', c: 0x47484d, v: .05, sp: 0x3c3d42, spc: .3, k: S, h: .7, s: S_STONE, keep: .85 });
def('DECK_LINE', { name: 'faixa', c: 0xeeebe2, v: .03, k: S, h: .7, s: S_STONE, keep: .85 });
def('DECK_YELLOW', { name: 'faixa', c: 0xf0c548, v: .03, k: S, h: .7, s: S_STONE, keep: .85 });
def('LAMP_RED', { name: 'luz de aviso', c: 0xff3a2e, v: .02, k: S, h: .1, s: S_GLASS, keep: 0, emit: 1 });
def('SAIL', { name: 'vela', c: 0xf6f2e8, v: .03, k: S, h: .05, s: S_LEAF, keep: .2 });
def('HULL_NAVY', { name: 'casco', c: 0x23395e, v: .04, k: S, h: .75, s: S_METAL, keep: .9 });
def('HULL_RED', { name: 'casco', c: 0xa8322e, v: .04, k: S, h: .75, s: S_METAL, keep: .9 });
def('HULL_GREEN', { name: 'casco', c: 0x2f7a5a, v: .04, k: S, h: .75, s: S_METAL, keep: .9 });
def('BOX_ORANGE', { name: 'contêiner', c: 0xe0772f, v: .05, sp: 0xc9682a, spc: .3, k: S, h: .6, s: S_METAL, keep: .9 });
def('BOX_BLUE', { name: 'contêiner', c: 0x3a73b8, v: .05, sp: 0x3266a3, spc: .3, k: S, h: .6, s: S_METAL, keep: .9 });
def('BOX_TEAL', { name: 'contêiner', c: 0x2f9c93, v: .05, sp: 0x298a82, spc: .3, k: S, h: .6, s: S_METAL, keep: .9 });
def('BOX_RED', { name: 'contêiner', c: 0xb8403a, v: .05, sp: 0xa33833, spc: .3, k: S, h: .6, s: S_METAL, keep: .9 });
// cidade grande
def('GLASS_SKY', { name: 'vidro espelhado', c: 0x86b8dc, v: .05, k: S, h: .1, s: S_GLASS, keep: 0, glass: true });
def('GLASS_DARK', { name: 'vidro fumê', c: 0x56697d, v: .04, k: S, h: .1, s: S_GLASS, keep: 0, glass: true });
def('GLASS_TEAL', { name: 'vidro verde', c: 0x74c6b8, v: .05, k: S, h: .1, s: S_GLASS, keep: 0, glass: true });
def('LIMESTONE', { name: 'pedra calcária', c: 0xdccfb2, v: .04, sp: 0xcabc9d, spc: .25, k: S, h: .7, s: S_STONE, keep: .85 });
def('BRONZE', { name: 'bronze', c: 0x8c6b3d, v: .05, k: S, h: .85, s: S_METAL, keep: .9 });
def('ROAD_WHITE', { name: 'faixa', c: 0xe6e4dc, v: .04, k: T, h: .65, s: S_STONE });
def('CURB', { name: 'meio-fio', c: 0xbab6ae, v: .04, k: T, h: .7, s: S_STONE });
def('PAVE', { name: 'piso', c: 0xaaa59b, v: .05, sp: 0x9b968c, spc: .3, k: T, h: .6, s: S_STONE });
def('LAMP_GREEN', { name: 'sinal verde', c: 0x3dff86, v: .02, k: S, h: .1, s: S_GLASS, keep: 0, emit: 1 });
def('LAMP_AMBER', { name: 'sinal amarelo', c: 0xffb02e, v: .02, k: S, h: .1, s: S_GLASS, keep: 0, emit: 1 });
def('CRANE', { name: 'guindaste', c: 0xf2b431, v: .04, sp: 0xe0a225, spc: .2, k: S, h: .9, s: S_METAL, keep: .9 });
def('AWNING_R', { name: 'toldo', c: 0xd84a3e, v: .04, k: S, h: .1, s: S_LEAF, keep: .2 });
def('AWNING_G', { name: 'toldo', c: 0x2f8a5e, v: .04, k: S, h: .1, s: S_LEAF, keep: .2 });
def('AWNING_B', { name: 'toldo', c: 0x3f6fd0, v: .04, k: S, h: .1, s: S_LEAF, keep: .2 });
def('NEON_PINK', { name: 'neon', c: 0xff4fa8, v: .02, k: S, h: .1, s: S_GLASS, keep: 0, emit: 1 });
def('NEON_CYAN', { name: 'neon', c: 0x52e6ff, v: .02, k: S, h: .1, s: S_GLASS, keep: 0, emit: 1 });
def('RAIL', { name: 'trilho', c: 0x8f9198, v: .04, k: S, h: .95, s: S_METAL, keep: .9 });
def('PAINT_W', { name: 'tinta', c: 0xf1efea, v: .03, k: S, h: .6, s: S_STONE, keep: .85 });
def('VEH', { name: 'veículo', c: 0x59606a, v: .03, k: K_VEH, h: .6, s: S_METAL, keep: 0, invis: true });
// Londres
def('ANSTON', { name: 'pedra de Westminster', c: 0xcfb589, v: .05, sp: 0xbea276, spc: .3, k: S, h: .7, s: S_STONE, keep: .85 });
def('ANSTON_D', { name: 'pedra de Westminster', c: 0x9f8761, v: .05, sp: 0x8e7653, spc: .3, k: S, h: .7, s: S_STONE, keep: .85 });
def('GILT', { name: 'dourado', c: 0xd8a83a, v: .05, sp: 0xf1ca5e, spc: .3, k: S, h: .85, s: S_METAL, keep: .9 });
def('IRON_BLUE', { name: 'ferro azul', c: 0x2e3e57, v: .04, sp: 0x27354b, spc: .2, k: S, h: .9, s: S_METAL, keep: .9 });
def('SLATE', { name: 'ardósia', c: 0x5d6672, v: .05, sp: 0x515965, spc: .3, k: S, h: .5, s: S_STONE, keep: .7 });
def('PORTLAND', { name: 'pedra de Portland', c: 0xe3ddce, v: .04, sp: 0xd4cdbc, spc: .25, k: S, h: .7, s: S_STONE, keep: .85 });
def('STOCK_BRICK', { name: 'tijolo amarelo', c: 0xb9a175, v: .07, sp: 0xa48c62, spc: .3, k: S, h: .6, s: S_STONE, keep: .85 });
def('BR_GREEN', { name: 'ferro verde', c: 0x3f7259, v: .04, sp: 0x37664f, spc: .2, k: S, h: .9, s: S_METAL, keep: .9 });
def('LEAD', { name: 'chumbo', c: 0x7c8187, v: .04, sp: 0x6f747a, spc: .2, k: S, h: .6, s: S_METAL, keep: .9 });
def('GRANITE', { name: 'granito', c: 0x8b8884, v: .07, sp: 0x75726e, spc: .35, k: S, h: .85, s: S_STONE, keep: .85 });
def('GLASS_STAIN', { name: 'vitral', c: 0x5d6fa8, v: .25, sp: 0xb8443c, spc: .3, k: S, h: .1, s: S_GLASS, keep: 0, glass: true });
// Paris: o ferro da torre (emit 0.957 = código 244 no shader: o ferro, que não brilha; 0.969 = 247: lâmpada de
// quermesse presa no ferro, acesa à noite) e o zinco azulado dos telhados
def('EIFFEL', { name: 'ferro da torre', c: 0x8a6243, v: .05, sp: 0x7a5538, spc: .25, k: S, h: .9, s: S_METAL, keep: .9, emit: 0.957 });
def('EIFFEL_SPARK', { name: 'lâmpadas da torre', c: 0x8a6243, v: .05, sp: 0x7a5538, spc: .25, k: S, h: .9, s: S_METAL, keep: .9, emit: 0.969 });
def('ZINC', { name: 'zinco', c: 0x7d8a98, v: .04, sp: 0x718091, spc: .3, k: S, h: .6, s: S_METAL, keep: .9 });
def('PARIS_STONE', { name: 'pedra de Paris', c: 0xe9dcc0, v: .04, sp: 0xdccdae, spc: .25, k: S, h: .7, s: S_STONE, keep: .85 });
def('PARIS_STONE_D', { name: 'pedra de Paris', c: 0xcfbf9d, v: .05, sp: 0xbfae8b, spc: .3, k: S, h: .7, s: S_STONE, keep: .85 });
def('SAND_PATH', { name: 'saibro', c: 0xd6c39d, v: .07, sp: 0xc4ae85, spc: .3, k: T, h: .35, s: S_SAND });

export { M };
export const NMAT = defs.length + 1;

/** Padrão de textura (modo combate): 1 tijolo, 2 concreto, 3 asfalto, 4 madeira, 5 metal, 6 terra, 7 reboco,
 *  8 pedra lavrada / calçada de pedra, 9 saco de areia, 10 tronco, 11 vegetação, 12 telha, 13 ferrugem, 14 pedra bruta. */
export const PAT = new Uint8Array(256);
{
  const pat = (p: number, ...ids: number[]) => { for (const id of ids) if (id) PAT[id] = p; };
  pat(1, M.BRICK);
  pat(2, M.CONCRETE, M.CONCRETE_DARK, M.SIDEWALK, M.WHITE);
  pat(3, M.ASPHALT, M.ROADLINE);
  pat(4, M.PLANK, M.WOOD_DARK, M.CRATE, M.TOY_A, M.TOY_B, M.TOY_C, M.TOY_D, M.TOY_E, M.TOY_F);
  pat(5, M.METAL, M.METAL_DARK, M.CAR_RED, M.CAR_YELLOW, M.CAR_BLUE, M.CAR_MINT, M.CAR_GREY, M.CAR_DARK, M.RUBBER);
  pat(6, M.DIRT, M.TOPSOIL, M.MUD, M.GRAVEL, M.DEADGRASS, M.GRASS, M.GRASS2, M.SAND, M.CLAY, M.HAY);
  pat(7, M.PLASTER_W, M.PLASTER_MINT, M.PLASTER_PEACH, M.PLASTER_YELLOW, M.PLASTER_LAV, M.PLASTER_BLUE, M.MORTAR);
  pat(8, M.STONEBRICK, M.COBBLE);
  pat(9, M.SANDBAG);
  pat(10, M.LOG, M.BIRCH, M.REDWOOD);
  pat(11, M.LEAF_A, M.LEAF_B, M.LEAF_AUTUMN, M.LEAF_PINK, M.LEAF_PINE, M.TUFT, M.FERN, M.MUSHROOM, M.STEM);
  pat(12, M.ROOF_RED, M.ROOF_RED2, M.ROOF_BLUE, M.ROOF_BLUE2, M.ROOF_TEAL, M.ROOF_TEAL2);
  pat(13, M.RUST);
  pat(14, M.STONE, M.DEEPSTONE, M.BEDROCK, M.STRATA_PINK, M.STRATA_CREAM, M.STRATA_RUST);
  pat(5, M.BRIDGE, M.BRIDGE_DARK, M.CABLE, M.HULL_NAVY, M.HULL_RED, M.HULL_GREEN, M.BOX_ORANGE, M.BOX_BLUE, M.BOX_TEAL, M.BOX_RED);
  pat(3, M.DECK, M.DECK_LINE, M.DECK_YELLOW);
  pat(2, M.LIMESTONE, M.CURB, M.PAVE, M.PAINT_W);
  pat(3, M.ROAD_WHITE);
  pat(5, M.BRONZE, M.CRANE, M.RAIL);
  pat(8, M.ANSTON, M.ANSTON_D, M.GRANITE);
  pat(2, M.PORTLAND);
  pat(1, M.STOCK_BRICK);
  pat(5, M.GILT, M.IRON_BLUE, M.BR_GREEN, M.LEAD);
  pat(12, M.SLATE);
  pat(8, M.PARIS_STONE, M.PARIS_STONE_D);
  pat(5, M.EIFFEL, M.EIFFEL_SPARK, M.ZINC);
  pat(6, M.SAND_PATH);
}

export const KIND = new Uint8Array(256);
export const OPAQUE = new Uint8Array(256);
export const GLASSY = new Uint8Array(256);
export const SOUND = new Uint8Array(256);
export const HARD = new Float32Array(256);
export const KEEP = new Float32Array(256);
export const EMIT = new Float32Array(256);
export const LEAFY = new Uint8Array(256);
export const WATERY = new Uint8Array(256);
/** não aparece na malha do mundo (fantasma de veículo) */
export const INVIS = new Uint8Array(256);
/** sólido para física (água não é) */
export const SOLID = new Uint8Array(256);
export const VAR = new Float32Array(256);
export const SPC = new Float32Array(256);
// cores sRGB 0..255
export const CR = new Uint8Array(256), CG = new Uint8Array(256), CB = new Uint8Array(256);
export const SR = new Uint8Array(256), SG = new Uint8Array(256), SB = new Uint8Array(256);
export const NAME: string[] = ['ar'];

defs.forEach((d, i) => {
  const id = i + 1;
  NAME[id] = d.name;
  KIND[id] = d.k;
  GLASSY[id] = d.glass ? 1 : 0;
  OPAQUE[id] = d.glass || d.water || d.invis ? 0 : 1;
  INVIS[id] = d.invis ? 1 : 0;
  WATERY[id] = d.water ? 1 : 0;
  SOLID[id] = d.water ? 0 : 1;
  SOUND[id] = d.s;
  HARD[id] = d.h;
  KEEP[id] = d.keep ?? .85;
  EMIT[id] = d.emit ?? 0;
  LEAFY[id] = d.leaf ? 1 : 0;
  VAR[id] = d.v;
  SPC[id] = d.spc ?? 0;
  CR[id] = (d.c >> 16) & 255; CG[id] = (d.c >> 8) & 255; CB[id] = d.c & 255;
  const sp = d.sp ?? d.c;
  SR[id] = (sp >> 16) & 255; SG[id] = (sp >> 8) & 255; SB[id] = sp & 255;
});

// hash inteiro 3D -> [0,1)
export function hash3(x: number, y: number, z: number, s = 0): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440662683) + Math.imul(s, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

// Cor final de um voxel (sRGB 0..255) — escreve em out[o..o+2]
export function voxelColor(m: number, wx: number, wy: number, wz: number, tint: number, out: Uint8Array | Uint8ClampedArray, o: number, stain = 0) {
  const h = hash3(wx, wy, wz);
  let r: number, g: number, b: number;
  if (SPC[m] > 0 && hash3(wx, wy, wz, 7) < SPC[m]) { r = SR[m]; g = SG[m]; b = SB[m]; }
  else { r = CR[m]; g = CG[m]; b = CB[m]; }
  let f = 1 + (h - 0.5) * 2 * VAR[m];
  if (tint) f *= 1 - (tint / 255) * 0.82;
  // queimado puxa pro marrom-escuro
  out[o] = clamp255(r * f + (tint ? tint * 0.02 : 0));
  out[o + 1] = clamp255(g * f);
  out[o + 2] = clamp255(b * f * (tint ? 0.9 : 1));
  // sangue: puxa para vermelho-escuro (manchas variam um pouco de voxel para voxel)
  if (stain) {
    const s = Math.min(0.9, (stain / 255) * (0.75 + h * 0.3));
    out[o] = clamp255(out[o] * (1 - s) + 98 * s);
    out[o + 1] = clamp255(out[o + 1] * (1 - s) + 7 * s);
    out[o + 2] = clamp255(out[o + 2] * (1 - s) + 11 * s);
  }
}

// cor linear (0..1) — para cacos instanciados
const _tmp = new Uint8Array(3);
const lin = (c: number) => Math.pow(c / 255, 2.2);
export function voxelColorLinear(m: number, wx: number, wy: number, wz: number, tint: number, out: Float32Array, o: number) {
  voxelColor(m, wx, wy, wz, tint, _tmp, 0);
  out[o] = lin(_tmp[0]); out[o + 1] = lin(_tmp[1]); out[o + 2] = lin(_tmp[2]);
}
