# Sweb — Story-Web

Sweb is a desktop app for writing and organizing stories. Work on scenes and chapters, plan the timeline, and follow connections between scenes, characters, and places in the Context panel.

Your story lives in a folder of Markdown files with YAML metadata. You can read and edit those files outside Sweb; changes are picked up while the app is running.

![Sweb's Write view with the chapter outline, a scene editor, and the Context panel for the fictional story The Lantern Watch](assets/screenshots/writing-workspace.jpg)

## Writing with Sweb

- **Write scenes and arrange chapters** in a workspace with an outline, prose editor, notes, and story context.
- **Plan the timeline** independently of the order in which scenes appear in the manuscript.
- **Keep reference material close:** characters, places, concepts, and a glossary can be linked to scenes.
- **Add images from files or a shared image pool**, attach them to story entries, and see where each image is used.
  With Cull integration enabled, archived images stay out of the Bilder pool by default. Use **Archived** to browse them or **Refresh** to load changes from Cull. Images already attached to a story remain visible under **Used images**.
- **Read and correct on a tablet** in its browser, over your home network, while Sweb runs on your computer.
- **Use History** to review changes, save local Git checkpoints, and restore individual entries or the whole story.
- **Work with an optional chat agent** that can read and edit your story through a separately configured Hermes server.

Sweb is available in German and English. On first launch, the interface is in German. To switch to English, open **Einstellungen → Darstellung → Sprache**, select **English**, and click **Speichern**. The instructions below use English labels. See [Interface language](docs/setup.md#interface-language) for all language options.

## Build and run

The following instructions target macOS. Builds on other platforms have not been verified for this guide.

For detailed installation, configuration, and troubleshooting, see the [Setup guide](docs/setup.md).

### Prerequisites

Install:

- A current stable [Rust toolchain](https://www.rust-lang.org/tools/install), including Cargo.
- [Node.js](https://nodejs.org/) and npm; use a current LTS release.
- Xcode Command Line Tools for the native desktop build. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/#macos) for details.

If the Command Line Tools are not installed, run:

```sh
xcode-select --install
```

### Start the desktop app

Open a terminal in the repository root and run:

```sh
npm ci --prefix ui
./ui/node_modules/.bin/tauri dev
```

The Tauri CLI is installed with the frontend dependencies, so no global CLI installation is needed. It starts the frontend development server and compiles and opens the desktop app. The first build downloads Rust dependencies and can take a while.

### Build an application bundle

From the repository root, after installing the frontend dependencies:

```sh
./ui/node_modules/.bin/tauri build
```

The command builds the frontend and the native app. Bundles are written to `src-tauri/target/release/bundle/`.

## First steps

For a short walkthrough of writing and organizing a story, see the [User guide](docs/user-guide.md).

1. Click **New** in the top bar, enter a title, and use **Choose folder…** to select or make a dedicated folder. Click **Create**. To work on an existing Sweb story, click **Open** and select its folder.
2. Open **Write** to create and arrange chapters and scenes and start writing.
3. Add characters, places, and reference material through **Characters**, **Locations**, **Concepts**, and **Glossary**. Use **Timeline** to organize the sequence of events.
4. Open **Settings** to choose an image pool, set a default story folder, or adjust the appearance. Click **Save** to save settings.

Story files stay in the folder you chose. App settings, including credentials, are stored separately in the app's user configuration directory. [settings.example.json](settings.example.json) shows the available settings; it is a reference file and is not loaded automatically.

### Optional: chat agent

Writing and organizing a story does not require an agent server. To use the chat panel, you need a separately running Hermes server compatible with Sweb's chat integration and access to the story files from that server.

In **Settings → Hermes chat**, enter the server's base URL and API key. The default URL is `http://127.0.0.1:8643`. If the agent runs in a container, configure host-to-container path mappings and mount the story folder so the agent can access it. Path mappings translate paths; the folder must also be shared with the container.

The Hermes server is not included in this repository. The integration expects Hermes session and streaming endpoints; an OpenAI-compatible API alone is not sufficient.

## Development

Run backend and frontend tests from the repository root:

```sh
cargo test --locked
npm --prefix ui test
```

To explore the interface in a browser:

```sh
npm --prefix ui run dev
```

Open `http://localhost:1420`. Browser mode uses in-memory example data; it does not read or save your story files. Use the desktop app to work with real stories.

## Documentation

- [Setup](docs/setup.md): prerequisites, building and running, configuration, optional agent setup, and troubleshooting.
- [User guide](docs/user-guide.md): writing scenes, organizing chapters and the timeline, linking reference material, and saving your work.
- [Architecture](docs/architecture.md): application structure, story storage, editing, versioning, and known limitations.
- [Decisions](docs/decisions.md): the reasoning behind the main design choices.
- [Roadmap](ROADMAP.md): areas we want to improve next.
- [Story authoring skill](docs/agent-skills/sweb-story-authoring/SKILL.md): instructions for AI agents working with Sweb story files, including editing conventions and workflow rules.

## License

Sweb is licensed under the [MIT License](LICENSE).
