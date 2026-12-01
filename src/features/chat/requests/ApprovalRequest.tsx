import { use } from "react";
import { ShieldWarningIcon } from "@phosphor-icons/react";
import type { InputRequest, InputResponse } from "@/proto";
import { cn } from "@/lib/cn";
import { Button } from "@/ui";
import { ChatCwd } from "../transcript/context";
import { iconOf, shortPath, singleLine } from "../transcript/tools";
import { requestActionsClassName, requestBodyClassName, requestBoxClassName, requestReasonClassName } from "./classNames";
import { RequestFrame, type Openness } from "./RequestFrame";

const codeClassName = cn(requestBoxClassName, "max-h-40 px-3 py-[9px] font-mono text-xs leading-[18px]");

/** A call the agent may make only if allowed: once, for the session, or not. */
export function ApprovalRequest({
    request,
    openness,
    onAnswer
}: {
    request: Extract<InputRequest, { kind: "approval" }>;
    openness: Openness;
    onAnswer: (response: InputResponse) => void;
}) {
    const cwd = use(ChatCwd);
    const call = request.call;
    const decide = (decision: "allow" | "allowSession" | "deny") => onAnswer({ kind: "approval", decision });

    let detail: string | undefined;
    if (call?.kind === "exec") detail = call.command;
    else if (call?.kind === "editFile" || call?.kind === "writeFile" || call?.kind === "readFile") {
        detail = shortPath(call.path, cwd);
    } else if (call?.kind === "webFetch") detail = call.url;
    else if (call?.kind === "webSearch") detail = call.query;
    else if (call?.kind === "mcp" || call?.kind === "unknown") {
        detail = call.input === undefined ? undefined : JSON.stringify(call.input, null, 2);
    }
    const exec = call?.kind === "exec";
    const preview = call?.kind === "editFile" ? call.newString : call?.kind === "writeFile" ? call.content : undefined;

    return (
        <RequestFrame
            icon={call ? iconOf(call) : ShieldWarningIcon}
            verb={request.title}
            target={singleLine(detail ?? request.reason ?? "")}
            code={exec}
            action="Review"
            title={request.title}
            openness={openness}
        >
            {(request.reason || detail || preview) && (
                <div className={requestBodyClassName}>
                    {request.reason && (
                        <p className={cn(requestReasonClassName, !detail && !preview && "pb-0")}>{request.reason}</p>
                    )}
                    <div className="flex flex-col gap-2">
                        {detail && (
                            <pre className={cn(codeClassName, "wrap-anywhere whitespace-pre-wrap")}>
                                {exec ? `$ ${detail}` : detail}
                            </pre>
                        )}
                        {preview && <pre className={cn(codeClassName, "whitespace-pre text-success/90")}>{preview}</pre>}
                    </div>
                </div>
            )}
            <div className={requestActionsClassName}>
                <Button variant="ghost" size="xs" onClick={() => decide("deny")}>
                    Deny
                </Button>
                <Button variant="secondary" size="xs" onClick={() => decide("allowSession")}>
                    Allow for this session
                </Button>
                <Button size="xs" onClick={() => decide("allow")}>
                    Allow
                </Button>
            </div>
        </RequestFrame>
    );
}
