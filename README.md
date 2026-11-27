# Bants for Windows

The Bants chat app for your PC. It uses the same server and accounts as the Android app.

**Download:** [Bants-Setup.exe](https://github.com/wellsey001/bants-desktop/releases/latest/download/Bants-Setup.exe)

Windows may say "Windows protected your PC" the first time, because the installer isn't
signed with a paid Microsoft certificate. Click **More info → Run anyway**.

## What it does

- Your chats, live: messages, typing, read ticks, reactions, replies, edits, unsend
- Photos, videos and files: attach, paste, or drag them onto the chat
- Emoji, GIFs and your stickers; polls; locations; forwarding; message info
- Voice and video calls, 1:1 and group, with your phone or other PCs
- Windows notifications, taskbar unread count, and it keeps running in the tray
- Updates itself: new versions download in the background and install on restart

Sign up, add contacts, make stickers and change group settings in the phone app.

## Keyboard

- **Enter** sends, **Shift+Enter** for a new line
- **↑** in an empty box edits your last message
- **Ctrl+K** searches chats, **Ctrl+N** starts a new chat, **Esc** closes things

## How it's built

Electron. `main.js` is the window, tray, notifications and updates; `renderer/` is the chat
app (plain HTML, CSS and JavaScript, no build step). GitHub Actions builds the installer
and publishes it as a release on every push to `main`.

Run it locally: `npm install` then `npm start`.
