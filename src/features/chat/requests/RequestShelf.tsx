import { useState } from "react";
import type { InputResponse, SecretRequest } from "@/proto";
import { shelfSectionClassName } from "@/features/composer";
import { MorphHeight } from "@/ui";
import type { InputPart } from "../fold";
import { ApprovalRequest } from "./ApprovalRequest";
import { PlanRequest } from "./PlanRequest";
import { QuestionsRequest } from "./QuestionsRequest";
import type { Openness } from "./RequestFrame";
import { SecretRequestRow } from "./SecretRequestRow";

/** Something the agent waits on: an approval, questions or a plan (`part`), or a secret. */
type Pending = { id: string; part: InputPart } | { id: string; secret: SecretRequest };

/**
 * All the agent waits on, on top of the composer's shelf, in the order it
 * was asked: one open, the rest a row each, which a click opens instead.
 * Answering one opens the next. Keyed by chat.
 */
export function RequestShelf({
    inputs,
    secrets,
    onAnswer
}: {
    inputs: InputPart[];
    secrets: SecretRequest[];
    onAnswer: (requestId: string, response: InputResponse) => void;
}) {
    const pending: Pending[] = [
        ...inputs.map((part) => ({ id: `input:${part.requestId}`, part })),
        ...secrets.map((secret) => ({ id: `secret:${secret.id}`, secret }))
    ];

    // Inputs and secrets come apart, so the order is kept here: a new one
    // goes last, rather than in front of the one being answered.
    const [order, setOrder] = useState<string[]>([]);
    const ids = [
        ...order.filter((id) => pending.some((p) => p.id === id)),
        ...pending.map((p) => p.id).filter((id) => !order.includes(id))
    ];
    if (ids.join("\n") !== order.join("\n")) setOrder(ids);

    const [picked, setPicked] = useState<string | null>(null);
    const [folded, setFolded] = useState<string[]>([]);
    const open = picked && ids.includes(picked) ? picked : ids.find((id) => !folded.includes(id));

    if (!ids.length) return null;

    const opennessOf = (id: string): Openness => ({
        open: id === open,
        onOpen: () => {
            setPicked(id);
            setFolded([]);
        },
        // None opens in its place; one asked after this does.
        onFold: () => {
            setPicked(null);
            setFolded(ids);
        }
    });

    return (
        <div className={shelfSectionClassName}>
            {/* Not remounted: folded, a request keeps what was filled in. */}
            <MorphHeight swapKey={`${open}\n${ids.join("\n")}`} remount={false}>
                {ids.map((id) => {
                    const item = pending.find((p) => p.id === id);
                    if (!item) return null;
                    const openness = opennessOf(id);
                    if ("secret" in item) return <SecretRequestRow key={id} request={item.secret} openness={openness} />;
                    const { request, requestId } = item.part;
                    const onAnswerThis = (response: InputResponse) => onAnswer(requestId, response);
                    switch (request.kind) {
                        case "approval":
                            return (
                                <ApprovalRequest
                                    key={id}
                                    request={request}
                                    openness={openness}
                                    onAnswer={onAnswerThis}
                                />
                            );
                        case "questions":
                            return (
                                <QuestionsRequest
                                    key={id}
                                    questions={request.questions}
                                    openness={openness}
                                    onAnswer={onAnswerThis}
                                />
                            );
                        case "plan":
                            return (
                                <PlanRequest key={id} plan={request.plan} openness={openness} onAnswer={onAnswerThis} />
                            );
                    }
                })}
            </MorphHeight>
        </div>
    );
}
