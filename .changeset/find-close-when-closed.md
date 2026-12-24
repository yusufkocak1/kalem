---
"@kalem-editor/plugin-find-replace": patch
---

`close()` does nothing while the panel is closed. It gave focus to the editor
even then, taking it from wherever the user was.
