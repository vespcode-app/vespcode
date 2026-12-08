/** Made by `scripts/fileIconsPlugin.ts`; icons are indexes into `urls`. */
declare module "virtual:file-icons" {
    export const urls: string[];
    /** Joins the names in the tables below. */
    export const separator: string;
    /** The generic file icon. */
    export const file: number;
    /** The generic (closed) folder icon. */
    export const folder: number;
    /** A closed folder icon's expanded one, or -1. */
    export const openOf: number[];
    /** Per icon, the names (or extensions) that get it, joined by `separator`. */
    export const fileNames: string[];
    export const fileExtensions: string[];
    export const folderNames: string[];
}
