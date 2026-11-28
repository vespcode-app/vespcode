import { SegmentedControl, Select } from "@/ui";

export type Option<T extends string> = { value: T; label: string };

/** A setting picked from a dropdown of `options`; `label` names it for screen readers. */
export function OptionSelect<T extends string>({
    options,
    value,
    onChange,
    label
}: {
    options: readonly Option<T>[];
    value: T;
    onChange: (value: T) => void;
    label: string;
}) {
    return (
        <Select
            items={options}
            value={value}
            onValueChange={(next: T | null) => {
                if (next !== null) onChange(next);
            }}
        >
            <Select.Trigger aria-label={label}>
                <Select.Value />
            </Select.Trigger>
            <Select.Content>
                {options.map((option) => (
                    <Select.Item key={option.value} value={option.value}>
                        {option.label}
                    </Select.Item>
                ))}
            </Select.Content>
        </Select>
    );
}

/** A setting picked from a row of `options`, side by side; `label` names it for screen readers. */
export function OptionSegments<T extends string>({
    options,
    value,
    onChange,
    label
}: {
    options: readonly Option<T>[];
    value: T;
    onChange: (value: T) => void;
    label: string;
}) {
    return (
        <SegmentedControl<T> size="xs" value={value} onValueChange={onChange} aria-label={label}>
            {options.map((option) => (
                <SegmentedControl.Item key={option.value} value={option.value}>
                    {option.label}
                </SegmentedControl.Item>
            ))}
        </SegmentedControl>
    );
}
