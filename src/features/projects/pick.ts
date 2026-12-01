import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { projects } from "./store";

/** Asks for a folder and lists it as a project; its path, or null when none was picked. Needs the app. */
export async function pickProject(): Promise<string | null> {
    const picked = await openDialog({ directory: true, title: "Add a project" });
    if (typeof picked !== "string") return null;
    projects.add(picked);
    return picked;
}
