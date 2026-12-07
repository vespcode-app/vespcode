import { cn } from "@/lib/cn";
import { inlineCode, type ReleaseNotes } from "./parse";

/** One release's notes, group by group: a heading, then a bulleted list, an item to a bullet. */
export function Notes({ notes, className }: { notes: ReleaseNotes; className?: string }) {
    return (
        <div className={cn("flex flex-col gap-5", className)}>
            {notes.groups.map((group, i) => (
                <section key={i} className="flex flex-col gap-1.5">
                    {group.title && <h3 className="text-[13px] font-medium text-text">{group.title}</h3>}
                    <ul className="list-disc pl-[18px] text-sm leading-6 text-text marker:text-muted">
                        {group.items.map((item, j) => (
                            <li key={j}>
                                <Inline text={item} />
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
        </div>
    );
}

function Inline({ text }: { text: string }) {
    return inlineCode(text).map((run, i) =>
        i % 2 ? (
            <code key={i} className="rounded-[4px] bg-raised px-[5px] py-px font-mono text-[12.5px] text-text">
                {run}
            </code>
        ) : (
            run
        )
    );
}
