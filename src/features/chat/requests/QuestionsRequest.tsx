import { useRef, useState } from "react";
import {
    ChatCircleDotsIcon,
    CheckCircleIcon,
    CheckIcon,
    CheckSquareIcon,
    CircleIcon,
    PencilSimpleIcon,
    SquareIcon
} from "@phosphor-icons/react";
import type { InputResponse, UserInputAnswer, UserInputQuestion } from "@/proto";
import { shelfGlyphClassName, shelfTextButtonClassName } from "@/features/composer";
import { cn } from "@/lib/cn";
import { Button, MorphHeight } from "@/ui";
import { requestActionsClassName } from "./classNames";
import { RequestFrame, RequestTitle, type Openness } from "./RequestFrame";

/** A question's answer so far: options picked, and text of one's own. */
type Draft = { picked: string[]; custom: string };

const EMPTY: Draft = { picked: [], custom: "" };

function labelsOf(draft: Draft = EMPTY): string[] {
    const custom = draft.custom.trim();
    return custom ? [...draft.picked, custom] : draft.picked;
}

const optionClassName = "flex w-full shrink-0 gap-2 rounded-lg px-2.5 text-left outline-none transition-colors";

/**
 * The agent's questions, a tab each when there are several. A single-choice
 * question moves to the next tab as soon as an option is picked; several
 * choices, or an answer of one's own, take Next. Submit on the last tab
 * sends every answer together, or goes to the first one still unanswered.
 */
export function QuestionsRequest({
    questions,
    openness,
    onAnswer
}: {
    questions: UserInputQuestion[];
    openness: Openness;
    onAnswer: (response: InputResponse) => void;
}) {
    const [step, setStep] = useState(0);
    const [drafts, setDrafts] = useState<Draft[]>(() => questions.map(() => EMPTY));
    // Moved on from what had the focus, which went with the question.
    const moved = useRef(false);
    const question = questions[step];
    if (!question) return null;

    const draft = drafts[step] ?? EMPTY;
    const several = questions.length > 1;
    const last = step === questions.length - 1;
    const custom = draft.custom.trim().length > 0;

    const go = (to: number) => {
        moved.current = true;
        setStep(to);
    };

    const edit = (change: (draft: Draft) => Draft) =>
        setDrafts((all) => all.map((d, i) => (i === step ? change(d) : d)));

    const next = () => {
        if (!labelsOf(draft).length) return;
        if (!last) return go(step + 1);
        const missing = drafts.findIndex((d) => !labelsOf(d).length);
        if (missing !== -1) return go(missing);
        const answers: UserInputAnswer[] = questions.map((q, i) => ({ questionId: q.id, labels: labelsOf(drafts[i]) }));
        onAnswer({ kind: "questions", answers });
    };

    const pick = (label: string) => {
        if (question.multiSelect) {
            edit((d) => ({
                ...d,
                picked: d.picked.includes(label) ? d.picked.filter((p) => p !== label) : [...d.picked, label]
            }));
            return;
        }
        edit(() => ({ picked: [label], custom: "" }));
        // The last one waits for Submit, so the answers can be looked over.
        if (!last) go(step + 1);
    };

    const [Off, On] = question.multiSelect ? [SquareIcon, CheckSquareIcon] : [CircleIcon, CheckCircleIcon];
    const asked = (
        <>
            {question.question}
            {question.multiSelect && <span className="ml-2 text-xs whitespace-nowrap text-muted">Pick any</span>}
        </>
    );

    return (
        <RequestFrame
            icon={ChatCircleDotsIcon}
            verb={several ? `${questions.length} questions` : question.header}
            target={question.question}
            action="Answer"
            openness={openness}
            title={
                several ? (
                    <div
                        role="tablist"
                        aria-label="Questions"
                        className="hide-scrollbar -ml-1 flex h-8 min-w-0 flex-1 items-center gap-1 overflow-x-auto"
                    >
                        {questions.map((q, i) => (
                            <button
                                key={q.id}
                                type="button"
                                role="tab"
                                aria-selected={i === step}
                                onClick={() => setStep(i)}
                                className={cn(shelfTextButtonClassName, i === step ? "bg-hover text-text" : "text-muted")}
                            >
                                {labelsOf(drafts[i]).length > 0 ? (
                                    <CheckIcon className="size-3" weight="bold" />
                                ) : (
                                    <span className="tabular-nums opacity-70">{i + 1}</span>
                                )}
                                {q.header}
                            </button>
                        ))}
                    </div>
                ) : (
                    <RequestTitle>{asked}</RequestTitle>
                )
            }
        >
            <MorphHeight swapKey={question.id}>
                <div
                    ref={(el) => {
                        if (!el || !moved.current) return;
                        moved.current = false;
                        el.focus({ preventScroll: true });
                    }}
                    role={several ? "tabpanel" : undefined}
                    tabIndex={-1}
                    className="outline-none"
                >
                    {several && (
                        <p className="pt-2 pr-2.5 pb-0.5 pl-8.5 leading-5 wrap-anywhere whitespace-pre-wrap text-text">
                            {asked}
                        </p>
                    )}
                    <div
                        role="group"
                        aria-label={question.question}
                        className="flex max-h-[45vh] flex-col gap-0.5 overflow-y-auto pt-2"
                    >
                        {question.options.map((option) => {
                            const selected = draft.picked.includes(option.label);
                            return (
                                <button
                                    key={option.label}
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() => pick(option.label)}
                                    className={cn(
                                        optionClassName,
                                        "items-start py-2",
                                        selected ? "bg-hover" : "hover:bg-hover/60 focus-visible:bg-hover/60"
                                    )}
                                >
                                    <span className={cn(shelfGlyphClassName, "h-5", selected && "text-text")}>
                                        {selected ? <On className="size-4" weight="fill" /> : <Off className="size-4" />}
                                    </span>
                                    <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-5 wrap-anywhere">
                                        <span className={selected ? "text-text" : "text-text/90"}>{option.label}</span>
                                        {option.description && option.description !== option.label && (
                                            <span className="text-xs leading-[17px] text-muted">
                                                {option.description}
                                            </span>
                                        )}
                                    </span>
                                </button>
                            );
                        })}
                        <label
                            className={cn(
                                optionClassName,
                                "cursor-text items-center focus-within:bg-hover/60 hover:bg-hover/60",
                                custom && "bg-hover/60"
                            )}
                        >
                            <span className={cn(shelfGlyphClassName, custom && "text-text")}>
                                <PencilSimpleIcon className="size-3.5" />
                            </span>
                            <input
                                value={draft.custom}
                                onChange={(event) => {
                                    const text = event.target.value;
                                    edit((d) => ({ picked: question.multiSelect ? d.picked : [], custom: text }));
                                }}
                                onKeyDown={(event) => {
                                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                                    event.preventDefault();
                                    next();
                                }}
                                aria-label="Something else"
                                placeholder="Something else…"
                                className="h-9 min-w-0 flex-1 bg-transparent text-text outline-none placeholder:text-muted"
                            />
                        </label>
                    </div>
                    <div className={requestActionsClassName}>
                        {step > 0 && (
                            <Button size="xs" variant="ghost" onClick={() => go(step - 1)}>
                                Back
                            </Button>
                        )}
                        <Button size="xs" disabled={!labelsOf(draft).length} onClick={next}>
                            {last ? "Submit" : "Next"}
                        </Button>
                    </div>
                </div>
            </MorphHeight>
        </RequestFrame>
    );
}
