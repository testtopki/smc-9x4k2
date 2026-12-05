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

Shortcuts are ignored while typing in an answer field.

## Updates

The script checks `main` for a newer version. Bump `@version` in the userscript header before pushing a release.

## Notes

- The script reads the page and the clipboard. It does not send data anywhere.
- Answers are suggestions from the text you paste. Check them before submitting.
- Tested with Tampermonkey on Chrome and Edge.
