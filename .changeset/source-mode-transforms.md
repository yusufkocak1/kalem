---
"@kalem-editor/plugin-source-mode": minor
---

New options `toSource` and `fromSource`: the text a document gives is changed
before it is shown in the source box, and what is read from the box before it
is parsed. An application that carries a syntax of its own (`$…$`) through the
parser with escapes can show it to the user without them.
