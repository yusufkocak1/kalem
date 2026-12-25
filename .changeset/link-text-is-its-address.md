---
"@kalem-editor/core": patch
---

Links whose text is their address (`[https://a.com](https://a.com)`) are read as one link. The
address used to swallow the rest of the link, and every save wrapped it once more. A bare address
now ends at the bracket around it, a link's text no longer has another link inside, and addresses
written as plain text get no backslashes (`https://a.com/_x_`).
