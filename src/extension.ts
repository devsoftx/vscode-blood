import { basename } from "node:path";
import * as vscode from "vscode";
import { LanguageClient } from "vscode-languageclient/node";
import { findBlood, findProject } from "./project";

interface Server {
  client: LanguageClient;
  started: Promise<void>;
}

/** One server per project root: a `blood lsp` process serves a single root. */
const servers = new Map<string, Server>();
let output: vscode.LogOutputChannel;
let reportedMissing = false;
let restarting: Promise<void> = Promise.resolve();
let stopped = false;

export function activate(context: vscode.ExtensionContext): void {
  stopped = false;
  output = vscode.window.createOutputChannel("Blood Language Server", { log: true });
  context.subscriptions.push(
    output,
    vscode.commands.registerCommand("blood.restartServer", restart),
    vscode.commands.registerCommand("blood.showOutput", () => output.show()),
    vscode.workspace.onDidOpenTextDocument(ensureServer),
    vscode.workspace.onDidGrantWorkspaceTrust(startAll),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("blood.server")) void restart();
    }),
  );
  startAll();
}

export async function deactivate(): Promise<void> {
  stopped = true;
  await stopAll();
}

function startAll(): void {
  vscode.workspace.textDocuments.forEach(ensureServer);
}

function restart(): Promise<void> {
  restarting = restarting.then(async () => {
    await stopAll();
    reportedMissing = false;
    startAll();
    await Promise.all([...servers.values()].map((server) => server.started));
  });
  return restarting;
}

async function stopAll(): Promise<void> {
  const running = [...servers.values()];
  servers.clear();
  await Promise.all(
    running.map(async ({ client, started }) => {
      // A client can't be stopped while it is still starting.
      await started;
      try {
        await client.dispose();
      } catch (error) {
        output.warn(`Stopping the server failed: ${error}`);
      }
    }),
  );
}

function ensureServer(document: vscode.TextDocument): void {
  if (stopped || document.languageId !== "blood" || document.uri.scheme !== "file") return;
  const config = vscode.workspace.getConfiguration("blood.server");
  if (!vscode.workspace.isTrusted || !config.get("enabled", true)) return;

  const root = findProject(document.uri.fsPath);
  if (!root || servers.has(root)) return;

  const configured = config.get("path", "").trim();
  const command = findBlood(configured);
  if (!command) {
    void reportMissing(configured);
    return;
  }

  output.info(`Starting ${command} lsp in ${root}`);
  const client = createClient(command, root);
  const started = client.start().catch((error) => {
    output.error(`The server for ${root} didn't start: ${error}`);
    void vscode.window.showErrorMessage("The Blood language server didn't start.", "Show Output").then((choice) => {
      if (choice) output.show();
    });
  });
  servers.set(root, { client, started });
}

function createClient(command: string, root: string): LanguageClient {
  const uri = vscode.Uri.file(root);
  return new LanguageClient(
    "blood",
    "Blood Language Server",
    { command, args: ["lsp"], options: { cwd: root } },
    {
      documentSelector: [
        {
          scheme: "file",
          language: "blood",
          pattern: { baseUri: uri.toString(), pattern: "**/*" },
        },
      ],
      workspaceFolder: { uri, name: basename(root), index: 0 },
      outputChannel: output,
    },
  );
}

async function reportMissing(configured: string): Promise<void> {
  if (reportedMissing) return;
  reportedMissing = true;
  const message = configured
    ? `"blood.server.path" must be the full path to the blood program. Nothing runnable is at: ${configured}`
    : "Can't find the blood program on PATH or in its usual install folders. Install Blood, or set its path.";
  output.error(message);
  const choice = await vscode.window.showErrorMessage(message, "Open Settings", "Install Blood");
  if (choice === "Open Settings") {
    await vscode.commands.executeCommand("workbench.action.openSettings", "blood.server.path");
  } else if (choice === "Install Blood") {
    await vscode.env.openExternal(vscode.Uri.parse("https://github.com/anomalyco/blood#get-started"));
  }
}
