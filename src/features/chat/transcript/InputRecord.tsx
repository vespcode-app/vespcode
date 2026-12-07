import { use, type ComponentType, type ReactNode } from "react";
import { ChatCircleDotsIcon, CheckCircleIcon, ClipboardTextIcon, ShieldWarningIcon } from "@phosphor-icons/react";
import type { InputRequest, InputResponse, UserInputQuestion } from "@/proto";
import { cn } from "@/lib/cn";
import { Tooltip } from "@/ui";
import type { InputPart } from "../fold";
import { ChatCwd } from "./context";
import { lineBodyClassName, lineClassName, targetClassName, verbClassName } from "./line";
import { Markdown } from "./Markdown";
import { chipContent, iconOf } from "./tools";

/** What a call asked to do, in a few words: "Run bun run lint", "Edit lib.rs". */
function approvalSummary(request: Extract<InputRequest, { kind: "approval" }>, cwd?: string): string {
    if (!request.call) return request.title;
    const { label, detail } = chipContent(request.call, cwd);
    return detail ? `${label} ${detail}` : request.title;
}

/** A line as a tool call's: what happened, and what it was about. It shimmers while it waits on the user. */
function RecordLine({
    icon: Icon,
    verb,
    pending = false,
    children
}: {
    icon: ComponentType<{ className?: string }>;
    verb: string;
    pending?: boolean;
    children?: ReactNode;
}) {
    return (
        <div className={lineClassName}>
            <Icon className="size-3.5 shrink-0 text-muted" />
            <span className={cn(verbClassName, pending && "shimmer")}>{verb}</span>
            {children && <span className={targetClassName}>{children}</span>}
        </div>
    );
}

const DECISIONS = { allow: "Allowed", allowSession: "Allowed for this session", deny: "Denied" } as const;

/**
 * What the agent asked mid-turn, as the transcript keeps it: the approval
 * and how it went, the questions and their answers, or the plan. While it
 * waits it's answered on the composer's shelf.
 */
export function InputRecord({ part }: { part: InputPart }) {
    const cwd = use(ChatCwd);
    const { request, response, resolved } = part;
    const pending = !resolved;

    if (request.kind === "approval") {
        const decision = response?.kind === "approval" ? response.decision : undefined;
        return (
            <RecordLine
                icon={request.call ? iconOf(request.call) : ShieldWarningIcon}
                verb={pending ? "Needs approval" : decision ? DECISIONS[decision] : "Not answered"}
                pending={pending}
            >
                {approvalSummary(request, cwd)}
            </RecordLine>
        );
    }

    if (request.kind === "questions") {
        return <QuestionsRecord questions={request.questions} response={response} pending={pending} />;
    }

    // The shelf shows the plan while it waits.
    if (pending) return <RecordLine icon={ClipboardTextIcon} verb="Plan ready" pending />;
    return <PlanRecord plan={request.plan} response={response} />;
}

function QuestionsRecord({
    questions,
    response,
    pending
}: {
    questions: UserInputQuestion[];
    response?: InputResponse;
    pending: boolean;
}) {
    const several = questions.length > 1;
    const first = questions[0];
    const answers = response?.kind === "questions" ? response.answers : undefined;
    const count = `${questions.length} questions`;

    if (!answers) {
        return (
            <RecordLine icon={ChatCircleDotsIcon} verb={pending ? "Asking" : "Not answered"} pending={pending}>
                {several ? count : first?.question}
            </RecordLine>
        );
    }
    return (
        <div className="flex flex-col">
            <RecordLine icon={ChatCircleDotsIcon} verb={several ? `Asked ${count}` : "Asked"}>
                {!several && first?.question}
            </RecordLine>
            <dl className={lineBodyClassName}>
                {questions.map((question) => {
                    const labels = answers.find((a) => a.questionId === question.id)?.labels ?? [];
                    const header = <dt className={verbClassName}>{question.header}</dt>;
                    return (
                        <div
                            key={question.id}
                            className="flex min-h-6.5 min-w-0 gap-2 py-[3px] text-[13px] leading-5 compact:min-h-5.5 compact:py-px"
                        >
                            {several ? (
                                <Tooltip>
                                    <Tooltip.Trigger render={header} />
                                    <Tooltip.Content side="top">{question.question}</Tooltip.Content>
                                </Tooltip>
                            ) : (
                                <dt className="sr-only">{question.header}</dt>
                            )}
                            <dd className="min-w-0 wrap-anywhere whitespace-pre-wrap text-muted">
                                {labels.length ? labels.join(", ") : "—"}
                            </dd>
                        </div>
                    );
                })}
            </dl>
        </div>
    );
}

/** An answered plan: the plan, and what became of it. */
function PlanRecord({ plan, response }: { plan: string; response?: InputResponse }) {
    const outcome = response?.kind === "plan" ? response : undefined;
    const footer = outcome?.approve ? (
        <span className="flex items-center gap-1.5 text-success">
            <CheckCircleIcon className="size-3.5" />
            Approved — implementing
        </span>
    ) : outcome ? (
        <span className="flex min-w-0 items-center gap-1.5">
            <ClipboardTextIcon className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">
                Kept planning{outcome.feedback ? ` — ${outcome.feedback}` : ""}
            </span>
        </span>
    ) : (
        "Not answered"
    );
    return (
        <div className="overflow-hidden rounded-lg border border-border/80 bg-surface">
            <div className="flex h-7.5 items-center gap-1.5 border-b border-border/80 px-3 text-xs text-muted">
                <ClipboardTextIcon className="size-3.5" />
                Plan
            </div>
            <div className="max-h-96 overflow-y-auto px-3 py-2.5">
                <Markdown className="markdown-small">{plan || "_The plan is empty._"}</Markdown>
            </div>
            <div className="flex h-7.5 items-center border-t border-border/80 px-3 text-xs text-muted">{footer}</div>
        </div>
    );
}
