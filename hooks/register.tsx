import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { IsAsking, WatcherPid } from '../types'

// "Ja" opens TikTok as a phone-sized popup window in the middle of the
// screen: Microsoft Edge in app mode (no address bar, no tabs). It uses its
// own profile folder, so the person signs in to TikTok there once and stays
// signed in. The mod never touches credentials.
const TIKTOK_URL = 'https://www.tiktok.com/foryou'

// The popup's DevTools port, on 127.0.0.1 only. close-after-video.mjs uses it
// to see when a video ends or the person swipes, and then closes the popup.
export const DEBUG_PORT = '9333'

// Centers a 700 x 800 window on the primary screen's work area (shrunk to
// fit on small screens), then starts Edge detached so the call returns at once.
const OPEN_POPUP = [
  'Add-Type -AssemblyName System.Windows.Forms',
  '$a = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea',
  '$w = [Math]::Min(700, $a.Width - 40); $h = [Math]::Min(800, $a.Height - 40)',
  '$x = $a.X + [int](($a.Width - $w) / 2)',
  '$y = $a.Y + [int](($a.Height - $h) / 2)',
  '$dir = Join-Path $env:LOCALAPPDATA "TikTokPopup"',
  `Start-Process msedge -ArgumentList "--app=${TIKTOK_URL}", "--user-data-dir=$dir", "--window-size=$w,$h", "--window-position=$x,$y", "--no-first-run", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=${DEBUG_PORT}"`,
].join('; ')

export const POPUP_ARGV = ['powershell', '-NoProfile', '-NonInteractive', '-Command', OPEN_POPUP] as const

// Closes only the Edge processes of the popup's own profile (TikTokPopup):
// first politely, so Edge can save the login, then by force after 3 s.
// The person's normal Edge and Chrome windows are never touched.
const CLOSE_POPUP = [
  '$ids = @(Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'" | Where-Object { $_.CommandLine -match "TikTokPopup" } | ForEach-Object { $_.ProcessId })',
  'if ($ids.Count -eq 0) { exit 0 }',
  'Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [void]$_.CloseMainWindow() }',
  'Start-Sleep -Seconds 3',
  'Get-Process -Id $ids -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
].join('; ')

export const CLOSE_ARGV = ['powershell', '-NoProfile', '-NonInteractive', '-Command', CLOSE_POPUP] as const

