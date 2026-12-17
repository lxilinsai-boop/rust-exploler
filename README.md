# SwiftFiles — Rust + Tauri File Explorer

A fast, lightweight, modern Windows File Explorer built with **Rust**, **Tauri v2**, and **React + TypeScript**.

## Features

- **Native Rust Backend** — Reads folders in under 1 ms using `std::fs` and Win32 APIs (`GetLogicalDrives`, `GetDiskFreeSpaceExW`, `GetVolumeInformationW`).
- **Multi-Tab Navigation** — Open multiple tabs (`Ctrl+T`), breadcrumb address bar, back/forward/up history.
- **Instant Filter & Deep Rust Search** — Zero-latency filtering in the current folder + fast recursive search powered by `walkdir`.
- **Native Windows Clipboard (`CF_HDROP`)** — Press `Ctrl+C` on any file(s) in SwiftFiles and directly `Ctrl+V` into WhatsApp, Telegram, Chrome, or Windows Explorer.
- **Quick Preview Panel** — Instant preview for images and text/code files.
- **Safe File Operations** — Create folder, rename (`F2`), copy/cut/paste, delete safely to Windows Recycle Bin (`trash`), and open in Windows Explorer.
- **CLI Path Support** — Launches directly into a folder path passed as an argument.

## Tech Stack

- **Backend:** Rust, Tauri v2, `windows-sys`, `walkdir`, `trash`, `serde`
- **Frontend:** React 19, TypeScript, Vite 6, Lucide Icons

## Development

```bash
npm install
npm run tauri dev
```

## Build Release

```bash
npm run tauri build --no-bundle
```
