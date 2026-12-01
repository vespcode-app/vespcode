import { useState } from "react";
import { ClipboardTextIcon } from "@phosphor-icons/react";
import type { InputResponse } from "@/proto";
import { cn } from "@/lib/cn";
import { Button, Input } from "@/ui";
import { Markdown } from "../transcript/Markdown";
import { requestActionsClassName, requestBodyClassName, requestBoxClassName } from "./classNames";
import { RequestFrame, type Openness } from "./RequestFrame";

/** The plan at the shelf's size: its headings barely over its text, the first without a margin (`!`: `index.css` is unlayered). */
const planClassName = cn(
    requestBoxClassName,
    "max-h-[40vh] px-3.5 py-3",
    "[&_[data-streamdown^=heading-]]:text-[13px]! [&_[data-streamdown^=heading-]]:mt-2.5!",
    "[&_[data-streamdown^=heading-]:first-child]:mt-0!"
);

/** A plan's first heading or line, as its folded row names it. */
function planName(plan: string): string {
    const line = plan.split("\n").find((l) => l.trim()) ?? "";
    return line.replace(/^[#>\s*-]+/, "").replace(/[*_`]/g, "").trim() || "Ready for review";
}

/** Plan mode's plan: implement it, or keep planning, with feedback or without. */
export function PlanRequest({
    plan,
    openness,
    onAnswer
}: {
    plan: string;
    openness: Openness;
    onAnswer: (response: InputResponse) => void;
}) {
    const [feedback, setFeedback] = useState("");
    const keepPlanning = () => onAnswer({ kind: "plan", approve: false, feedback: feedback.trim() || undefined });
    return (
        <RequestFrame
            icon={ClipboardTextIcon}
            verb="Plan"
            target={planName(plan)}
            action="Review"
            title="Plan ready for review"
            openness={openness}
        >
            <div className={cn(requestBodyClassName, "flex flex-col gap-2.5")}>
                <div className={planClassName}>
                    <Markdown className="markdown-small">{plan || "_The plan is empty._"}</Markdown>
                </div>
                <Input
                    size="md"
                    value={feedback}
                    aria-label="What should change"
                    placeholder="What should change? (keeps planning)"
                    onChange={(event) => setFeedback(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing && feedback.trim()) keepPlanning();
                    }}
                />
            </div>
            <div className={requestActionsClassName}>
                <Button variant="ghost" size="xs" onClick={keepPlanning}>
                    Keep planning
                </Button>
                <Button size="xs" onClick={() => onAnswer({ kind: "plan", approve: true })}>
                    Approve and implement
                </Button>
            </div>
        </RequestFrame>
    );
}
