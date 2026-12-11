// Waits until the person swipes to the next TikTok video or the current one
// finishes, then closes the TikTok popup window.
//
// The popup is started with --remote-debugging-port on 127.0.0.1 (see
// register.tsx). This script talks to it over the Chrome DevTools Protocol:
// it watches the playing <video> in the TikTok page and closes the browser
// gracefully, so Edge can save the login.
//
// Exit codes: 0 closed (or nothing to close), 2 popup not reachable over
// the debugging port (the popup is then closed directly, see closeDirectly).

import { execFileSync } from 'node:child_process'

const PORT = Number(process.env.TIKTOK_POPUP_PORT || 9333)
const BASE = 'http://127.0.0.1:' + PORT
// Never wait longer than this, even if no video ends and nobody swipes.
const MAX_WAIT_MS = 5 * 60 * 1000

async function getJson(path) {
  const res = await fetch(BASE + path)
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return res.json()
}

// One CDP command over a fresh WebSocket connection.
function cdp(wsUrl, method, params) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params: params || {} }))
    ws.onmessage = msg => {
      const data = JSON.parse(msg.data)
      if (data.id !== 1) return
      ws.close()
      if (data.error) reject(new Error(data.error.message))
      else resolve(data.result)
    }
    ws.onerror = () => reject(new Error('WebSocket error'))
  })
}

// Runs inside the TikTok page. Resolves with why it ended.
const WATCH_IN_PAGE = `new Promise(resolve => {
  const playing = () => [...document.querySelectorAll('video')]
    .find(v => !v.paused && v.readyState > 1) || null
  let video = playing()
  let src = video ? video.currentSrc : ''
  let last = video ? video.currentTime : 0
  const finish = why => { clearInterval(timer); clearTimeout(cap); resolve(why) }
  const cap = setTimeout(() => finish('timeout'), ${MAX_WAIT_MS})
  const timer = setInterval(() => {
    const now = playing()
    if (!video) {
      video = now; src = now ? now.currentSrc : ''; last = now ? now.currentTime : 0
      return
    }
    // Swiped: another video plays, or the same element got a new source.
    if ((now && now !== video) || video.currentSrc !== src) return finish('scroll')
    // Finished: the video ended, or looped back to the start.
    if (video.ended || (last > 1 && video.currentTime + 0.5 < last)) return finish('ended')
    last = video.currentTime
  }, 300)
})`

// Fallback when the popup is not reachable over its port (e.g. opened by an
// older version of the mod): close only the popup's Edge processes directly.
function closeDirectly() {
  const ps = [
    '$ids = @(Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'" | Where-Object { $_.CommandLine -match "TikTokPopup" } | ForEach-Object { $_.ProcessId })',
    'if ($ids.Count -eq 0) { exit 0 }',
    'Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [void]$_.CloseMainWindow() }',
    'Start-Sleep -Seconds 3',
    'Get-Process -Id $ids -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
  ].join('; ')
  execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' })
}

async function main() {
  let targets
  try {
    targets = await getJson('/json/list')
  } catch {
    closeDirectly()
    process.exit(2)
  }
  const page = targets.find(t => t.type === 'page' && /tiktok\.com/.test(t.url))
  const { webSocketDebuggerUrl: browserWs } = await getJson('/json/version')

  if (page) {
    try {
      const result = await cdp(page.webSocketDebuggerUrl, 'Runtime.evaluate', {
        expression: WATCH_IN_PAGE,
        awaitPromise: true,
        returnByValue: true,
      })
      console.log('reason: ' + (result.result && result.result.value))
    } catch {
      // The page went away (closed by hand or navigated): close the rest.
    }
  }

  try {
    await cdp(browserWs, 'Browser.close')
  } catch {
    // Already closed.
  }
}

main().catch(() => process.exit(2))
