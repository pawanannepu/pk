# 0038. Image input: `/image` and `/paste` attach images to your next prompt, checked against the model

**Date**: 2026-12-08
**Status**: Proposed

## Summary

You can attach images in two ways:

- `/image <path>`: a PNG, JPEG, GIF or WebP file, up to 5 MB. `~`, quotes and escaped spaces work.
- `/paste`: the image on the clipboard. macOS reads it with `osascript`. Linux uses `wl-paste` under Wayland and `xclip` otherwise.

`/image` with no argument lists what is attached. `/image clear` drops it all.

Attachments wait in the session, up to 10, and go with the next prompt you send as image blocks after its text. Every adapter already sends user message images, and saved sessions already store them as blobs.

pk checks the main model's facts (`ModelInfo.images`):

- **When you attach**: a model that takes no images gives a warning.
- **When you send**: the prompt goes without the images, a warning notice says so, and the images stay attached. You can switch models with `/model` and send again, or drop them.

Image cost is tracked through the usage the provider reports, like any input tokens. The transcript shows `[N images attached]` under the prompt.

## Requirements

**User stories**:
- As a user, I want to show the model a screenshot of an error or a design.
- As a user, I want to know before I send that my model cannot see images.

**Acceptance criteria**:
- **AC-1**: `sniffImageType(bytes)` finds the type from magic bytes. `imageAttachment(name, bytes)` builds a base64 `ImageBlock`, and refuses empty files, files over 5 MB and unknown types, each with a reason.
- **AC-2**: `AgentSession.attach(a)` adds an attachment, refuses past 10, and warns when `ModelInfo.images` is false. `attachments` lists them and `clearAttachments()` drops them. `/image` and `/paste` build attachments from a file or the clipboard, and report every failure as a notice.
- **AC-3**: `submit(text)` sends pending images after the text and clears them. When the main model takes no images, it sends the text alone, emits `images.unsupported`, and keeps the images. A prompt queued while a turn runs keeps the images it was sent with.
- **AC-4**: A user message with images shows `[N image(s) attached]` in the transcript. Cost comes from the provider's usage. Saved sessions store images as blobs, unchanged.

## Options considered

- **How images arrive**:
  1. Commands, `/image` and `/paste` (chosen). They work in every terminal, with no protocol tricks.
  2. Bracketed paste of file paths or terminal image protocols. These are unreliable across terminals, and listed as a follow-up.
- **A model without images**:
  1. Send the text, keep the images, warn (chosen). You lose nothing.
  2. Refuse the prompt (it loses what you typed, since the input clears).
  3. Send anyway (an API error, or silent dropping by the provider).

## Decision

**Chosen**: session held attachments, filled by `/image` and `/paste`, sent with the next prompt, and checked against the model's facts at attach time and send time.

## Feature design

- `packages/agent/src/images.ts`: `sniffImageType`, `imageAttachment`, `attachmentLabel`, and the limits.
- `packages/agent/src/session.ts`: `attach`, `attachments`, `clearAttachments`. The queue items carry images.
- `packages/cli/src/image-command.ts`: `imagePath`, `nodeReadImageFile`, `imageCommand`, `clipboardImageReader`, `pasteCommand`.
- `packages/tui/src/hud/reduce.ts`: the image line under a user prompt.

**Critical test scenarios**:
- Each magic number, plus the refusals.
- Images sent once, then cleared.
- A model without images keeps them and warns.
- The count limit.
- The path forms.
- The command notices.

## Build plan

1. Helpers and the session API; tests.
2. Commands and the transcript line; `bun run check`.

## Consequences

**Positive**: screenshots reach models that can read them, with no surprises for those that cannot.
**Negative**:
- `/paste` needs `xclip` or `wl-paste` on Linux.
- Images are not downscaled, so large screenshots cost more.

## Follow-up

- Downscale large images.
- Drag and drop paths.
- Show images inline where the terminal supports it.

## Rationale

The provider layer already speaks images, so the missing piece was getting them in and failing safely. Keeping attachments when a model cannot take them means a model switch never costs you the screenshot.
