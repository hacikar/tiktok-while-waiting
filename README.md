# tiktok-while-waiting

Watch TikTok while Claude works. A Claude Code mod for the Claude desktop app on Windows.

After every prompt you send, a row above the prompt asks **"TikTok öffnen?"** (open TikTok?). Click **Ja, öffnen** and TikTok opens as a 700 × 800 popup window in the middle of your screen: Microsoft Edge in app mode, with no address bar and no tabs. Click **Nein** to hide the question until your next prompt.

When Claude finishes its answer, the popup does not vanish mid-video. It closes once you swipe to the next video or the current one ends, and after 5 minutes at most. The same happens when Claude stops to ask you something mid-answer: a permission request, a multiple-choice question, a plan to approve, a folder or branch to pick, or a new-session offer. If you send a new prompt before the popup closes, it stays open, because Claude is working again.

## Install

Type this at the prompt of a Claude Code session:

```
/plugin install tiktok-while-waiting --marketplace hacikar/tiktok-while-waiting
```

Answer `y` to add the marketplace, then pick a scope.

## Requirements

- Windows with Microsoft Edge (included with Windows)
- Node.js 18 or newer on `PATH` (used to watch for the end of a video)

## Signing in

The popup uses its own Edge profile in `%LOCALAPPDATA%\TikTokPopup`, separate from your normal Edge and Chrome. Sign in to TikTok in the popup once; you stay signed in. The mod never handles passwords.

## How it works, and what it touches

- The popup is started with a DevTools port on `127.0.0.1:9333` only, so a small Node script (`hooks/close-after-video.mjs`) can see when a video ends or you swipe, and then closes the popup. The port is reachable from your own computer only, never from the network, and only while the popup is open.
- Closing affects only the popup's own Edge processes (those of the `TikTokPopup` profile). Your other Edge and Chrome windows are never touched.
- The mod does not use the TikTok API and is not affiliated with TikTok.

## Uninstall

```
/plugin uninstall tiktok-while-waiting
```

Delete `%LOCALAPPDATA%\TikTokPopup` to remove the popup's saved login and cache.

## License

MIT, see [LICENSE](LICENSE).
