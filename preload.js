// The small, safe set of things the chat app is allowed to ask the computer for.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  setUnread: (count) => ipcRenderer.send('unread', count),
  setAppIcon: (icons) => ipcRenderer.send('app-icon', icons),
  popoutOnTop: (on) => ipcRenderer.send('popout-on-top', on),
  // Activity: tell the app which parts are on; hear what you're playing or listening to.
  setActivityPrefs: (p) => ipcRenderer.send('activity-prefs', p),
  activityNow: () => ipcRenderer.invoke('activity-now'),
  onActivity: (cb) => ipcRenderer.on('activity', (_e, a) => cb(a)),
  notify: (n) => ipcRenderer.send('notify', n),
  clearNotifications: (tag) => ipcRenderer.send('clear-notifications', tag),
  show: () => ipcRenderer.send('show'),
  version: () => ipcRenderer.invoke('version'),
  isFocused: () => ipcRenderer.invoke('focused'),
  loginItem: (on) => ipcRenderer.invoke('login-item', on),
  checkUpdates: () => ipcRenderer.invoke('check-updates'),
  installUpdate: () => ipcRenderer.send('install-update'),
  onOpenChat: (fn) => ipcRenderer.on('open-chat', (_e, tag) => fn(tag)),
  onUpdateReady: (fn) => ipcRenderer.on('update-ready', (_e, v) => fn(v)),
  onResume: (fn) => ipcRenderer.on('resume', () => fn()),
  screenSources: () => ipcRenderer.invoke('screen-sources'),
  chooseScreen: (choice) => ipcRenderer.invoke('choose-screen', choice),
  // Push to talk (global keyboard/mouse hook)
  pttAvailable: ipcRenderer.sendSync('ptt-available'),
  pttConfig: (key) => ipcRenderer.send('ptt-config', key),
  pttRecord: () => ipcRenderer.invoke('ptt-record'),
  onPtt: (fn) => ipcRenderer.on('ptt', (_e, down) => fn(down)),
});
