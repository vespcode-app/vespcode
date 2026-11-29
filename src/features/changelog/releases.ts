import changelog from "../../../CHANGELOG.md?raw";
import { version } from "../../../package.json";
import { isEmpty, parseChangelog, UNRELEASED } from "./parse";

/** The version running, which `bun run release` keeps in step with the app's. */
export const CURRENT_VERSION = version;

/**
 * The patch notes bundled with this build, newest first. What's unreleased
 * only shows in dev builds: a release build's has been turned into its own section.
 */
export const RELEASES = parseChangelog(changelog).filter(
    (r) => !isEmpty(r) && (r.version !== UNRELEASED || import.meta.env.DEV)
);

export const isPrerelease = (version: string) => version.includes("-");
