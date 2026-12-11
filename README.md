English | [繁體中文](README.zh-TW.md)

# ModVidDL

**Download videos with one click, right next to the video you are watching.**

ModVidDL is a browser extension for Chrome and Edge. It puts a Download button on the page itself, next to the player or the post's buttons, so you never have to copy a link into another website or app.

<!--
  Demo GIF goes here: clicking the Download button, the progress on the button, then the "done" notification.
  Save it as docs/images/demo.gif and replace this comment with:
  ![ModVidDL demo](docs/images/demo.gif)
-->

## Why ModVidDL

- **One click, on the page.** The Download button sits next to the video. Where the site offers several qualities, pick one from its menu.
- **Only the sites you choose.** Each site is a separate module that you turn on in the settings. A module you leave off gets no access to that site and uses no memory.
- **No setup for the download tools.** The download engine ([yt-dlp](https://github.com/yt-dlp/yt-dlp), ffmpeg, deno) is fetched for you when a module first needs it, checked before use, and updated from the settings page. You never open a command line, and you need no admin rights.
- **Keeps going in the background.** Progress shows on the button and the toolbar icon. Downloads continue after you close the tab, and a notification tells you when one is done. Click it to open the folder.
- **Your browser's download list stays clean.** Files go to their own folder, and the toolbar popup lists your recent downloads.
- **English and Traditional Chinese**, following your browser's language.
- **Open source** under the MIT license.

## Supported sites

| Site | What you can download |
|---|---|
| YouTube | Videos, Shorts |
| Threads | Video posts |
| Instagram | Video posts, Reels |
| Facebook | Videos, Reels |
| X | Video and GIF posts |
| Reddit | Reddit-hosted video posts |
| Hanime1 | Watch pages |

## What you need

- Windows 10 or 11 (64-bit).
- Chrome or Edge, version 116 or later.

## Install

ModVidDL has two parts: the extension in your browser, and a small helper program on your computer that does the actual downloading.

1. Go to the [latest release](https://github.com/ddd000987/ModVidDL/releases/latest) and download two files: `modviddl-host.exe` (the helper program) and `ModVidDL-extension-v<version>.zip` (the extension).
2. Unzip the extension into a folder you will keep, for example in your Documents. The browser loads it from that folder, so don't delete it.
3. In the address bar, open `chrome://extensions` (in Edge, `edge://extensions`). Turn on **Developer mode**, click **Load unpacked** and choose the folder from step 2. The ModVidDL settings page opens.
4. Double-click `modviddl-host.exe` and click **Install**. It needs no admin rights.
   Windows may show a blue "Windows protected your PC" warning the first time, because the program is not signed. Click **More info**, then **Run anyway**.
5. Go back to the settings page. It shows the helper as connected. Turn on the sites you want, and click **Allow** when the browser asks for access to that site.

That's it. The first time you use a site, ModVidDL downloads the tools it needs, which can take a minute.

**Updating:** download the new files, unzip the extension over the old folder and click **Reload** on `chrome://extensions`, then double-click the new `modviddl-host.exe`.

**Uninstalling:** remove the extension on `chrome://extensions`, and remove the helper in Windows **Settings → Apps**.

## How to use

1. Open a video on a supported site.
2. Click the **Download** button next to the video.
3. Watch the progress on the button. When the notification appears, click it to open the folder.

## FAQ

**Where are my files?**
In `Downloads\ModVidDL` unless you change the folder in the settings. They do not show up in the browser's own download list. Click the ModVidDL icon in the toolbar to see your recent downloads.

**Why don't I see a Download button?**
Check that the site's module is turned on in the settings, that you allowed the browser's access request, and that the settings page shows the helper as connected. Then reload the video page.

**Can I download videos that need signing in?**
Not yet. Private, age-restricted or NSFW posts that need an account on some sites are not supported for now. Videos protected by DRM, such as on paid streaming services, will never be supported.

**Why do I need the helper program?**
Browsers can't run download tools like yt-dlp and ffmpeg by themselves. The helper runs them on your computer and keeps them up to date, so you don't have to.

**Does it work on Mac or Linux?**
No. The helper program runs on Windows only.

## Disclaimer

ModVidDL is a tool for saving videos you are allowed to keep. You are responsible for following each site's terms of service and the copyright laws that apply to you. The project is not affiliated with any of the supported sites.

## License

[MIT](LICENSE). yt-dlp, ffmpeg and deno are downloaded from their own releases when needed and keep their own licenses.

---

Want to build ModVidDL yourself or add a new site? See [CONTRIBUTING.md](CONTRIBUTING.md).