// Starts the watcher as its own detached process and prints its PID. Being
// detached, it outlives a reload of this mod (a reload kills the mod's own
// children), so the popup still closes after a turn in which the mod changed.
export function startWatcherArgv(root: string): readonly string[] {
  const script = `${root}\\hooks\\close-after-video.mjs`.replace(/\//g, '\\')
  return [
    'powershell',
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `$env:TIKTOK_POPUP_PORT = '${DEBUG_PORT}'; (Start-Process node -ArgumentList '"${script}"' -WindowStyle Hidden -PassThru).Id`,
  ]
}

// Stops a watcher by PID, but only if that PID still is our watcher (a PID
// can be reused by another program after the watcher ended).
export function stopWatcherArgv(pid: number): readonly string[] {
  return [
    'powershell',
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" | Where-Object { $_.CommandLine -match 'close-after-video' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
  ]
}

const isAsking = atom({ plugin: 'tiktok-while-waiting', key: 'isAsking' } as const, false as IsAsking)
// Kept in session state, so it survives a reload of the mod.
const watcherPid = atom({ plugin: 'tiktok-while-waiting', key: 'watcherPid' } as const, null as WatcherPid)

// Stops the waiting watcher, if one runs, and forgets its PID.
async function stopWatcher($: EngineInterface): Promise<void> {
  const pid = await read($, watcherPid).catch(() => null)
  if (pid === null) {
    return
  }
  await update($, watcherPid, () => null).catch(() => undefined)
  await $.process.run(stopWatcherArgv(pid)).catch(() => undefined)
}

// Prints how many Edge processes of the popup's own profile run.
export const COUNT_POPUP_ARGV = [
  'powershell',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  '@(Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'" | Where-Object { $_.CommandLine -match "TikTokPopup" }).Count',
] as const

// Whether the TikTok popup is open. On a failed check, assume it is not.
async function isPopupOpen($: EngineInterface): Promise<boolean> {
  const counted = await $.process.run(COUNT_POPUP_ARGV).catch(() => null)
  return counted !== null && counted.exitCode === 0 && Number.parseInt(counted.stdout.trim(), 10) > 0
}

// Tools whose call waits until the person picks or approves something.
const WAITS_FOR_PERSON: ReadonlySet<string> = new Set([
  'AskUserQuestion',
  'ExitPlanMode',
  'mcp__ccd_directory__request_directory',
  'mcp__ccd_directory__change_directory',
  'mcp__ccd_directory__propose_branch',
])

// Whether this tool call waits for the person. A start_session call waits
// only as an "offer" (New session / Do it here); other kinds start at once.
export function waitsForPerson(tool: string, args: object): boolean {
  if (WAITS_FOR_PERSON.has(tool)) {
    return true
  }
  if (tool === 'mcp__ccd_session__start_session') {
    return 'initiation' in args && args.initiation === 'offer'
  }
  return false
}

// Starts a fresh watcher: the popup closes once the person swipes to the next
// video or the current one ends. Closes the popup directly if it cannot start.
async function startWatcher($: EngineInterface): Promise<void> {
  await stopWatcher($).catch(() => undefined)
  const env = await $.process.hookEnv().catch(() => null)
  const root = env?.CLAUDE_PLUGIN_ROOT
  const started = root ? await $.process.run(startWatcherArgv(root)).catch(() => null) : null
  const pid = started && started.exitCode === 0 ? Number.parseInt(started.stdout.trim(), 10) : Number.NaN

  if (Number.isNaN(pid)) {
    await $.process.run(CLOSE_ARGV).catch(() => undefined)
  } else {
    await update($, watcherPid, () => pid).catch(() => undefined)
  }
}

export const register: Register = on => {
  // Every prompt the person sends brings the question back. A new prompt
  // also means Claude works again, so a pending close is called off.
  on('prompt.submit', async ($, e, next) => {
    // A failed step here must never hold up the prompt itself.
    await stopWatcher($).catch(() => undefined)
    await update($, isAsking, () => true).catch(() => undefined)

    return next(e)
  })

  // When Claude finishes its answer, the TikTok popup closes, but only once
  // the person swipes to the next video or the current one ends (5 min at most).
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    // Only the main conversation's answer counts, not a subagent's run.
    if (e.agentId !== undefined) {
      return result
    }

    await startWatcher($).catch(() => undefined)

    return result
  })

  // Claude asks for permission mid-turn: the person has to answer, so TikTok
  // closes after the current video, as at the end of a turn. The hook only
  // watches; it never answers the permission request itself.
  on('classic.PermissionRequest', async ($, e, next) => {
    await startWatcher($).catch(() => undefined)

    return next(e)
  })

  // The same whenever Claude calls a tool that waits for the person to pick
  // something: a multiple-choice question, a plan to approve, a folder, a
  // branch name, or a "new session or here?" offer.
  on('tool.call', async ($, e, next) => {
    if (!waitsForPerson(e.tool, e)) {
      return next(e)
    }

    await startWatcher($).catch(() => undefined)
    const result = await next(e)
    // The person has answered and Claude works on: a popup still open stays
    // open until the turn ends, so the watcher is called off.
    await stopWatcher($).catch(() => undefined)
    // Claude works again, like after a prompt: offer TikTok again, unless the
    // popup is open already.
    if (!(await isPopupOpen($))) {
      await update($, isAsking, () => true).catch(() => undefined)
    }

    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await read($, isAsking))) {
      return next(e)
    }

    const { Box, Button, Text } = $.ui.resolve(e)

    const openTikTok = async () => {
      await update($, isAsking, () => false)
      try {
        const { exitCode } = await $.process.run(POPUP_ARGV)
        if (exitCode !== 0) {
          $.ui.toast('TikTok-Fenster konnte nicht geöffnet werden.')
        }
      } catch {
        $.ui.toast('TikTok-Fenster konnte nicht geöffnet werden.')
      }
    }

    return (
      <Box>
        <Text>TikTok öffnen? </Text>
        <Button key="ja" label="Ja, öffnen" onPress={openTikTok} />
        <Text> </Text>
        <Button
          key="nein"
          label="Nein"
          onPress={() => update($, isAsking, () => false)}
        />
      </Box>
    )
  })
}
