# SMC

SMC is a userscript for [smartest.bg](https://www.smartest.bg) test sessions. It keeps the page marked visible when you switch tabs, copies question text with a prompt, and overlays suggested answers from the text you paste back.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) or a compatible userscript manager.
2. Open the raw script:
   https://raw.githubusercontent.com/testtopki/smc-9x4k2/main/smartest-helper.user.js
3. Confirm the install.

## Keys

| Key | Action |
| --- | --- |
| `C` | Copy the current question with a prompt |
| `Shift+C` | Copy all questions with a prompt |
| `V` | Read answers from the clipboard and apply them |
| `Ctrl+V` | Same, when focus is outside a text field |
| `X` | Clear saved answers and highlights |
| `Alt+P` | Toggle whether pasting into answer fields is allowed (saved) |

Shortcuts are read from the physical key (`e.code`), so they work on the Bulgarian layout where the C, V and X keys type `ц`, `ж` and `ь`. Hotkeys are ignored while typing in an answer field.

## Updates

The script checks `main` for a newer version. Bump `@version` in the userscript header before pushing a release.

## Behaviour

- Answers are keyed by question number and cleared when a different test loads in the same tab.
- A question that allows one answer gets one highlight. If the pasted text lists several letters, only the first is used and the toast says so.
- Prose after a letter answer (`Q10: B`, then a closing line) is ignored instead of being glued onto the answer.
- If the browser blocks the clipboard, the toast says so instead of claiming a copy.

## Tests

```
node test/parser.test.mjs
```

## Notes

- The script reads the page and the clipboard. It does not send data anywhere.
- Answers are suggestions from the text you paste. Check them before submitting.
- Tested with Tampermonkey on Chrome and Edge.
