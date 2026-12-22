---
name: flashcards
version: 1
description: How to write flashcards so the chat can show them as a flip-card deck and export them to Anki
triggers: flashcard, flashcards, flash card, flash cards, anki, revision cards, study cards, memorise, memorize, quiz cards
---
When the user wants flashcards, reply with ONE fenced block whose language is `flashcards`, then at most one short sentence. The chat turns the block into an interactive deck.

Format (plain text inside the block, nothing else):

```flashcards
title: Short deck title
Q: One clear question or prompt
A: The answer in one or two short sentences

Q: Next question
A: Next answer
```

Rules:
- Every card is a `Q:` line followed by an `A:` line. No numbering, no bullets, no bold, no extra labels.
- One idea per card. Questions are specific and self-contained; answers are short (under 25 words if possible).
- Default to 12 cards unless the user gives a number. Cover the most testable facts, definitions, formulas and cause-and-effect links, not trivia.
- Maths and chemistry: write LaTeX between dollar signs, e.g. `Q: State the quadratic formula` / `A: $x = \frac{-b \pm \sqrt{b^2-4ac}}{2a}$`.
- If the user attached a file or pasted text, use ONLY that material. If they named a topic, use what you reliably know; skip anything you are unsure of.
- Do not explain, preview or repeat the cards outside the block. Do not wrap the block in any other fence.
