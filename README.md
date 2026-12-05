<div align="center">

<img src="https://extensions.gnome.org/extension-data/icons/icon_10873.png" width="128" alt="Live Engine">

# Live Engine

### A live video wallpaper for GNOME Shell.

<br>

![GNOME Shell](https://img.shields.io/badge/GNOME%20Shell-46%20%7C%2047%20%7C%2048%20%7C%2049%20%7C%2050%20%7C%2051-4A86CF)
![Platform](https://img.shields.io/badge/Platform-Linux-FCC624)
![License](https://img.shields.io/badge/License-GPL--3.0-green)

<br>

<a href="https://extensions.gnome.org/extension/10873/live-engine/">
  <img src="https://img.shields.io/badge/Download-GNOME%20Extensions-4A86CF?style=for-the-badge" alt="Download from GNOME Extensions">
</a>

<a href="https://buymeacoffee.com/banditpetsw">
  <img src="https://img.shields.io/badge/Buy%20Me%20A%20Coffee-Support-orange?style=for-the-badge" alt="Buy me a coffee">
</a>

<br><br>

<img src="https://extensions.gnome.org/extension-data/screenshots/screenshot_10873_mtS3NZe.gif" alt="Live Engine preview">

</div>

---

## ✨ Overview

**Live Engine** turns a local video or GIF into a live desktop wallpaper behind
your normal windows. It uses GStreamer and GNOME’s native video stack, with a
Preferences page for choosing the media file and display behavior.

## 🎥 Features

- Use video files or animated GIFs as desktop wallpapers
- Choose **Stretch**, **Fit**, or **Cover** scaling
- Loop the wallpaper video automatically with audio muted
- Optionally show the same wallpaper on the lock screen
- Support multiple monitors
- Fade the wallpaper in smoothly
- Pause playback while the computer is suspended
- Enable or disable the wallpaper without uninstalling the extension

## 🔧 Requirements

- Linux with GNOME Shell 46, 47, 48, 49, 50, or 51
- GStreamer with the `gtk4paintablesink` video sink
- A local video or GIF file

On Fedora, the required GStreamer components are normally available from the
standard system packages. If the GTK video sink is unavailable, Live Engine
shows a dependency message in Preferences.

## 📦 Installation

### GNOME Extensions

Install Live Engine from the official extension page:

[extensions.gnome.org/extension/10873/live-engine](https://extensions.gnome.org/extension/10873/live-engine/)

You can also search for **Live Engine** in the **Extension Manager** app.
After installation, enable the extension and open its Preferences.

### Manual installation from GitHub

1. Install Git and the GStreamer GTK4 video sink for your Linux distribution.

   Fedora or RHEL:

   ```bash
   sudo dnf install git gstreamer1-plugin-gtk4
   ```

   Ubuntu 24.10 or newer:

   ```bash
   sudo apt install git gstreamer1.0-gtk4
   ```

   Arch Linux:

   ```bash
   sudo pacman -S git gst-plugin-gtk4
   ```

2. Clone the repository into GNOME’s extension folder. The folder name must
   match the extension UUID:

   ```bash
   mkdir -p "$HOME/.local/share/gnome-shell/extensions"
   git clone https://github.com/LalaloyXyz/LiveEngine.git \
     "$HOME/.local/share/gnome-shell/extensions/LiveEngine@LalaloyXyz"
   ```

3. Compile the extension’s settings schema, then enable the extension:

   ```bash
   glib-compile-schemas "$HOME/.local/share/gnome-shell/extensions/LiveEngine@LalaloyXyz/schemas"
   gnome-extensions enable LiveEngine@LalaloyXyz
   ```

4. Open Preferences, select a local video or GIF, and choose a scaling mode:

   ```bash
   gnome-extensions prefs LiveEngine@LalaloyXyz
   ```

5. Enable **Live wallpaper**. Leave **Show wallpaper on lock screen** on to use
   the same video there, or switch it off to hide the wallpaper from the lock screen.

If GNOME does not find the extension, log out and back in, then enable it again.

## 🚀 Usage

1. Open **Live Engine Preferences**.
2. Click **Browse** and choose a local video or GIF file.
3. Select **Stretch**, **Fit**, or **Cover**.
4. Enable **Live wallpaper**. Wallpaper playback loops automatically and is muted.

The wallpaper runs behind application windows and follows monitor and workspace
changes automatically.

## 🤝 Contributing

Bug reports, feature requests, and contributions are welcome. Please open an
issue or submit a pull request on [GitHub](https://github.com/LalaloyXyz/LiveEngine).

## 📄 License

Live Engine is free software released under the [GNU General Public License
version 3.0](LICENSE).

<div align="center">

Made with ❤️ for GNOME

</div>
