# Bants for Windows and Linux

The Bants app for your computer: WhatsApp-style chats and Discord-style servers in one place. It uses the same [Bants server](https://github.com/wellsey001/Bants) and accounts as the [Android app](https://github.com/wellsey001/bants-android).

**Download:**
- **Windows:** [Bants-Setup.exe](https://github.com/wellsey001/bants-desktop/releases/latest/download/Bants-Setup.exe). Windows may say "Windows protected your PC" the first time, because the installer isn't signed with a paid Microsoft certificate. Click **More info → Run anyway**.
- **Linux:** [Bants.AppImage](https://github.com/wellsey001/bants-desktop/releases/latest/download/Bants.AppImage) (64-bit). Make it runnable (`chmod +x Bants.AppImage`, or right-click → Properties → Allow executing), then open it. If it doesn't open on Ubuntu 22.04 or newer, install `libfuse2` (`sudo apt install libfuse2`).

No Windows? The same app runs in any web browser: open your Bants server's address (for example `https://chat.yourdomain.com`). See [Web version](#web-version) below.

## What it does

**Chats**
- Your chats, live: messages, typing, read ticks, reactions and super reactions, replies, edits, unsend
- Photos, videos and files: attach, paste, or drag them onto the chat
- Emoji, GIFs, your stickers and custom emojis (up to 50 of your own, static or animated); polls; locations; forwarding; message info
- Disappearing messages, pinned and archived chats, search

**Servers**
- Switch between **Chats** and **Servers** with one button
- Text, announcement, forum, voice and stage channels, categories and threads
- Roles and permissions, with role colours and role icons
- Invites, your own server link that never runs out, and invite backgrounds
- Rules screening, events, polls, webhooks, server emojis and stickers
- Moderation: kick, ban, timeout, slowmode, pins and an audit log
- Animated (GIF) server icons and banners

**Calls and voice**
- Voice and video calls, 1:1 and group, with your phone or other PCs
- Voice channels: drop in and out, with a text chat alongside
- Screen sharing ("Go live") with a choice of quality, and sound
- Camera backgrounds: blur, strong blur or your own picture
- Soundboard, join and leave sounds, and per-channel voice quality
- Stage channels: moderators speak, everyone else listens and can raise a hand
- Push to talk (works even when Bants isn't the window in front), noise suppression and a noise gate

**Extras**
- Schedule a message to send later (⏰ next to the message box). The server sends it, even if you're offline
- Notifications for a chat disappear once you've read it on another device
- Activities in voice channels: watch YouTube together in sync, Trivia and Draw & guess (🎮 Activities)
- "Listen along" on someone's Spotify activity
- If your server has an AI set up: 🌐 Translate a message, ✨ Catch me up on a busy chat, and 📝 Show text on voice notes

**Profiles**
- Avatars and banners (GIFs move), bio and pronouns
- Profile themes, avatar decorations, profile effects and name styles

**On your PC**
- App themes: Bants, Midnight, Ocean, Forest, Sunset, Candy or Mono
- App icons: pick a different colour for the taskbar and tray icon
- Notifications, an unread count on the taskbar icon (Windows) or launcher (Linux), and it keeps running in the tray
- Can start when you log in
- Updates itself: new versions download in the background and install on restart (both the Windows installer and the AppImage)

**Linux notes:** the tray icon needs a desktop that shows tray icons (KDE does; GNOME needs the AppIndicator extension). Sharing your computer's sound along with your screen is Windows only. On Wayland, your desktop asks which screen or window to share. Push to talk while another app is in front needs an X11 session.

Making an account and adding contacts happen in the phone app or the web version.

## Keyboard

- **Enter** sends, **Shift+Enter** for a new line
- **↑** in an empty box edits your last message
- **Ctrl+K** searches chats, **Ctrl+N** starts a new chat, **Esc** closes things

## Web version

`renderer/` is also the **web version** of Bants. When the [server](https://github.com/wellsey001/Bants)'s Docker image is built, this folder is copied into it, and the server hands it out at its own address. In a browser:

- It talks to the server it came from, so there's no server box on the sign-in screen
- People can make an account there (that's how iPhone users join)
- On phones it shows one screen at a time, with a back button, and the message box's buttons tuck behind an arrow
- A long press opens the same menu as a right-click
- It can be added to the home screen (iPhone: **Share → Add to Home Screen**)
- Browser notifications while it's open; screen sharing works on computers but not phones

`js/web.js` holds the browser-only parts. It stands in for the bits the Windows app gets from Electron. Changes to `renderer/` reach the web version the next time the server image is built.

## How it's built

Electron. `main.js` is the window, tray, notifications, push to talk and updates. `renderer/` is the app itself (plain HTML, CSS and JavaScript, no build step). On every push to `main`, GitHub Actions builds the Windows installer and the Linux AppImage. It checks that the AppImage starts, then publishes both in one release. On Linux the AppImage starts with `--no-sandbox` (see `build/afterPack.js`), because AppImages can't use Chromium's sandbox helper.

Run it locally: `npm install` then `npm start`.
