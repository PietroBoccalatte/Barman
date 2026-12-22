---
name: mermaid
version: 2
description: Writing valid Mermaid diagrams quickly
triggers: diagram, flowchart, flow chart, mermaid, sequence diagram, architecture diagram, uml, erd, er diagram, gantt, state machine, state diagram, mind map, mindmap, class diagram, pie chart, draw a, visualize, visualise
---
# Mermaid diagrams

Write ONE fenced block with the language `mermaid`, then at most two sentences outside it. Nothing but diagram code inside the block. The app checks and repairs diagrams itself, so don't explain or double-check; just write valid code the first time.

Pick one type; its keyword is the first line:
- processes, architecture, data flow, hardware → `flowchart TD` (top-down, not LR)
- messages over time → `sequenceDiagram`; states → `stateDiagram-v2`; classes → `classDiagram`; tables → `erDiagram`; schedule → `gantt`; ideas → `mindmap`

Rules:
- Small: about 12 nodes or fewer, labels of 1–5 words. Split big systems into several diagrams.
- NEVER mix syntaxes: `participant`, `->>`, `-->>` exist only in sequenceDiagram; `subgraph`, `-->|text|`, `[( )]` only in flowchart.
- flowchart: every node has an id, then a double-quoted label: `A["Label (with parens)"]`. Shapes: `A["box"]` `B("rounded")` `C{"decision"}` `D[("database")]`. Arrows: `A --> B`, `A -->|"text"| B`, `A <--> B`. Group with `subgraph G["Title"]` … `end`. One statement per line.
- Never use `end`, `graph`, `style`, `class`, `click` as ids; use short ids like A, CPU, MEM.

```mermaid
flowchart TD
    IN["Input"] -->|"data"| MEM[("Memory")]
    subgraph CPU["CPU"]
        CU["Control Unit"]
        ALU["ALU"]
        CU -->|"signals"| ALU
    end
    MEM <--> CU
    CU --> OUT["Output"]
```

```mermaid
sequenceDiagram
    participant U as User
    participant S as Server
    U->>S: Request
    S-->>U: Response
```
