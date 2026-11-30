import { startXMemoWorkspaceExtension } from "./extension-runtime.mjs";

const { createCanvas, CanvasError, joinSession } = await import(
    "@microsoft/copilot-sdk/extension"
).catch(() => import("@github/copilot-sdk/extension"));

await startXMemoWorkspaceExtension({ joinSession, createCanvas, CanvasError });
