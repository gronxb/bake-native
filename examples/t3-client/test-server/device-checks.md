# Checks on a device

One pass on each host: Windows, Android, iOS, macOS. Write down the platform, OS version, commit of the app, commit of
the host, and for each line `pass`, `fail` or `not run`. Take a picture at each line marked **P** and look at it.

## Before

1. Build a debug host with the app's six modules (`bake-modules.json`). Only the debug build may allow plain `http://`.
2. Start the server on the machine the device can reach: `npm run test-server -- 4179 <address>`. It prints the
   pairing link. `<address>` is an address of that machine; without it only the machine itself can connect.
3. `T` below stands for `http://<address>:4179/test`, called with `curl`.

## First: what no other run can show (about 15 minutes)

On a phone, do 14 and 15 right after these: they need the real keyboard.

| | Do | Must be seen |
|---|---|---|
| 1 | Open the app for the first time | The pairing screen, no error. Note the time to the first screen **P** |
| 2 | Type the pairing link with the code `WRONGCODE`, connect | A reason in words; nothing is saved |
| 3 | Type the right link, connect | The thread list. This is our `fetch` and `WebSocket`. Note the time and the memory **P** |
| 4 | Close the app fully, open it again | The list, without pairing again: the saved server, and the token in the secure storage |
| 5 | Turn the network off, wait 10 s, turn it on | It says that the server is away, then connects again without a tap |
| 6 | Put the app in the background for 2 minutes; meanwhile call `T/rename?id=cache&title=New` | Back in the app the list shows `New` within a few seconds |
| 7 | Open the thread with 1,040 messages; scroll up to the first one | The rows do not jump when older ones arrive; `Signing in sends me back` is at the top **P** |
| 8 | Scroll to the end, call `T/write?id=cache` | The answer grows, the end stays in view |
| 9 | Do the same after scrolling up by one screen | The rows on the screen stay where they are; "Scroll to end" appears |

## Thread

| | Do | Must be seen |
|---|---|---|
| 10 | Look at headings, a table, code, a quote, a link, Korean text | As in the picture of the web build; code scrolls sideways **P** |
| 11 | Open "Worked for", then a command and an edit | Output and coloured lines **P** |
| 12 | Restart the server, call `T/keep?id=cache`, open the thread, open "Worked for" | All four steps arrive; an opened command loads its output |
| 13 | Copy a code block, paste it into the message field | The same text |

## Message field

| | Do | Must be seen |
|---|---|---|
| 14 | Tap the field on a phone | The field stands on the keyboard, and the last message is still in view **P** |
| 15 | Type Korean, with composition: `안녕하세요` | No doubled or lost letters; Return during composition does not send |
| 16 | Type six lines, then delete them | The field grows and shrinks; the list stays at its end **P** |
| 17 | Return on a desktop; Return on a phone | Sends; makes a new line |
| 18 | Send, then send again while it works, then Stop | Both messages are there, then "Stopped" |
| 19 | Call `T/refuse`, send | A reason, and the text is back in the field |
| 20 | Choose another model | Its name in the field |
| 21 | Type a draft, open another thread, come back | The draft is there |

## Approvals and questions

| | Do | Must be seen |
|---|---|---|
| 22 | `T/ask?id=cache&kind=command`, allow | The card, "Needs approval" in the list; both go away **P** |
| 23 | `kind=long` | The text scrolls inside the card to `rm -rf build U+202Etxt.exe`; the buttons stay in view |
| 24 | `kind=questions`: choose, write own words with the keyboard open, answer | The field is not covered; "You answered" in the thread **P** |
| 25 | `kind=message`: write own words, Skip | The words are now in the message field |

## The window and the system

| | Do | Must be seen |
|---|---|---|
| 26 | Phone: rotate in a thread. Desktop: drag the window from narrow to wide | One column, then list beside thread; the same thread stays open **P** |
| 27 | Switch to dark mode | All text can be read **P** |
| 28 | Phone: the system's back gesture in a thread | The list, not the end of the app |
| 29 | Screen reader: list, a step, a choice, Send | Each says its name, role and state |
| 30 | "Servers", remove the server, open the app again | The pairing screen, also after the restart |

## A fault

Make a small case outside the app and run it on the same host. The line in #1170 names the host, whether the small case
shows it too, and how much it hurts normal use. Report a crash, a hang, lost input or lost data at once.
