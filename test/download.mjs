import { downloadAndUnzipVSCode } from "@vscode/test-electron";

/** Downloads VS Code if needed, and returns the path of its program. Tries again when the network fails. */
export async function downloadVSCode() {
  for (let tries = 3; ; tries--) {
    try {
      return await downloadAndUnzipVSCode(process.env.VSCODE_VERSION ?? "stable");
    } catch (error) {
      if (!tries) throw error;
      console.error(`Downloading VS Code failed, trying again: ${error}`);
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
  }
}
