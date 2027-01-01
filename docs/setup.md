# Setup

This guide covers building Sweb from source, starting the desktop app, and configuring it. For an introduction to Sweb, see the [README](../README.md). To start writing and organizing a story, see the [User guide](user-guide.md).

The instructions target macOS and a terminal running zsh or bash. Other platforms have not been verified for this guide. The instructions use English interface labels. Sweb starts in German on first launch. See [Interface language](#interface-language) to switch before following the steps in the app.

## 1. Install prerequisites

You need:

| Tool | Purpose | Installation |
|---|---|---|
| Rust and Cargo | Compile the backend and desktop app | Install a current stable toolchain through [rustup](https://www.rust-lang.org/tools/install). |
| Node.js and npm | Install and build the frontend | Install a current LTS release from [Node.js](https://nodejs.org/). |
| Xcode Command Line Tools | Native macOS build tools | Run `xcode-select --install` if they are not installed. |

For a desktop-only build, the Command Line Tools are sufficient; the full Xcode application is not required. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/#macos) for the platform requirements.

After installation, open a new terminal and check that the tools are available:

```sh
rustc --version
cargo --version
node --version
npm --version
xcode-select -p
```

## 2. Install project dependencies

Clone or download the repository, then open a terminal in its root directory: the folder containing `Cargo.toml`, `src-tauri/`, and `ui/`. All commands below assume this directory unless stated otherwise.

```sh
npm ci --prefix ui
```

This installs the frontend dependencies and the project's Tauri CLI using the committed lockfile. A global Tauri CLI installation is not needed. Cargo downloads the Rust dependencies during the first build, so that build also needs an internet connection.

## 3. Start the desktop app

```sh
./ui/node_modules/.bin/tauri dev
```

This starts the frontend development server on port `1420`, compiles the native app, and opens its window. The first compilation can take a while. Keep the terminal open while using development mode; press `Ctrl+C` there when you are finished.

Starting Sweb requires no API key or agent server. Writing, organizing stories, images, and local checkpoints work independently of chat.

## 4. Choose a story folder

Click **New** in the top bar and enter a title. Use **Choose folder…** to select or make a dedicated folder, then click **Create**. Sweb creates the story files inside the selected folder.

To open an existing Sweb story, click **Open** and select its folder. Opening a folder of arbitrary Markdown notes does not convert those notes into a Sweb story; the files need Sweb's metadata format.

Sweb remembers the last opened story and tries to reopen it on the next launch. Story files remain in the folder you selected, separately from the app and its source code.

## 5. Configure the app

Open **Settings** in the sidebar. After changing settings, click **Save** at the top of the page.

| Section | Setting | Effect |
|---|---|---|
| Story | Default folder for opening stories | Starting location for the story folder dialog. |
| Images | Image pool folder | Folder containing images you want to browse and assign to story entries. |
| Images | Copy imported images to the story folder | Copy assigned images into the story folder. |
| Read aloud | Source, address, voice | Choose what [reads your text aloud](#read-aloud), or switch it off. |
| Read on a tablet | Offer the story on the home network | Let a [paired tablet](#read-on-a-tablet) read and correct the open story. Off by default; takes effect without **Save**. |
| Appearance | Theme | Choose the light or dark appearance. |
| Version history | Enable Git history for stories | Enable local Git checkpoints for stories. This is on by default and works without a system Git installation. |

The image pool can be shared by several stories. References identify images by content hash rather than their original file path. An image pool is optional if you only want to work with text.

### Interface language

From the initial German interface, open **Einstellungen → Darstellung → Sprache**, select **English**, and click **Speichern**. To change the language again, use **Settings → Appearance → Language** and click **Save**. The interface switches as soon as the setting is saved.

Choose **Deutsch** or **English** to set a fixed language. **Automatic (system language)** uses the first supported language in your system's preferred language list and falls back to English if neither is listed.

### Read aloud

Sweb does not speak itself. Under **Settings → Read aloud**, choose one of two sources:

- **Reading service**: a program on this computer that answers OpenAI's `POST /v1/audio/speech` with WAV and lists its voices as `{"voices": ["…"]}` at `GET /v1/audio/voices`. The default address is `http://127.0.0.1:8880`; addresses on other computers are refused. No such program is included in this repository.
- **Ollama** with a speech model, by default `phonon:de` for German (`ollama pull phonon:de`). If you enter an address on another computer, the text being read is sent there.

Pick a voice, check it with **Listen to a sample**, and click **Save**. **Off** hides the buttons.

### Read on a tablet

Sweb can offer the open story to a tablet, or any other device with a browser, on the same network.

1. Under **Settings → Read on a tablet**, switch the access on. macOS may ask whether Sweb may accept incoming connections; allow it. A tablet icon in the header shows that the access is open.
2. Open the address shown there in the tablet's browser. The name ending in `.local` stays the same when the router assigns a new IP address, but not every tablet finds it.
3. Click **Pair a tablet** and enter the code on the tablet. A code works once and for ten minutes. The tablet stays paired until you click **Remove**.

Sweb has to be running and the computer awake. The server uses port 8290 and answers only devices with a private network address, under an address or a local name. Without pairing, it gives out nothing but the empty page. The connection is plain HTTP, so others in the same network could read along: switch the access off in networks you do not trust.

When you build the app yourself and use `tauri dev`, build the page once with `npm --prefix ui run build`; the development server does not provide it to the tablet.

### Where settings are stored

Configure Sweb through the app rather than by editing files in the source checkout. With the current app identifier, the macOS settings file is:

```text
~/Library/Application Support/io.github.u-schmidt.sweb/settings.json
```

This directory also contains local chat session files, image caches, and `tablet.json` with the paired devices. Its location is derived from the app identifier through [Tauri's app configuration directory](https://v2.tauri.app/reference/javascript/api/namespacepath/#appconfigdir). A build with a different identifier uses a different directory.

[settings.example.json](../settings.example.json) illustrates the JSON format. Sweb does not load that file or a `settings.json` placed in the repository root. If you need to edit the real settings file manually, close the app first and preserve any existing values you want to keep.

The API key is stored in the settings JSON as plain text. Local chat session files contain conversation text. Keep this app configuration directory out of public repositories and shared diagnostic attachments.

## 6. Optional: configure the chat agent

The chat panel connects to a separately running Hermes agent server. That server is not included in this repository, and this guide does not install it. You need both a compatible server and a way for its agent to read and write the story folder.

### Server connection

Open **Settings → Hermes chat**.

1. Set **API server URL** to the server's base address, such as the default `http://127.0.0.1:8643`. Use the address by itself, without `/v1` or a chat endpoint.
2. Enter the server's key in the **API key** field.
3. Leave **Model** empty to use the server's default model. The current streaming integration sends a model override, but the server endpoint it was built against does not use that override.
4. Optionally add **Additional agent instructions** for conventions the agent should follow.
5. Click **Save**, open a story, and send a message in its chat panel.

The integration creates sessions through `POST /api/sessions` and sends chat turns through `POST /api/sessions/{id}/chat/stream`. An OpenAI-compatible completion endpoint alone is not sufficient. The server keeps its own conversation history; Sweb also stores a local copy for the chat interface.

### Story access and container paths

If Hermes runs on the same machine and sees the same paths, no path mappings are needed. For a container-based agent, share the story folder with the container and add a mapping under **Path mappings (host → container)**.

For example, if you mount this host folder at `/workspace/stories`:

| Host path | Container path |
|---|---|
| `/Users/name/Documents/Stories` | `/workspace/stories` |

A story at `/Users/name/Documents/Stories/my-story` will then be sent to the agent as `/workspace/stories/my-story`.

Replace the host path with your actual folder. Mappings translate the path sent to the agent; they do not create a mount, copy files, or grant access. The agent needs write access to the same files Sweb edits. For a remote server, set up shared file access separately.

### Authoring instructions

The repository includes a [story authoring skill](agent-skills/sweb-story-authoring/SKILL.md) for agents working with Sweb files. Make those instructions available in your agent environment before referring to them in **Additional agent instructions**.

```text
Read the sweb-story-authoring skill before reading or editing story files.
```

Sweb sends the additional instructions as context; it does not install the skill on the server. If your agent uses its own copy, replace that copy whenever the skill changes in this repository.

With cull switched on (**Settings → Images**), the chat can also hand image prompts to cull: the agent writes them as a `cull` code block, and Sweb shows it as a card with a **Send to cull** button. The [cull prompt skill](agent-skills/sweb-cull-prompt/SKILL.md) describes the format; copy it to the agent the same way. On the card you can still pick the preset and the cull project (remembered per story) and change the collection (who or what is in the image) and the tags (`sweb` by default). Sending starts `Cull.app` if cull doesn't answer at the **cull address** (default `http://127.0.0.1:8280`) and fills cull's Generate form; nothing is generated until you start it there. Every image generated from it goes into the collection and gets the tags. The image selected on the **Bilder** page also goes into the chat context, with what cull knows about it; to let the agent open the file itself, add a path mapping for the image pool folder. While cull runs, Sweb also tells it which images the open story uses, so cull marks them and warns before deleting one; Sweb changes nothing else in cull. This needs a cull version with the handoff endpoint (`POST /api/handoff`).

## Build a standalone app

After installing dependencies, run from the repository root:

```sh
./ui/node_modules/.bin/tauri build
```

This builds the frontend, compiles the native app in release mode, and creates bundles under:

```text
src-tauri/target/release/bundle/
```

On macOS, the `.app` bundle is in the `macos/` subdirectory. Open it to run Sweb without the development server or terminal session. Creating signed and notarized distribution builds is outside the scope of this guide.

Use the normal build command above for the app you intend to use or distribute. `build-wdio-test.sh` enables a WebDriver server for UI automation and is intended only for test builds.

## Development checks and browser preview

Run the backend and frontend tests:

```sh
cargo test --locked
npm --prefix ui test
```

To check the frontend production build on its own:

```sh
npm --prefix ui run build
```

To explore the UI without compiling the native app:

```sh
npm --prefix ui run dev
```

Open `http://localhost:1420`. Browser mode uses in-memory example data. It does not open or save real story files, and reloading the page resets the examples. To work on your own story, start the desktop app instead.

## Troubleshooting

| Problem | What to check |
|---|---|
| `cargo`, `rustc`, `node`, or `npm` is not found | Finish the relevant installation and open a new terminal so its PATH changes take effect. |
| `./ui/node_modules/.bin/tauri` is not found | Run commands from the repository root and install dependencies with `npm ci --prefix ui`. |
| Native compilation reports missing developer tools | Check `xcode-select -p` and complete the Command Line Tools installation. |
| Compilation says a dependency needs a newer Rust version | Update the stable toolchain with `rustup update stable`, then retry. |
| Port `1420` is already in use | Stop the other Sweb or Vite development server before retrying. Sweb requires this port and does not automatically choose another. |
| A browser tab shows an example story instead of your files | This is browser preview mode. Start the desktop app with `./ui/node_modules/.bin/tauri dev` or open your built `.app`. |
| Settings seem to have disappeared after changing builds | Check whether the app identifier changed. Different identifiers have separate configuration directories. |
| Chat reports an authentication or connection error | Check the Hermes server, base URL, API key, and endpoint compatibility. A container's `127.0.0.1` refers to that container; the URL configured in Sweb must be reachable from the Mac. |
| Read aloud says that nothing answers | Start the reading service or Ollama, and compare its address with **Settings → Read aloud**. |
| The agent cannot find the story | Check both the actual shared folder and its permissions, then the host-to-container mapping. Translating a path alone does not make the files available. |
| The app reports a broken settings file | Close Sweb, back up the real `settings.json`, and correct its JSON syntax before reopening. Do not replace it with the example file unless you intend to replace its values. |

For implementation details and known editing limitations, see [Architecture](architecture.md). Design choices are documented in [Decisions](decisions.md).
