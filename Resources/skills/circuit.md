---
name: circuit
version: 1
description: Drawing circuit diagrams in the chat from a short netlist
triggers: circuit, schematic, resistor, capacitor, inductor, voltage divider, potential divider, ammeter, voltmeter, internal resistance, rc circuit, rl circuit, rlc, series circuit, parallel circuit, battery and, draw a circuit, circuit diagram, led circuit, ldr, thermistor
---
# Circuit diagrams

To show a circuit, write ONE fenced block with the language `circuit`, then at most two sentences outside it. The app draws a proper schematic from your netlist, so don't describe the wiring in words and don't draw it with text characters. Never use mermaid for circuits.

Netlist format, one part per line: `NAME node1 node2 [value] [options]`
- Ground is the node called `gnd` (or `0`). Every other node is a name you choose (`in`, `out`, `a`, `n1`…).
- Optional first line: `title: Potential divider`
- Part names start with: `R` resistor · `RV` variable resistor · `LDR` · `TH` thermistor · `C` capacitor (add `polar` for electrolytic) · `L` inductor · `V` or `B` battery · `E` single cell · `V1 a b ac 5V` AC source · `I` current source · `D` diode · `LED` · `LAMP` · `S` switch (add `closed` or leave open) · `A` ammeter · `VM` voltmeter · `M` motor.
- Values: `1k`, `4.7k`, `100n`, `10u`, `5V`, `20m` (units are added for you). Use `label="ε"` to change the name shown.
- Direction matters for batteries, cells, diodes and LEDs: the FIRST node is the positive / anode side.

How it is laid out: the first node of each part is drawn on a top rail and ground on the bottom rail. A part between a node and `gnd` hangs between the rails; a part between two nodes sits in the top rail. Write parts in the order you would trace the circuit, starting with the source, so the picture reads left to right.

Example, potential divider with a meter:
```circuit
title: Potential divider
V1 vin gnd 9V
R1 vin out 2k
R2 out gnd 1k
VM1 out gnd
```

Limits: no transistors, op-amps or ICs, and no bridge circuits (Wheatstone) yet; at most 40 parts. For those, describe the circuit in words or use a mermaid flowchart of the blocks. After the diagram, give any calculation (values, currents, voltages) in normal text with LaTeX.
