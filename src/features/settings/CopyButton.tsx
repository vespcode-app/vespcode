import { CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { IconButton } from "@/ui";
import { useCopy } from "@/lib/clipboard";

/** Copies `text`; the icon turns into a check for a moment. */
export function CopyButton({ text, label = "Copy path" }: { text: string; label?: string }) {
    const [copied, copy] = useCopy();

    return (
        <IconButton label={label} tooltip={copied ? "Copied" : label} onClick={() => copy(text)}>
            {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
        </IconButton>
    );
}
