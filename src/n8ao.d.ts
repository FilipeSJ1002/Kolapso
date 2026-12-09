declare module 'n8ao' {
  export class N8AOPass {
    constructor(scene: any, camera: any, width?: number, height?: number);
    configuration: any;
    enabled: boolean;
    setQualityMode(mode: string): void;
    setSize(w: number, h: number): void;
    [k: string]: any;
  }
}
