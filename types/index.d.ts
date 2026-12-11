export type IsAsking = boolean

// PID of the detached close-after-video watcher, or null when none runs.
export type WatcherPid = number | null

declare module 'claude-code' {
  interface PluginState {
    'tiktok-while-waiting': { isAsking: IsAsking; watcherPid: WatcherPid }
  }
}
