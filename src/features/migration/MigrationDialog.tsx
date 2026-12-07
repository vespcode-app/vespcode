import { useEffect, useState } from "react";
import { backend } from "@/lib/backend";
import { errorMessage } from "@/lib/errors";
import { tildify, useHomeDir } from "@/lib/home";
import { Button, Modal } from "@/ui";

/** The move from Outcode's data folder that the backend offers (`migration.rs`). */
interface MigrationOffer {
    from: string;
    to: string;
    /** Why the last try at moving failed. */
    error: string | null;
}

/**
 * Asked once, on the first launch that finds Outcode's data and none of
 * VespCode's: move it over, or start fresh. It has to be answered. Moving
 * restarts the app, which does the move on its way up; if that fails, this
 * is back with the reason.
 */
export function MigrationDialog() {
    const [offer, setOffer] = useState<MigrationOffer | null>(null);
    const [answer, setAnswer] = useState<"migrate" | "fresh" | null>(null);
    const [error, setError] = useState<string | null>(null);
    const home = useHomeDir();

    useEffect(() => {
        void backend<MigrationOffer | null>("migration_offer", {}, () => null).then(setOffer, () => {});
    }, []);

    const decide = async (migrate: boolean) => {
        setAnswer(migrate ? "migrate" : "fresh");
        setError(null);
        try {
            // Moving restarts the app before this returns.
            await backend("migration_answer", { migrate });
            setOffer(null);
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setAnswer(null);
        }
    };

    const from = offer ? tildify(offer.from, home) : "";
    const to = offer ? tildify(offer.to, home) : "";
    const failure = error ?? offer?.error;

    return (
        <Modal open={offer !== null} disablePointerDismissal>
            <Modal.Content size="md" showCloseButton={false}>
                <Modal.Header>
                    <Modal.Title>Outcode is now VespCode</Modal.Title>
                </Modal.Header>
                <Modal.Body className="flex flex-col gap-2 text-sm text-muted">
                    <p>
                        Your chats, settings and themes are still in Outcode's folder,{" "}
                        <code className="font-mono text-xs text-text">{from}</code>. Move them to{" "}
                        <code className="font-mono text-xs text-text">{to}</code>?
                    </p>
                    <p>
                        Moving restarts VespCode, and Outcode has to be closed first. Starting fresh leaves{" "}
                        <code className="font-mono text-xs text-text">{from}</code> as it is.
                    </p>
                    {failure && (
                        <p className="text-xs break-words whitespace-pre-wrap text-danger">
                            Couldn't move your data: {failure}
                        </p>
                    )}
                </Modal.Body>
                <Modal.Footer>
                    <Button
                        variant="ghost"
                        loading={answer === "fresh"}
                        disabled={answer !== null}
                        onClick={() => void decide(false)}
                    >
                        Start fresh
                    </Button>
                    <Button
                        loading={answer === "migrate"}
                        disabled={answer !== null}
                        onClick={() => void decide(true)}
                        autoFocus
                    >
                        {offer?.error ? "Try again" : "Move my data"}
                    </Button>
                </Modal.Footer>
            </Modal.Content>
        </Modal>
    );
}
