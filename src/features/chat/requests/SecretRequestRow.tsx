import { useState } from "react";
import { EyeIcon, EyeSlashIcon, KeyIcon } from "@phosphor-icons/react";
import type { SecretRequest } from "@/proto";
import { openLink } from "@/features/browser/open";
import { chatsApi } from "@/features/chats/api";
import { useChatPane } from "@/features/chats/pane";
import { errorMessage } from "@/lib/errors";
import { Button, Input, toast } from "@/ui";
import { requestActionsClassName, requestBodyClassName, requestReasonClassName } from "./classNames";
import { RequestFrame, type Openness } from "./RequestFrame";

/** A web address in prose, without the punctuation after it. */
const URL_IN_TEXT = /(https?:\/\/[^\s<>"]*[^\s<>"'.,:;!?)\]}])/;

/** Text with its web addresses as links. */
function Linked({ text }: { text: string }) {
    return text.split(URL_IN_TEXT).map((piece, i) =>
        // Split on a group: every other piece is a match.
        i % 2 ? (
            <a
                key={i}
                href={piece}
                onClick={(event) => {
                    event.preventDefault();
                    openLink(piece);
                }}
                className="text-text underline underline-offset-3"
            >
                {piece}
            </a>
        ) : (
            piece
        )
    );
}

/**
 * An agent asking for a secret (`request_secret`): its name, what it's for,
 * a masked field, Save or Decline. The value goes to a private file the agent
 * reads; it never enters the chat or its history.
 */
export function SecretRequestRow({ request, openness }: { request: SecretRequest; openness: Openness }) {
    const [value, setValue] = useState("");
    const [visible, setVisible] = useState(false);
    const [busy, setBusy] = useState(false);
    const { focused } = useChatPane();
    const answer = async (secret: string | null) => {
        setBusy(true);
        try {
            await chatsApi.answerSecret(request.id, secret);
        } catch (error) {
            toast.error({ title: "Couldn't answer", description: errorMessage(error) });
            setBusy(false);
        }
    };
    return (
        <RequestFrame
            icon={KeyIcon}
            verb="Secret"
            target={request.label}
            action="Answer"
            title={request.label}
            openness={openness}
        >
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    if (value && !busy) void answer(value);
                }}
            >
                <div className={requestBodyClassName}>
                    {request.reason && (
                        <p className={requestReasonClassName}>
                            <Linked text={request.reason} />
                        </p>
                    )}
                    <Input.Group size="md">
                        <Input
                            type={visible ? "text" : "password"}
                            value={value}
                            autoFocus={focused}
                            autoComplete="off"
                            spellCheck={false}
                            placeholder={request.placeholder ?? "Paste it here"}
                            aria-label={request.label}
                            onChange={(event) => setValue(event.target.value)}
                        />
                        <Input.Addon>
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                className="size-6 rounded text-muted hover:text-text"
                                aria-label={visible ? "Hide" : "Show"}
                                onClick={() => setVisible((v) => !v)}
                            >
                                {visible ? <EyeSlashIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
                            </Button>
                        </Input.Addon>
                    </Input.Group>
                </div>
                <div className={requestActionsClassName}>
                    <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => void answer(null)}>
                        Decline
                    </Button>
                    <Button type="submit" size="xs" disabled={!value || busy}>
                        Save
                    </Button>
                </div>
            </form>
        </RequestFrame>
    );
}
