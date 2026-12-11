# UI contract: category form messages

The add/edit category screen is the only interface that changes.

## Pure functions (`@/lib/gradebook-form`)

```ts
categoryNameProblem(name: string, others: { name: string }[], periodName: string): string | null
categoryWeightProblem(weightText: string, others: { weight: number | null }[]): string | null
```

Both return `null` when there is no problem, otherwise the message to show. Neither throws.

## Screen behaviour

| Situation | Under the field | Save button |
|-----------|-----------------|-------------|
| Total > 100% | Weight message, `accessibilityRole="alert"` | Disabled |
| Name repeated in period | Name message, `accessibilityRole="alert"` | Disabled |
| Both | Both messages | Disabled |
| Neither | Existing weight hint only | Enabled |

Message text is in research.md, section 7. Messages state the numbers or name involved and what to change.
