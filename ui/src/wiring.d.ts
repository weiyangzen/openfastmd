declare module "*.css";

declare module "virtual:fastmd-wiring" {
  export const prepareFirst: import("./types").ShellMountOptions["prepareFirst"];
  export const bindReader: import("./types").ShellMountOptions["bindReader"];
  export function createWiredSurface(doc?: Document): import("@fastmd/diagram-port").DiagramSurfacePort | null;
}
